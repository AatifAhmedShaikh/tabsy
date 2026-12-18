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
import { computeBalances } from "./money/balances";
import { isSupabaseConfigured } from "./env";
import { createClient } from "./supabase/client";
import { validateVpa } from "./upi";
import {
  cloudAddPlaceholder,
  cloudArchiveGroup,
  cloudCreateExpense,
  cloudCreateGroup,
  cloudCreateInvitation,
  cloudDeleteExpense,
  cloudRecordSettlement,
  cloudRestoreExpense,
  cloudUpdateExpense,
  cloudUpdateGroup,
  cloudUpdateProfile,
  cloudVoidSettlement,
  fetchCloudState,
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
  /** demo = local seed/localStorage; cloud = signed in, Supabase-backed */
  mode: StoreMode;
  /** true when a Supabase project is configured (sign-in is possible) */
  cloudConfigured: boolean;
  userEmail: string | null;
  signOut: () => Promise<void>;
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
  addExpense: (expense: Omit<Expense, "id" | "createdAt">) => Expense;
  updateExpense: (expense: Expense) => void;
  deleteExpense: (expenseId: string) => void;
  restoreExpense: (expenseId: string) => void;
  recordSettlement: (settlement: Omit<Settlement, "id" | "createdAt">) => Settlement;
  voidSettlement: (settlementId: string, reason?: string) => void;
  addPlaceholder: (groupId: string, name: string) => Promise<Member>;
  archiveGroup: (groupId: string) => void;
  updateGroup: (groupId: string, patch: Partial<Group>) => void;
  updateProfile: (patch: Partial<Profile>) => void;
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
  const hydrated = useRef(false);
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

  const refresh = useCallback(async (): Promise<TabsyState | null> => {
    if (!user) return null;
    const fresh = await fetchCloudState(getSupabase(), user);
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

  // Dev-demo hydration (unconfigured only) + auth session tracking.
  useEffect(() => {
    if (!isSupabaseConfigured) {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as TabsyState;
          // eslint-disable-next-line react-hooks/set-state-in-effect
          if (parsed && Array.isArray(parsed.groups)) setState(parsed);
        }
      } catch {
        // corrupted storage falls back to seed data
      }
    }
    hydrated.current = true;
    setReady(true);

    if (!isSupabaseConfigured) return;
    const supabase = getSupabase();
    let cancelled = false;
    const handleSession = (nextUser: User | null) => {
      if (cancelled) return;
      const previousId = userIdRef.current;
      userIdRef.current = nextUser?.id ?? null;
      setUser(nextUser);
      if (nextUser && nextUser.id !== previousId) {
        // Entering cloud mode: never mix demo groups into the account.
        modeRef.current = "cloud";
        setState(emptyCloudState());
      } else if (!nextUser && previousId) {
        // Signed out of a configured build: clear to empty. The app
        // surface redirects to /login; demo data never reappears here.
        modeRef.current = "demo";
        setState(emptyCloudState());
      }
    };
    supabase.auth.getSession().then(({ data }) => {
      handleSession(data.session?.user ?? null);
      if (!cancelled) setAuthChecked(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      handleSession(session?.user ?? null);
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
      toast.error("Could not load your groups", {
        description: error instanceof Error ? error.message : "Check your connection and reopen Tabsy.",
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    if (!hydrated.current || modeRef.current !== "demo") return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // storage full or unavailable; the app keeps working in memory
    }
  }, [state]);

  useEffect(() => {
    const theme = state.profile.theme;
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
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
    (snapshot: TabsyState, write: (supabase: SupabaseClient) => Promise<unknown>, failureTitle: string) => {
      void (async () => {
        try {
          await write(getSupabase());
          await refresh();
        } catch (error) {
          setState(snapshot);
          toast.error(failureTitle, {
            description: error instanceof Error ? error.message : "It was not saved. Check your connection and try again.",
          });
        }
      })();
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
      cloudConfigured: isSupabaseConfigured,
      userEmail: user?.email ?? null,
      signOut: async () => {
        if (isSupabaseConfigured) await getSupabase().auth.signOut();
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
          const fresh = await refresh();
          const group = fresh?.groups.find((g) => g.id === groupId);
          if (!group) throw new Error("Group was created but could not be loaded. Reopen Tabsy.");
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
          cloudWrite(snapshot, (s) => cloudCreateExpense(s, input), "Expense not saved");
        }
        return expense;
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
          cloudWrite(snapshot, (s) => cloudUpdateExpense(s, expense), "Changes not saved");
        }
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
          cloudWrite(snapshot, (s) => cloudDeleteExpense(s, expenseId), "Delete did not go through");
        }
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
          cloudWrite(snapshot, (s) => cloudRestoreExpense(s, expenseId), "Undo did not go through");
        }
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
          cloudWrite(snapshot, (s) => cloudRecordSettlement(s, input), "Settlement not saved");
        }
        return settlement;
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
          cloudWrite(snapshot, (s) => cloudVoidSettlement(s, settlementId, reason), "Void did not go through");
        }
      },

      addPlaceholder: async (groupId, name) => {
        if (modeRef.current === "cloud") {
          const memberId = await cloudAddPlaceholder(getSupabase(), groupId, name);
          const fresh = await refresh();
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
          cloudWrite(snapshot, (s) => cloudArchiveGroup(s, groupId), "Archive did not go through");
        }
      },

      updateGroup: (groupId, patch) => {
        const snapshot = stateRef.current;
        setState((prev) => ({
          ...prev,
          groups: prev.groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)),
        }));
        if (modeRef.current === "cloud") {
          cloudWrite(snapshot, (s) => cloudUpdateGroup(s, groupId, patch), "Group changes not saved");
        }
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
            toast.error("Profile not saved", {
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

      resetDemo: () => {
        if (modeRef.current === "cloud") return;
        try {
          localStorage.removeItem(STORAGE_KEY);
        } catch {
          // ignore
        }
        setState(seedState());
      },
    }),
    [state, ready, authChecked, mode, user, balancesFor, pushActivity, cloudWrite, getSupabase, refresh],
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
