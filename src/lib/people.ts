import { pairwiseDebts } from "./money/balances";
import { contactKey } from "./contacts";
import type { Expense, Group, Settlement } from "./types";

/**
 * One person across all your groups. Membership rows are per-group, so
 * identity is the normalised name — the same heuristic the rest of the
 * app uses for placeholders. "Priya" in two groups is one person here;
 * two different Priyas need surname initials to stay apart (the
 * create-group flow already nudges that way).
 */
export interface PersonGroupBalance {
  group: Group;
  memberId: string;
  /** Positive: they owe you in this group. Negative: you owe them. */
  netVsYouMinor: number;
  /** Their overall net position in the group. */
  memberNetMinor: number;
  placeholder: boolean;
}

export interface Person {
  key: string;
  name: string;
  placeholder: boolean;
  groups: PersonGroupBalance[];
  /** Net vs you per currency, summed across groups. */
  netByCurrency: Map<string, number>;
  lastActivityAt: string;
}

export function aggregatePeople(
  groups: Group[],
  expenses: Expense[],
  settlements: Settlement[],
  balancesFor: (group: Group) => Map<string, number>,
): Person[] {
  const people = new Map<string, Person>();
  for (const group of groups) {
    if (group.archivedAt) continue;
    const you = group.members.find((m) => m.isYou);
    if (!you) continue;
    const groupExpenses = expenses.filter((e) => e.groupId === group.id && !e.deletedAt);
    const groupSettlements = settlements.filter(
      (s) =>
        s.groupId === group.id &&
        !s.voidedAt &&
        (s.status === undefined || s.status === "confirmed"),
    );
    const pairs = pairwiseDebts(
      groupExpenses.map((e) => ({ paidBy: e.paidByMemberId, splits: e.splits })),
      groupSettlements.map((s) => ({
        from: s.fromMemberId,
        to: s.toMemberId,
        amountMinor: s.amountMinor,
      })),
    );
    const balances = balancesFor(group);
    const lastActivityAt =
      [...groupExpenses, ...groupSettlements]
        .map((x) => x.createdAt)
        .sort()
        .at(-1) ?? group.createdAt;

    for (const member of group.members) {
      if (member.isYou) continue;
      let netVsYou = 0;
      for (const pair of pairs) {
        if (pair.from === member.id && pair.to === you.id) netVsYou += pair.amountMinor;
        if (pair.from === you.id && pair.to === member.id) netVsYou -= pair.amountMinor;
      }
      const key = contactKey(member.name);
      const person = people.get(key) ?? {
        key,
        name: member.name,
        placeholder: true,
        groups: [],
        netByCurrency: new Map<string, number>(),
        lastActivityAt: "",
      };
      // A real account in any group means they are on Tabsy.
      if (!member.placeholder) person.placeholder = false;
      person.groups.push({
        group,
        memberId: member.id,
        netVsYouMinor: netVsYou,
        memberNetMinor: balances.get(member.id) ?? 0,
        placeholder: Boolean(member.placeholder),
      });
      person.netByCurrency.set(
        group.currency,
        (person.netByCurrency.get(group.currency) ?? 0) + netVsYou,
      );
      if (lastActivityAt > person.lastActivityAt) person.lastActivityAt = lastActivityAt;
      people.set(key, person);
    }
  }
  // Open balances first (biggest first), then recent activity, then name.
  return [...people.values()].sort((a, b) => {
    const aOpen = Math.max(0, ...[...a.netByCurrency.values()].map(Math.abs));
    const bOpen = Math.max(0, ...[...b.netByCurrency.values()].map(Math.abs));
    if (aOpen !== bOpen) return bOpen - aOpen;
    if (a.lastActivityAt !== b.lastActivityAt)
      return b.lastActivityAt.localeCompare(a.lastActivityAt);
    return a.name.localeCompare(b.name);
  });
}

/** People who owe you, per currency — the Home settle nudge. */
export function settleNudges(
  people: Person[],
): { person: Person; currency: string; amountMinor: number; groupCount: number }[] {
  const nudges: { person: Person; currency: string; amountMinor: number; groupCount: number }[] = [];
  for (const person of people) {
    for (const [currency, net] of person.netByCurrency) {
      if (net <= 0) continue;
      const groupCount = person.groups.filter(
        (g) => g.group.currency === currency && g.netVsYouMinor > 0,
      ).length;
      nudges.push({ person, currency, amountMinor: net, groupCount });
    }
  }
  return nudges.sort((a, b) => b.amountMinor - a.amountMinor);
}
