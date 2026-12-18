"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { haptic } from "./haptics";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import type {
  ActivityItem,
  Expense,
  Group,
  Member,
  Profile,
  Settlement,
  TabsyState,
} from "./types";
import { seedState } from "./seed";
import { parseStoredState, serializeState } from "./state-schema";
import { computeBalances } from "./money/balances";
import { isSupabaseConfigured } from "./env";
import { createClient } from "./supabase/client";
import { validateVpa } from "./upi";
import {
  clearDeviceMode,
  enterDeviceMode,
  hasDeviceChoice,
  markDeviceGroupsImported,
  pendingDeviceGroups,
  readDeviceState,
  writeDeviceState,
} from "./device";
import {
  cloudAddPlaceholder,
  cloudArchiveGroup,
  cloudCreateExpense,
  cloudCreateGroup,
  cloudCreateInvitation,
  cloudDeleteAccount,
  cloudDeleteExpense,
  cloudRecordSettlement,
  cloudRestoreExpense,
  cloudUpdateExpense,
  cloudUpdateGroup,
  cloudUpdateProfile,
  cloudVoidSettlement,
  fetchCloudState,
  importDeviceGroups,
} from "./cloud";

const STORAGE_KEY = "tabsy-state-v1";
const LAST_GROUP_KEY = "tabsy-last-group";

