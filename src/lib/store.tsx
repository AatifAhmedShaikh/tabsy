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

const STORAGE_KEY = "tabsy-state-v1";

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

interface Store {
  state: TabsyState;
  ready: boolean;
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
  }) => Group;
  addExpense: (expense: Omit<Expense, "id" | "createdAt">) => Expense;
  updateExpense: (expense: Expense) => void;
  deleteExpense: (expenseId: string) => void;
  restoreExpense: (expenseId: string) => void;
  recordSettlement: (settlement: Omit<Settlement, "id" | "createdAt">) => Settlement;
  voidSettlement: (settlementId: string, reason?: string) => void;
  addPlaceholder: (groupId: string, name: string) => Member;
  archiveGroup: (groupId: string) => void;
  updateGroup: (groupId: string, patch: Partial<Group>) => void;
  updateProfile: (patch: Partial<Profile>) => void;
  setLastGroup: (groupId: string) => void;
  resetDemo: () => void;
}

const Ctx = createContext<Store | null>(null);

export function TabsyProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<TabsyState>(() => seedState());
  const [ready, setReady] = useState(false);
  const hydrated = useRef(false);

  useEffect(() => {
    // Hydrate from localStorage after mount so server and first client
    // render agree on the seed data.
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
    hydrated.current = true;
    setReady(true);
  }, []);

  useEffect(() => {
    if (!hydrated.current) return;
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

      createGroup: (input) => {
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
        return expense;
      },

      updateExpense: (expense) =>
        setState((prev) => ({
          ...prev,
          expenses: prev.expenses.map((e) => (e.id === expense.id ? expense : e)),
          activity: pushActivity(prev, {
            groupId: expense.groupId,
            kind: "expense",
            text: `You edited ${expense.description}`,
          }),
        })),

      deleteExpense: (expenseId) =>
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
        }),

      restoreExpense: (expenseId) =>
        setState((prev) => ({
          ...prev,
          expenses: prev.expenses.map((e) =>
            e.id === expenseId ? { ...e, deletedAt: null } : e,
          ),
        })),

      recordSettlement: (input) => {
        const settlement: Settlement = {
          ...input,
          id: newId("set"),
          createdAt: new Date().toISOString(),
        };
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
        return settlement;
      },

      voidSettlement: (settlementId, reason) =>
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
        }),

      addPlaceholder: (groupId, name) => {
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

      archiveGroup: (groupId) =>
        setState((prev) => ({
          ...prev,
          groups: prev.groups.map((g) =>
            g.id === groupId ? { ...g, archivedAt: new Date().toISOString() } : g,
          ),
        })),

      updateGroup: (groupId, patch) =>
        setState((prev) => ({
          ...prev,
          groups: prev.groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)),
        })),

      updateProfile: (patch) =>
        setState((prev) => ({ ...prev, profile: { ...prev.profile, ...patch } })),

      setLastGroup: (groupId) =>
        setState((prev) =>
          prev.lastGroupId === groupId ? prev : { ...prev, lastGroupId: groupId },
        ),

      resetDemo: () => {
        try {
          localStorage.removeItem(STORAGE_KEY);
        } catch {
          // ignore
        }
        setState(seedState());
      },
    }),
    [state, ready, balancesFor, pushActivity],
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
