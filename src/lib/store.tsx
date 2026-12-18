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
import { isActiveMember } from "./types";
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
import { normalizeCashAppTag, normalizeVenmoUsername } from "./payments";
import { clearContacts, duplicateName, duplicateNameMessage } from "./contacts";
import {
  clearDeviceMode,
  markDeviceGroupsImported,
  pendingDeviceGroups,
  readDeviceState,
} from "./device";
import {
  cloudAddPlaceholder,
  cloudArchiveGroup,
  cloudCreateExpense,
  cloudCreateGroup,
  cloudConfirmSettlement,
  cloudCreateInvitation,
  cloudCreateSettleLink,
  cloudRejectSettlement,
  cloudResplitEqualExpenses,
  cloudDeleteAccount,
  cloudDeleteExpense,
  cloudRecordSettlement,
  cloudRestoreExpense,
  cloudUpdateExpense,
  cloudUpdateGroup,
  cloudUpdateProfile,
  cloudVoidSettlement,
  fetchCloudState,
  friendlyErrorMessage,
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

export type StoreMode = "demo" | "cloud";

interface Store {
  state: TabsyState;
  ready: boolean;
  /** true once the initial session check finished (always true unconfigured) */
  authChecked: boolean;
  /**
   * cloud = signed in, Supabase-backed (the only production mode).
   * demo = seed data, landing page and unconfigured dev builds only.
   * Device-only entry was removed; leftover device groups from before
   * can still be imported after sign-in, never deleted silently.
   */
  mode: StoreMode;
  /** Leftover device groups not yet imported into the signed-in account. */
  pendingDeviceGroupCount: number;
  /** Copy pending device groups into the account. Cloud mode only. */
  importDevice: () => Promise<{ groups: number; failures: string[] }>;
  /** Erase leftover device-mode data from this browser. */
  deleteDeviceData: () => void;
  /** true when a Supabase project is configured (sign-in is possible) */
  cloudConfigured: boolean;
  userEmail: string | null;
  /** true when a session ended without the user logging out (expiry/revoke) */
  sessionExpired: boolean;
  /** Session check failed (not "signed out"): show error + retry, never redirect. */
  authError: string | null;
  /**
   * First cloud load for the signed-in account. "loading"/"error" must
   * never render as the first-run empty state.
   */
  initialLoadStatus: "idle" | "loading" | "ready" | "error";
  initialLoadError: string | null;
  /** Re-run whichever failed: the session check, or the first cloud load. */
  retryLoad: () => Promise<void>;
  /**
   * Resolves true only once the session is verified gone. False means
   * the user is still signed in — do not claim otherwise.
   */
  signOut: () => Promise<boolean>;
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
  /** Receiver confirms a pending settlement; balances update. */
  confirmSettlement: (settlementId: string) => Promise<boolean>;
  /** Receiver rejects a pending settlement claim. */
  rejectSettlement: (settlementId: string, reason?: string) => Promise<boolean>;
  /** No-account settle link for a placeholder member; null in demo. */
  createSettleLink: (groupId: string, memberId: string) => Promise<string | null>;
  /** Include a member in past equal-split expenses. Cloud RPC or demo-local. */
  resplitMember: (
    groupId: string,
    memberId: string,
    since: string | null,
  ) => Promise<{ resplit: number; skipped: number }>;
  addPlaceholder: (groupId: string, name: string) => Promise<Member>;
  archiveGroup: (groupId: string) => Promise<boolean>;
  unarchiveGroup: (groupId: string) => Promise<boolean>;
  updateGroup: (groupId: string, patch: Partial<Group>) => Promise<boolean>;
  updateProfile: (patch: Partial<Profile>) => void;
  /** Save a member's UPI ID locally (dev demo only; cloud profiles own theirs). */
  updateMemberUpi: (groupId: string, memberId: string, upiId: string) => void;
  setLastGroup: (groupId: string) => void;
  resetDemo: () => void;
}

const Ctx = createContext<Store | null>(null);

function emptyCloudState(): TabsyState {
  return {
    profile: { name: "", username: null, upiId: "", venmoUsername: "", cashAppTag: "", defaultCurrency: "INR", theme: "system" },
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
  const [pendingDeviceGroupCount, setPendingDeviceGroupCount] = useState(0);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [initialLoadStatus, setInitialLoadStatus] = useState<
    "idle" | "loading" | "ready" | "error"
  >("idle");
  const [initialLoadError, setInitialLoadError] = useState<string | null>(null);
  /** Account whose first cloud load already resolved (ready or error). */
  const initialLoadForRef = useRef<string | null>(null);
  // Distinguishes "user tapped Log out / deleted account" from a session
  // that expired or was revoked underneath us.
  const intentionalSignOut = useRef(false);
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

  const mode: StoreMode = user ? "cloud" : "demo";
  const modeRef = useRef(mode);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  const getSupabase = useCallback((): SupabaseClient => {
    if (!supabaseRef.current) supabaseRef.current = createClient();
    return supabaseRef.current;
  }, []);

  /**
   * Account-scoped local cleanup for logout / account deletion:
   * synced contacts (phone numbers!), expense drafts and per-group
   * prefs, the last-opened group, leftover device-mode groups and the
   * dev-demo state. Theme/haptics are device preferences, not account
   * data, and stay.
   */
  const clearAccountLocalData = useCallback(() => {
    clearContacts();
    clearDeviceMode();
    setPendingDeviceGroupCount(0);
    try {
      const doomed: string[] = [STORAGE_KEY, LAST_GROUP_KEY];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (
          key &&
          (key.startsWith("tabsy-draft-") || key.startsWith("tabsy-group-prefs-"))
        ) {
          doomed.push(key);
        }
      }
      for (const key of doomed) localStorage.removeItem(key);
    } catch {
      // storage unavailable; nothing persisted to clear
    }
  }, []);

  const refreshFor = useCallback(
    async (target: User): Promise<TabsyState | null> => {
      const requestedFor = target.id;
      const fresh = await fetchCloudState(getSupabase(), target);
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
    },
    [getSupabase],
  );

  const refresh = useCallback(async (): Promise<TabsyState | null> => {
    if (!user) return null;
    return refreshFor(user);
  }, [user, refreshFor]);

  /**
   * First load for an account: skeleton while it runs, an error state
   * (with retry) if it fails — never the first-run empty state, which
   * would tell a returning user their groups are gone.
   */
  const loadInitial = useCallback(
    async (target: User): Promise<void> => {
      initialLoadForRef.current = target.id;
      setInitialLoadStatus("loading");
      setInitialLoadError(null);
      try {
        const fresh = await refreshFor(target);
        if (userIdRef.current !== target.id) return;
        if (!fresh) throw new Error("Could not load your groups.");
        setInitialLoadStatus("ready");
      } catch (error) {
        if (userIdRef.current !== target.id) return;
        console.error("[tabsy] initial cloud load failed:", error);
        setInitialLoadStatus("error");
        setInitialLoadError(
          friendlyErrorMessage(error, "Check your connection and try again."),
        );
      }
    },
    [refreshFor],
  );

  const handleSession = useCallback((nextUser: User | null, event?: string) => {
    const previousId = userIdRef.current;
    if ((nextUser?.id ?? null) !== previousId) {
      // Never let a debounced profile write land on another account.
      if (profileTimer.current) clearTimeout(profileTimer.current);
      profileTimer.current = null;
      pendingProfile.current = {};
    }
    userIdRef.current = nextUser?.id ?? null;
    setUser(nextUser);
    setAuthError(null);
    if (nextUser) setSessionExpired(false);
    if (nextUser && nextUser.id !== previousId) {
      // Entering cloud mode: device groups stay on the device, intact
      // and unmixed, until the user explicitly imports them. The app
      // shows a skeleton until this account's first load resolves.
      modeRef.current = "cloud";
      initialLoadForRef.current = null;
      setInitialLoadStatus("loading");
      setInitialLoadError(null);
      setState(emptyCloudState());
      setPendingDeviceGroupCount(pendingDeviceGroups().length);
    } else if (!nextUser && previousId) {
      if (event === "SIGNED_OUT" && !intentionalSignOut.current) {
        setSessionExpired(true);
      }
      intentionalSignOut.current = false;
      // Signed out: account data is cleared immediately and never
      // written to local storage; the app surface redirects to
      // /login. Leftover device groups stay stored for import
      // (explicit logout/deletion clears them separately).
      modeRef.current = "demo";
      initialLoadForRef.current = null;
      setInitialLoadStatus("idle");
      setInitialLoadError(null);
      setState(emptyCloudState());
      setPendingDeviceGroupCount(pendingDeviceGroups().length);
    }
  }, []);

  /**
   * Session check. A failure here is NOT "signed out": surface it as
   * authError so the shell shows error + retry instead of an infinite
   * skeleton or a bounce to /login that loses the session.
   */
  const initSession = useCallback(async (): Promise<void> => {
    if (!isSupabaseConfigured) return;
    setAuthError(null);
    try {
      const { data, error } = await getSupabase().auth.getSession();
      if (error) throw error;
      handleSession(data.session?.user ?? null);
    } catch (error) {
      console.error("[tabsy] session check failed:", error);
      setAuthError(
        friendlyErrorMessage(error, "Check your connection and try again."),
      );
    } finally {
      setAuthChecked(true);
    }
  }, [getSupabase, handleSession]);

  const retryLoad = useCallback(async (): Promise<void> => {
    if (authError || !authChecked) {
      setAuthChecked(false);
      await initSession();
      return;
    }
    if (user) await loadInitial(user);
  }, [authError, authChecked, initSession, loadInitial, user]);

  // Dev-demo hydration + auth session tracking. Leftover device groups
  // are only counted here (for the import banner after sign-in); they
  // never become the app state again.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPendingDeviceGroupCount(pendingDeviceGroups().length);
    if (!isSupabaseConfigured) {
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
    void initSession();
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      handleSession(session?.user ?? null, event);
      setAuthChecked(true);
    });
    return () => {
      listener.subscription.unsubscribe();
    };
  }, [getSupabase, handleSession, initSession]);

  // Load the account's real data once signed in. Failures land in
  // initialLoadStatus="error" (error screen + retry), not a toast over
  // an empty-looking home screen.
  useEffect(() => {
    if (!user) return;
    if (initialLoadForRef.current === user.id) return;
    void loadInitial(user);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    // Only the unconfigured dev demo persists state, under its own key.
    // Cloud writes nothing locally; leftover device data is read-only
    // until imported or explicitly deleted.
    if (!hydrated || user) return;
    if (isSupabaseConfigured) return;
    try {
      localStorage.setItem(STORAGE_KEY, serializeState(state));
    } catch {
      // storage full or unavailable; the app keeps working in memory
    }
  }, [state, hydrated, user]);

  useEffect(() => {
    // Wait until the real profile is known: the default "system" before
    // cloud load must not wipe a quick-toggle choice made on landing.
    // Signed out, the quick-toggle choice is the only preference there
    // is — leave it (and the pre-paint attribute) alone.
    if (isSupabaseConfigured && !user) return;
    const profileKnown = !isSupabaseConfigured || initialLoadStatus === "ready";
    if (!profileKnown) return;
    const theme = state.profile.theme;
    const root = document.documentElement;
    if (theme === "system") {
      // System means system: drop any stale explicit choice so the
      // pre-paint script and CSS media query decide. (Previously the
      // stored quick-toggle value outranked System forever.)
      root.removeAttribute("data-theme");
      try { localStorage.removeItem("tabsy-theme"); } catch { /* ignore */ }
    } else {
      root.setAttribute("data-theme", theme);
      try { localStorage.setItem("tabsy-theme", theme); } catch { /* ignore */ }
    }
  }, [state.profile.theme, initialLoadStatus, authChecked, user]);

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
          console.error(`[tabsy] ${failureTitle}:`, error);
          haptic("error"); toast.error(failureTitle, {
            description: friendlyErrorMessage(
              error,
              "It was not saved. Check your connection and try again.",
            ),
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
            status: s.status,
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
        setPendingDeviceGroupCount(0);
      },
      cloudConfigured: isSupabaseConfigured,
      userEmail: user?.email ?? null,
      sessionExpired,
      authError,
      initialLoadStatus,
      initialLoadError,
      retryLoad,
      signOut: async () => {
        if (profileTimer.current) clearTimeout(profileTimer.current);
        profileTimer.current = null;
        pendingProfile.current = {};
        if (!isSupabaseConfigured) {
          clearAccountLocalData();
          return true;
        }
        intentionalSignOut.current = true;
        const supabase = getSupabase();
        // Default scope is global; check the error instead of assuming.
        let { error } = await supabase.auth.signOut();
        if (error) {
          console.error("[tabsy] sign-out failed, retrying global:", error);
          ({ error } = await supabase.auth.signOut({ scope: "global" }));
          if (error) console.error("[tabsy] global sign-out failed:", error);
        }
        // Only claim "logged out" once the session is actually gone.
        const { data, error: sessionError } = await supabase.auth.getSession();
        if (sessionError || data.session) {
          if (sessionError)
            console.error("[tabsy] could not verify sign-out:", sessionError);
          intentionalSignOut.current = false;
          return false;
        }
        clearAccountLocalData();
        // Listener normally clears state; make sure even if it lagged.
        if (userIdRef.current) handleSession(null, "SIGNED_OUT");
        return true;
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
        const { error } = await getSupabase().auth.signOut({ scope: "local" });
        if (error) {
          console.error("[tabsy] local sign-out after deletion failed:", error);
          // The account is gone server-side; purge any leftover auth
          // token so this browser cannot present it again.
          try {
            const doomed: string[] = [];
            for (let i = 0; i < localStorage.length; i++) {
              const key = localStorage.key(i);
              if (key && key.startsWith("sb-") && key.includes("auth-token"))
                doomed.push(key);
            }
            for (const key of doomed) localStorage.removeItem(key);
          } catch {
            // storage unavailable
          }
        }
        clearAccountLocalData();
        if (userIdRef.current) handleSession(null, "SIGNED_OUT");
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
        const seen: string[] = [];
        for (const placeholderName of input.placeholderNames) {
          if (duplicateName(seen, placeholderName)) {
            throw new Error(
              `${placeholderName.trim()} is in the list twice. Add a surname initial to tell them apart.`,
            );
          }
          seen.push(placeholderName);
        }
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
              status: "active",
              isYou: true,
              upiId: state.profile.upiId || undefined,
              joinedAt: new Date().toISOString(),
            },
            ...input.placeholderNames.map((name) => ({
              id: newId("mem"),
              name,
              status: "active" as const,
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
        // Mirror the server rule: pending until the receiver confirms,
        // unless the receiver recorded it or has no account to confirm
        // with. Demo mode confirms immediately (nobody else can act).
        const group0 = stateRef.current.groups.find((g) => g.id === input.groupId);
        const receiver = group0?.members.find((m) => m.id === input.toMemberId);
        const status: Settlement["status"] =
          modeRef.current === "cloud" &&
          receiver &&
          !receiver.placeholder &&
          !receiver.isYou &&
          receiver.status !== "left" &&
          receiver.status !== "removed"
            ? "pending"
            : "confirmed";
        const settlement: Settlement = {
          ...input,
          status: input.status ?? status,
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
              detail:
                settlement.status === "pending"
                  ? `${settlement.method.toUpperCase()} · waiting for ${to?.name ?? "them"} to confirm`
                  : settlement.method.toUpperCase(),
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
                ? { ...s, status: "voided" as const, voidedAt: new Date().toISOString(), voidReason: reason }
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

      confirmSettlement: (settlementId) => {
        const snapshot = stateRef.current;
        setState((prev) => ({
          ...prev,
          settlements: prev.settlements.map((s) =>
            s.id === settlementId ? { ...s, status: "confirmed" as const } : s,
          ),
          activity: pushActivity(prev, {
            groupId:
              prev.settlements.find((s) => s.id === settlementId)?.groupId ?? "",
            kind: "settlement",
            text: "You confirmed a settlement",
          }),
        }));
        if (modeRef.current === "cloud") {
          return cloudWrite(snapshot, (s) => cloudConfirmSettlement(s, settlementId), "Confirm did not go through");
        }
        return Promise.resolve(true);
      },

      rejectSettlement: (settlementId, reason) => {
        const snapshot = stateRef.current;
        setState((prev) => ({
          ...prev,
          settlements: prev.settlements.map((s) =>
            s.id === settlementId
              ? {
                  ...s,
                  status: "voided" as const,
                  voidedAt: new Date().toISOString(),
                  voidReason: reason ?? "rejected by receiver",
                }
              : s,
          ),
          activity: pushActivity(prev, {
            groupId:
              prev.settlements.find((s) => s.id === settlementId)?.groupId ?? "",
            kind: "settlement",
            text: "You rejected a settlement claim",
            detail: reason,
          }),
        }));
        if (modeRef.current === "cloud") {
          return cloudWrite(snapshot, (s) => cloudRejectSettlement(s, settlementId, reason), "Reject did not go through");
        }
        return Promise.resolve(true);
      },

      createSettleLink: async (groupId, memberId) => {
        if (modeRef.current !== "cloud") return null;
        const token = await cloudCreateSettleLink(getSupabase(), groupId, memberId);
        return `${window.location.origin}/settle/${token}`;
      },

      resplitMember: async (groupId, memberId, since) => {
        if (modeRef.current === "cloud") {
          const result = await cloudResplitEqualExpenses(
            getSupabase(),
            groupId,
            memberId,
            since,
          );
          await refresh().catch(() => null);
          return { resplit: result.resplit_count, skipped: result.skipped_count };
        }
        // Demo: same rule locally — equal splits only, exact recompute.
        const { splitEqual } = await import("./money/split");
        let resplit = 0;
        let skipped = 0;
        setState((prev) => {
          const group = prev.groups.find((g) => g.id === groupId);
          if (!group) return prev;
          const joinOrder = new Map(group.members.map((m, i) => [m.id, i]));
          const expenses = prev.expenses.map((expense) => {
            if (expense.groupId !== groupId || expense.deletedAt) return expense;
            if (since && expense.date < since) return expense;
            if (expense.splits.some((sp) => sp.memberId === memberId)) return expense;
            if (expense.splitMethod !== "equal") {
              skipped += 1;
              return expense;
            }
            const participants = [
              ...expense.splits.map((sp) => sp.memberId),
              memberId,
            ].sort((a, b) => (joinOrder.get(a) ?? 0) - (joinOrder.get(b) ?? 0));
            resplit += 1;
            return {
              ...expense,
              splits: splitEqual(expense.amountMinor, participants).map((sp) => ({
                memberId: sp.memberId,
                shareMinor: sp.shareMinor,
              })),
            };
          });
          return {
            ...prev,
            expenses,
            activity:
              resplit > 0
                ? pushActivity(prev, {
                    groupId,
                    kind: "expense",
                    text: "A member was included in past expenses",
                    detail: `${resplit} equal-split expenses re-split`,
                  })
                : prev.activity,
          };
        });
        return { resplit, skipped };
      },

      addPlaceholder: async (groupId, name) => {
        const existingGroup = stateRef.current.groups.find((g) => g.id === groupId);
        const clash = existingGroup
          ? duplicateName(
              existingGroup.members.filter(isActiveMember).map((m) => m.name),
              name,
            )
          : null;
        if (clash) throw new Error(duplicateNameMessage(name));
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
              status: "active" as const,
              placeholder: true,
              joinedAt: new Date().toISOString(),
            }
          );
        }
        const member: Member = {
          id: newId("mem"),
          name,
          status: "active",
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

      unarchiveGroup: (groupId) => {
        const snapshot = stateRef.current;
        setState((prev) => ({
          ...prev,
          groups: prev.groups.map((g) =>
            g.id === groupId ? { ...g, archivedAt: null } : g,
          ),
        }));
        if (modeRef.current === "cloud") {
          // archive_group(p_archive := false) already exists server-side
          // (0001, owner-only); no new RPC needed.
          return cloudWrite(
            snapshot,
            async (supabase) => {
              const { error } = await supabase.rpc("archive_group", {
                p_group_id: groupId,
                p_archive: false,
              });
              if (error) throw error;
            },
            "Unarchive did not go through",
          );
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
          // Same for Venmo/Cash App handles: send the canonical form
          // (no @/$) once valid, hold back while still being typed.
          if (toSend.venmoUsername) {
            const venmo = normalizeVenmoUsername(toSend.venmoUsername);
            if (venmo) toSend.venmoUsername = venmo;
            else delete toSend.venmoUsername;
          }
          if (toSend.cashAppTag) {
            const cashtag = normalizeCashAppTag(toSend.cashAppTag);
            if (cashtag) toSend.cashAppTag = cashtag;
            else delete toSend.cashAppTag;
          }
          if (Object.keys(toSend).length === 0) return;
          void cloudUpdateProfile(getSupabase(), toSend).catch((error: unknown) => {
            console.error("[tabsy] profile save failed:", error);
            haptic("error"); toast.error("Profile not saved", {
              description: friendlyErrorMessage(error, "Check your connection and try again."),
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
    [state, ready, authChecked, mode, user, sessionExpired, authError, initialLoadStatus, initialLoadError, retryLoad, pendingDeviceGroupCount, balancesFor, pushActivity, cloudWrite, getSupabase, refresh, clearAccountLocalData, handleSession],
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
  if (member.isYou) return "You";
  // History stays readable, but a removed/left member is never shown
  // as if they were still in the group.
  if (member.status === "removed") return `${member.name} (removed)`;
  if (member.status === "left") return `${member.name} (left)`;
  return member.name;
}