export function newId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${rand}`;
}

export function todayISO(): string {
  const d = new Date();
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export type StoreMode = "demo" | "device" | "cloud";

interface Store {
  state: TabsyState;
  ready: boolean;
  /** true once the initial session check finished (always true unconfigured) */
  authChecked: boolean;
  /**
   * cloud = signed in, Supabase-backed. device = the user's own groups
   * in this browser only (explicit choice, never uploaded). demo = seed
   * data, landing page and unconfigured dev builds only.
   */
  mode: StoreMode;
  /** Enter device-only mode (own empty start, this browser only). */
  enterDevice: () => void;
  /** Device groups not yet imported into the signed-in account. */
  pendingDeviceGroupCount: number;
  /** Copy pending device groups into the account. Cloud mode only. */
  importDevice: () => Promise<{ groups: number; failures: string[] }>;
  /** Erase device-mode data and the choice flag from this browser. */
  deleteDeviceData: () => void;
  /** true when a Supabase project is configured (sign-in is possible) */
  cloudConfigured: boolean;
  userEmail: string | null;
  /** true when a session ended without the user logging out (expiry/revoke) */
  sessionExpired: boolean;
  signOut: () => Promise<void>;
  /** Delete the account server-side, then clear the local session. Cloud only. */
  deleteAccount: () => Promise<void>;
  refresh: () => Promise<TabsyState | null>;
  /** Real invite link in cloud mode; null in demo mode (caller builds demo link). */
  createInviteLink: (groupId: string) => Promise<string | null>;
  balancesFor: (group: Group) => Map<string, number>;
  expensesFor: (groupId: string) => Expense[];
  settlementsFor: (groupId: string) => Settlement[];
  activityFor: (groupId?: string) => ActivityItem[];
  createGroup: (input: {
    name: string;
    emoji: string;
    color: string;
    type: Group["type"];
    currency: string;
    placeholderNames: string[];
  }) => Promise<Group>;
  /** Resolves true once saved (cloud RPC done, or applied in demo). */
  addExpense: (expense: Omit<Expense, "id" | "createdAt">) => Promise<boolean>;
  updateExpense: (expense: Expense) => Promise<boolean>;
  deleteExpense: (expenseId: string) => Promise<boolean>;
  restoreExpense: (expenseId: string) => Promise<boolean>;
  recordSettlement: (settlement: Omit<Settlement, "id" | "createdAt">) => Promise<boolean>;
  voidSettlement: (settlementId: string, reason?: string) => Promise<boolean>;
  addPlaceholder: (groupId: string, name: string) => Promise<Member>;
  archiveGroup: (groupId: string) => Promise<boolean>;
  updateGroup: (groupId: string, patch: Partial<Group>) => Promise<boolean>;
  updateProfile: (patch: Partial<Profile>) => void;
  /** Save a member's UPI ID locally (device/demo only; cloud profiles own theirs). */
  updateMemberUpi: (groupId: string, memberId: string, upiId: string) => void;
  setLastGroup: (groupId: string) => void;
  resetDemo: () => void;
}

const Ctx = createContext<Store | null>(null);

function emptyCloudState(): TabsyState {
  return {
    profile: { name: "", upiId: "", defaultCurrency: "INR", theme: "system" },
    groups: [],
    expenses: [],
    settlements: [],
    activity: [],
    lastGroupId: null,
  };
}

export function TabsyProvider({ children }: { children: ReactNode }) {
  // Configured builds never seed the app surface: signed out means the
  // login page, signed in means real data. Seed data is dev-only
  // (no Supabase keys) plus the landing demo.
  const [state, setState] = useState<TabsyState>(() =>
    isSupabaseConfigured ? emptyCloudState() : seedState(),
  );
  const [ready, setReady] = useState(false);
  const [authChecked, setAuthChecked] = useState(!isSupabaseConfigured);
  const [user, setUser] = useState<User | null>(null);
  const [deviceChoice, setDeviceChoice] = useState(false);
  const [pendingDeviceGroupCount, setPendingDeviceGroupCount] = useState(0);
  const [sessionExpired, setSessionExpired] = useState(false);
  // Distinguishes "user tapped Log out / deleted account" from a session
  // that expired or was revoked underneath us.
  const intentionalSignOut = useRef(false);
  const deviceChoiceRef = useRef(false);
  const [hydrated, setHydrated] = useState(false);
  const writeQueue = useRef<Promise<unknown>>(Promise.resolve());
  const supabaseRef = useRef<SupabaseClient | null>(null);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  const userIdRef = useRef<string | null>(null);
  const profileTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingProfile = useRef<Partial<Profile>>({});

  const mode: StoreMode = user ? "cloud" : deviceChoice ? "device" : "demo";
  const modeRef = useRef(mode);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  const getSupabase = useCallback((): SupabaseClient => {
    if (!supabaseRef.current) supabaseRef.current = createClient();
    return supabaseRef.current;
  }, []);

  const refresh = useCallback(async (): Promise<TabsyState | null> => {
    if (!user) return null;
    const requestedFor = user.id;
    const fresh = await fetchCloudState(getSupabase(), user);
    // Signed out or switched accounts while fetching: never install (or
    // persist) another account's data.
    if (userIdRef.current !== requestedFor) return null;
    let lastGroupId: string | null = null;
    try {
      lastGroupId = localStorage.getItem(LAST_GROUP_KEY);
    } catch {
      // storage unavailable; fall through
    }
    if (!fresh.groups.some((g) => g.id === lastGroupId)) {
      lastGroupId = fresh.groups[0]?.id ?? null;
    }
    const next = { ...fresh, lastGroupId };
    setState(next);
    return next;
  }, [user, getSupabase]);

  // Device/demo hydration + auth session tracking.
  useEffect(() => {
    if (hasDeviceChoice()) {
      deviceChoiceRef.current = true;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDeviceChoice(true);
      setState(readDeviceState());
      setPendingDeviceGroupCount(pendingDeviceGroups().length);
    } else if (!isSupabaseConfigured) {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = parseStoredState(raw);
          // Corrupt or incompatible storage falls back to seed data and
          // is overwritten by the persist effect once hydrated.
          if (parsed) setState(parsed);
        }
      } catch {
        // storage unavailable; seed data stands
      }
    }
    setHydrated(true);
    setReady(true);

    if (!isSupabaseConfigured) return;
    const supabase = getSupabase();
    let cancelled = false;
    const handleSession = (nextUser: User | null, event?: string) => {
      if (cancelled) return;
      const previousId = userIdRef.current;
      if ((nextUser?.id ?? null) !== previousId) {
        // Never let a debounced profile write land on another account.
        if (profileTimer.current) clearTimeout(profileTimer.current);
        profileTimer.current = null;
        pendingProfile.current = {};
      }
      userIdRef.current = nextUser?.id ?? null;
      setUser(nextUser);
      if (nextUser) setSessionExpired(false);
      if (nextUser && nextUser.id !== previousId) {
        // Entering cloud mode: device groups stay on the device, intact
        // and unmixed, until the user explicitly imports them.
        modeRef.current = "cloud";
        setState(emptyCloudState());
        setPendingDeviceGroupCount(pendingDeviceGroups().length);
      } else if (!nextUser && previousId) {
        if (event === "SIGNED_OUT" && !intentionalSignOut.current) {
          setSessionExpired(true);
        }
        intentionalSignOut.current = false;
        // Signed out: account data is cleared immediately and never
        // written to device storage. A prior device-mode choice brings
        // back the user's own on-device groups; otherwise the app
        // surface redirects to /login.
        if (deviceChoiceRef.current) {
          modeRef.current = "device";
          setState(readDeviceState());
        } else {
          modeRef.current = "demo";
          setState(emptyCloudState());
        }
        setPendingDeviceGroupCount(pendingDeviceGroups().length);
      }
    };
    supabase.auth.getSession().then(({ data }) => {
      handleSession(data.session?.user ?? null);
      if (!cancelled) setAuthChecked(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      handleSession(session?.user ?? null, event);
    });
    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, [getSupabase]);

  // Load the account's real data once signed in.
  useEffect(() => {
    if (!user) return;
    refresh().catch((error: unknown) => {
      haptic("error"); toast.error("Could not load your groups", {
        description: error instanceof Error ? error.message : "Check your connection and reopen Tabsy.",
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    // Persistence is strictly per-mode and never account-shaped: device
    // mode writes only the device key, dev demo only the demo key, cloud
    // writes nothing. State must never overwrite stored data before
    // hydration has read it.
    if (!hydrated || user) return;
    if (deviceChoice) {
      writeDeviceState(state);
      return;
    }
    if (isSupabaseConfigured) return;
    try {
      localStorage.setItem(STORAGE_KEY, serializeState(state));
    } catch {
      // storage full or unavailable; the app keeps working in memory
    }
  }, [state, hydrated, user, deviceChoice]);

  useEffect(() => {
    const theme = state.profile.theme;
    const root = document.documentElement;
    if (theme === "system") {
      // A quick header toggle choice outranks the system preference.
      let quick: string | null = null;
      try { quick = localStorage.getItem("tabsy-theme"); } catch { /* ignore */ }
      if (quick === "dark" || quick === "light") root.setAttribute("data-theme", quick);
      else root.removeAttribute("data-theme");
    } else {
      root.setAttribute("data-theme", theme);
      try { localStorage.setItem("tabsy-theme", theme); } catch { /* ignore */ }
    }
  }, [state.profile.theme]);

  const pushActivity = useCallback(
    (prev: TabsyState, item: Omit<ActivityItem, "id" | "createdAt">): ActivityItem[] => [
      { ...item, id: newId("act"), createdAt: new Date().toISOString() },
      ...prev.activity,
    ],
    [],
  );

  /**
   * Cloud write pattern: the optimistic local change is already applied;
   * run the RPC, then refetch so ids/versions/activity are server truth.
   * On failure roll back to the pre-write snapshot and say so — a write
   * is never silently lost.
   */
  const cloudWrite = useCallback(
    (
      snapshot: TabsyState,
      write: (supabase: SupabaseClient) => Promise<unknown>,
      failureTitle: string,
    ): Promise<boolean> => {
      const ownerId = userIdRef.current;
      const run = async (): Promise<boolean> => {
        if (userIdRef.current !== ownerId) return false;
        try {
          await write(getSupabase());
        } catch (error) {
          if (userIdRef.current !== ownerId) return false;
          // RPC failed: resync from the server rather than restoring a
          // snapshot that could clobber a later optimistic write.
          const resynced = await refresh().catch(() => null);
          if (!resynced && userIdRef.current === ownerId) setState(snapshot);
          haptic("error"); toast.error(failureTitle, {
            description:
              error instanceof Error
                ? error.message
                : "It was not saved. Check your connection and try again.",
          });
          return false;
        }
        // The write landed. A refresh failure must not report "not
        // saved" or roll back — that invites a duplicate retry.
        try {
          await refresh();
        } catch {
          if (userIdRef.current === ownerId) {
            toast("Saved", {
              description: "Could not refresh just now — reopen Tabsy to see the latest.",
            });
          }
        }
        return true;
      };
      // Serialise cloud writes so RPCs, refreshes and rollbacks from
      // concurrent actions can never interleave.
      const result = writeQueue.current.then(run, run);
      writeQueue.current = result.catch(() => undefined);
      return result;
    },
    [getSupabase, refresh],
  );

  const balancesFor = useCallback(
    (group: Group) =>
      computeBalances(
        group.members.map((m) => m.id),
        state.expenses
          .filter((e) => e.groupId === group.id)
          .map((e) => ({
            paidBy: e.paidByMemberId,
            splits: e.splits,
            deleted: Boolean(e.deletedAt),
          })),
        state.settlements
          .filter((s) => s.groupId === group.id)
          .map((s) => ({
            from: s.fromMemberId,
            to: s.toMemberId,
            amountMinor: s.amountMinor,
            voided: Boolean(s.voidedAt),
          })),
      ),
    [state.expenses, state.settlements],
  );

  const store = useMemo<Store>(
    () => ({
      state,
      ready,
      authChecked,
      mode,
      enterDevice: () => {
        if (userIdRef.current) return;
        const deviceState = enterDeviceMode();
        deviceChoiceRef.current = true;
        modeRef.current = "device";
        setDeviceChoice(true);
        setState(deviceState);
        setPendingDeviceGroupCount(pendingDeviceGroups().length);
      },
      pendingDeviceGroupCount,
      importDevice: async () => {
        if (modeRef.current !== "cloud" || !user) return { groups: 0, failures: [] };
        const pending = pendingDeviceGroups();
        if (pending.length === 0) return { groups: 0, failures: [] };
        const result = await importDeviceGroups(
          getSupabase(),
          user,
          readDeviceState(),
          pending.map((g) => g.id),
        );
        markDeviceGroupsImported(result.importedGroupIds);
        setPendingDeviceGroupCount(pendingDeviceGroups().length);
        await refresh().catch(() => null);
        return { groups: result.importedGroupIds.length, failures: result.failures };
      },
      deleteDeviceData: () => {
        clearDeviceMode();
        deviceChoiceRef.current = false;
        setDeviceChoice(false);
        setPendingDeviceGroupCount(0);
        if (modeRef.current === "device") {
          modeRef.current = "demo";
          setState(emptyCloudState());
        }
      },
      cloudConfigured: isSupabaseConfigured,
      userEmail: user?.email ?? null,
      sessionExpired,
      signOut: async () => {
        if (profileTimer.current) clearTimeout(profileTimer.current);
        profileTimer.current = null;
        pendingProfile.current = {};
        intentionalSignOut.current = true;
        if (isSupabaseConfigured) await getSupabase().auth.signOut();
      },
      deleteAccount: async () => {
        if (modeRef.current !== "cloud") throw new Error("Sign in first to delete your account.");
        if (profileTimer.current) clearTimeout(profileTimer.current);
        profileTimer.current = null;
        pendingProfile.current = {};
        // Server first: if the RPC fails the account still exists and
        // the user stays signed in to retry. Only then clear the local
        // session (the auth user is gone, so local scope — a global
        // sign-out call would fail against a deleted user).
        await cloudDeleteAccount(getSupabase());
        intentionalSignOut.current = true;
        await getSupabase().auth.signOut({ scope: "local" }).catch(() => undefined);
      },
      refresh,
      createInviteLink: async (groupId) => {
        if (modeRef.current !== "cloud") return null;
        const token = await cloudCreateInvitation(getSupabase(), groupId);
        return `${window.location.origin}/join/${token}`;
      },
      balancesFor,
      expensesFor: (groupId) =>
        state.expenses
          .filter((e) => e.groupId === groupId && !e.deletedAt)
          .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
      settlementsFor: (groupId) =>
        state.settlements
          .filter((s) => s.groupId === groupId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      activityFor: (groupId) =>
        state.activity
          .filter((a) => !groupId || a.groupId === groupId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),

      createGroup: async (input) => {
        if (modeRef.current === "cloud") {
          // No optimistic temp id here: the caller opens the group and the
          // invite sheet immediately, so wait for the real row.
          const groupId = await cloudCreateGroup(getSupabase(), input);
          const fresh = await refresh().catch(() => null);
          const group = fresh?.groups.find((g) => g.id === groupId);
          if (!group)
            throw new Error("Group was created and saved, but could not be loaded just now. Reopen Tabsy — do not create it again.");
          return group;
        }
        const group: Group = {
          id: newId("grp"),
          name: input.name,
          emoji: input.emoji,
          color: input.color,
          type: input.type,
          currency: input.currency,
          createdAt: new Date().toISOString(),
          members: [
            {
              id: "you",
              name: "You",
              isYou: true,
              upiId: state.profile.upiId || undefined,
              joinedAt: new Date().toISOString(),
            },
            ...input.placeholderNames.map((name) => ({
              id: newId("mem"),
              name,
              placeholder: true,
              joinedAt: new Date().toISOString(),
            })),
          ],
        };
        setState((prev) => ({
          ...prev,
          groups: [group, ...prev.groups],
          lastGroupId: group.id,
          activity: pushActivity(prev, {
            groupId: group.id,
            kind: "group",
            text: `You created ${group.name}`,
          }),
        }));
        return group;
      },

      addExpense: (input) => {
        const expense: Expense = {
          ...input,
          id: newId("exp"),
          createdAt: new Date().toISOString(),
        };
        const snapshot = stateRef.current;
        setState((prev) => {
          const group = prev.groups.find((g) => g.id === expense.groupId);
          const payer = group?.members.find((m) => m.id === expense.paidByMemberId);
          return {
            ...prev,
            expenses: [expense, ...prev.expenses],
            groups: prev.groups.map((g) =>
              g.id === expense.groupId
                ? { ...g, lastCurrencyUsed: expense.originalCurrency }
                : g,
            ),
            activity: pushActivity(prev, {
              groupId: expense.groupId,
              kind: "expense",
              text: `${payer?.isYou ? "You" : (payer?.name ?? "Someone")} added ${expense.description}`,
              detail: `Split ${expense.splitMethod === "equal" ? "equally" : expense.splitMethod} among ${expense.splits.length}`,
            }),
          };
        });
        if (modeRef.current === "cloud") {
          return cloudWrite(snapshot, (s) => cloudCreateExpense(s, input), "Expense not saved");
        }
        return Promise.resolve(true);
      },

      updateExpense: (expense) => {
        const snapshot = stateRef.current;
        setState((prev) => ({
          ...prev,
          expenses: prev.expenses.map((e) => (e.id === expense.id ? expense : e)),
          activity: pushActivity(prev, {
            groupId: expense.groupId,
            kind: "expense",
            text: `You edited ${expense.description}`,
          }),
        }));
        if (modeRef.current === "cloud") {
          return cloudWrite(snapshot, (s) => cloudUpdateExpense(s, expense), "Changes not saved");
        }
        return Promise.resolve(true);
      },

      deleteExpense: (expenseId) => {
        const snapshot = stateRef.current;
        setState((prev) => {
          const expense = prev.expenses.find((e) => e.id === expenseId);
          if (!expense) return prev;
          return {
            ...prev,
            expenses: prev.expenses.map((e) =>
              e.id === expenseId ? { ...e, deletedAt: new Date().toISOString() } : e,
            ),
            activity: pushActivity(prev, {
              groupId: expense.groupId,
              kind: "expense",
              text: `You deleted ${expense.description}`,
            }),
          };
        });
        if (modeRef.current === "cloud") {
          return cloudWrite(snapshot, (s) => cloudDeleteExpense(s, expenseId), "Delete did not go through");
        }
        return Promise.resolve(true);
      },

      restoreExpense: (expenseId) => {
        const snapshot = stateRef.current;
        setState((prev) => ({
          ...prev,
          expenses: prev.expenses.map((e) =>
            e.id === expenseId ? { ...e, deletedAt: null } : e,
          ),
        }));
        if (modeRef.current === "cloud") {
          return cloudWrite(snapshot, (s) => cloudRestoreExpense(s, expenseId), "Undo did not go through");
        }
        return Promise.resolve(true);
      },

      recordSettlement: (input) => {
        const settlement: Settlement = {
          ...input,
          id: newId("set"),
          createdAt: new Date().toISOString(),
        };
        const snapshot = stateRef.current;
        setState((prev) => {
          const group = prev.groups.find((g) => g.id === settlement.groupId);
          const from = group?.members.find((m) => m.id === settlement.fromMemberId);
          const to = group?.members.find((m) => m.id === settlement.toMemberId);
          return {
            ...prev,
            settlements: [settlement, ...prev.settlements],
            activity: pushActivity(prev, {
              groupId: settlement.groupId,
              kind: "settlement",
              text: `${from?.isYou ? "You" : (from?.name ?? "Someone")} paid ${to?.isYou ? "you" : (to?.name ?? "someone")}`,
              detail: settlement.method.toUpperCase(),
            }),
          };
        });
        if (modeRef.current === "cloud") {
          return cloudWrite(snapshot, (s) => cloudRecordSettlement(s, input), "Settlement not saved");
        }
        return Promise.resolve(true);
      },

      voidSettlement: (settlementId, reason) => {
        const snapshot = stateRef.current;
        setState((prev) => {
          const settlement = prev.settlements.find((s) => s.id === settlementId);
          if (!settlement) return prev;
          return {
            ...prev,
            settlements: prev.settlements.map((s) =>
              s.id === settlementId
                ? { ...s, voidedAt: new Date().toISOString(), voidReason: reason }
                : s,
            ),
            activity: pushActivity(prev, {
              groupId: settlement.groupId,
              kind: "settlement",
              text: "A settlement was voided",
              detail: reason,
            }),
          };
        });
        if (modeRef.current === "cloud") {
          return cloudWrite(snapshot, (s) => cloudVoidSettlement(s, settlementId, reason), "Void did not go through");
        }
        return Promise.resolve(true);
      },

      addPlaceholder: async (groupId, name) => {
        if (modeRef.current === "cloud") {
          const memberId = await cloudAddPlaceholder(getSupabase(), groupId, name);
          const fresh = await refresh().catch(() => null);
          const member = fresh?.groups
            .find((g) => g.id === groupId)
            ?.members.find((m) => m.id === memberId);
          return (
            member ?? {
              id: memberId,
              name,
              placeholder: true,
              joinedAt: new Date().toISOString(),
            }
          );
        }
        const member: Member = {
          id: newId("mem"),
          name,
          placeholder: true,
          joinedAt: new Date().toISOString(),
        };
        setState((prev) => ({
          ...prev,
          groups: prev.groups.map((g) =>
            g.id === groupId ? { ...g, members: [...g.members, member] } : g,
          ),
          activity: pushActivity(prev, {
            groupId,
            kind: "member",
            text: `You added ${name} by name`,
            detail: "Not on Tabsy yet",
          }),
        }));
        return member;
      },

      archiveGroup: (groupId) => {
        const snapshot = stateRef.current;
        setState((prev) => ({
          ...prev,
          groups: prev.groups.map((g) =>
            g.id === groupId ? { ...g, archivedAt: new Date().toISOString() } : g,
          ),
        }));
        if (modeRef.current === "cloud") {
          return cloudWrite(snapshot, (s) => cloudArchiveGroup(s, groupId), "Archive did not go through");
        }
        return Promise.resolve(true);
      },

      updateGroup: (groupId, patch) => {
        const snapshot = stateRef.current;
        setState((prev) => ({
          ...prev,
          groups: prev.groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)),
        }));
        if (modeRef.current === "cloud") {
          return cloudWrite(snapshot, (s) => cloudUpdateGroup(s, groupId, patch), "Group changes not saved");
        }
        return Promise.resolve(true);
      },

      updateProfile: (patch) => {
        setState((prev) => ({ ...prev, profile: { ...prev.profile, ...patch } }));
        if (modeRef.current !== "cloud") return;
        // Profile fields edit per keystroke; coalesce into one RPC.
        pendingProfile.current = { ...pendingProfile.current, ...patch };
        if (profileTimer.current) clearTimeout(profileTimer.current);
        profileTimer.current = setTimeout(() => {
          const toSend = { ...pendingProfile.current };
          pendingProfile.current = {};
          // An in-progress UPI ID fails the server check constraint; only
          // send it once it looks complete (or cleared).
          if (toSend.upiId && !validateVpa(toSend.upiId)) delete toSend.upiId;
          if (Object.keys(toSend).length === 0) return;
          void cloudUpdateProfile(getSupabase(), toSend).catch((error: unknown) => {
            haptic("error"); toast.error("Profile not saved", {
              description: error instanceof Error ? error.message : "Check your connection and try again.",
            });
          });
        }, 800);
      },

      setLastGroup: (groupId) => {
        try {
          localStorage.setItem(LAST_GROUP_KEY, groupId);
        } catch {
          // ignore
        }
        setState((prev) =>
          prev.lastGroupId === groupId ? prev : { ...prev, lastGroupId: groupId },
        );
      },

      updateMemberUpi: (groupId, memberId, upiId) => {
        if (modeRef.current === "cloud") return;
        setState((prev) => ({
          ...prev,
          groups: prev.groups.map((g) =>
            g.id === groupId
              ? {
                  ...g,
                  members: g.members.map((m) =>
                    m.id === memberId ? { ...m, upiId: upiId || undefined } : m,
                  ),
                }
              : g,
          ),
        }));
      },

      resetDemo: () => {
        if (modeRef.current !== "demo") return;
        try {
          localStorage.removeItem(STORAGE_KEY);
        } catch {
          // ignore
        }
        setState(seedState());
      },
    }),
    [state, ready, authChecked, mode, user, sessionExpired, pendingDeviceGroupCount, balancesFor, pushActivity, cloudWrite, getSupabase, refresh],
  );

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useTabsy(): Store {
  const store = useContext(Ctx);
  if (!store) throw new Error("useTabsy must be used inside TabsyProvider");
  return store;
}

export function memberName(group: Group, memberId: string): string {
  const member = group.members.find((m) => m.id === memberId);
  if (!member) return "Former member";
  return member.isYou ? "You" : member.name;
}
