import { formatMoney } from "./money/format";

/**
 * Group superlatives: the playful "wrapped" awards for one group.
 *
 * Inputs are deliberately minimal structural types rather than the full
 * `Group`/`Expense`/`Settlement` from `./types`, so this module does not
 * couple to fields it never reads (and a real `Group`/`Expense`/
 * `Settlement` satisfies them structurally). In particular a settlement
 * may carry a `status` of "pending" | "confirmed" | "voided"; when the
 * field is absent (legacy/demo rows) a settlement counts as confirmed
 * unless `voidedAt` is set.
 *
 * Rules shared by every category:
 * - Only the given group's rows count (`groupId` must match), deleted
 *   expenses never count, and amounts are the group-currency
 *   `amountMinor` integers.
 * - Winners are always group members; rows naming a non-member are
 *   ignored for member awards because there is no name to award.
 * - Ties break by member order in `group.members`, deterministically.
 * - A category with no qualifying data is skipped, never awarded to a
 *   zero. Output order is fixed: bank, ghost, fastest settler, biggest
 *   expense, most generous.
 */

export interface RecapMember {
  id: string;
  name: string;
}

export interface RecapGroup {
  id: string;
  name: string;
  currency: string;
  members: RecapMember[];
}

export interface RecapExpense {
  groupId: string;
  description: string;
  amountMinor: number;
  paidByMemberId: string;
  splits: { memberId: string; shareMinor: number }[];
  /** yyyy-mm-dd */
  date: string;
  deletedAt?: string | null;
}

export interface RecapSettlement {
  groupId: string;
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
  /** yyyy-mm-dd */
  date: string;
  voidedAt?: string | null;
  status?: "pending" | "confirmed" | "voided";
}

export interface Superlative {
  key: "bank" | "ghost" | "fastest_settler" | "biggest_expense" | "most_generous";
  title: string;
  memberId: string;
  memberName: string;
  detail: string;
}

const DAY_MS = 86_400_000;

/** Parse a yyyy-mm-dd date to UTC epoch ms, or null when malformed. */
function parseDate(date: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // Reject overflow dates like 2026-02-31 that Date.UTC would roll over.
  const parsed = new Date(ms);
  if (
    parsed.getUTCFullYear() !== Number(match[1]) ||
    parsed.getUTCMonth() !== Number(match[2]) - 1 ||
    parsed.getUTCDate() !== Number(match[3])
  ) {
    return null;
  }
  return ms;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Index of the maximum score, first in member order on ties; -1 if none qualify. */
function argmaxFirst(scores: number[], qualifies: (score: number) => boolean): number {
  let best = -1;
  for (let i = 0; i < scores.length; i++) {
    const score = scores[i] as number;
    if (!qualifies(score)) continue;
    if (best === -1 || score > (scores[best] as number)) best = i;
  }
  return best;
}

export function groupSuperlatives(
  group: RecapGroup,
  expenses: RecapExpense[],
  settlements: RecapSettlement[],
): Superlative[] {
  const members = group.members;
  const memberIndex = new Map(members.map((member, i) => [member.id, i]));
  const live = expenses.filter(
    (expense) => expense.groupId === group.id && !expense.deletedAt,
  );

  const paidTotal = members.map(() => 0);
  const paidCount = members.map(() => 0);
  const ownShareTotal = members.map(() => 0);

  for (const expense of live) {
    const payer = memberIndex.get(expense.paidByMemberId);
    if (payer !== undefined) {
      paidTotal[payer] = (paidTotal[payer] as number) + expense.amountMinor;
      paidCount[payer] = (paidCount[payer] as number) + 1;
    }
    for (const split of expense.splits) {
      const index = memberIndex.get(split.memberId);
      if (index !== undefined) {
        ownShareTotal[index] =
          (ownShareTotal[index] as number) + split.shareMinor;
      }
    }
  }

  const award = (
    key: Superlative["key"],
    title: string,
    index: number,
    detail: string,
  ): Superlative => {
    const member = members[index] as RecapMember;
    return { key, title, memberId: member.id, memberName: member.name, detail };
  };

  const result: Superlative[] = [];

  // The Bank: fronted the most money in total.
  const bank = argmaxFirst(paidTotal, (total) => total > 0);
  if (bank !== -1) {
    result.push(
      award(
        "bank",
        "The Bank",
        bank,
        `${formatMoney(paidTotal[bank] as number, group.currency)} fronted across ${plural(paidCount[bank] as number, "expense")}`,
      ),
    );
  }

  // The Ghost: fronted the fewest bills (zero allowed). Needs at least
  // three members for the joke to land, and is skipped when everyone
  // fronted equally often, including the no-expenses-at-all case.
  if (members.length >= 3 && live.length > 0) {
    const allEqual = paidCount.every((count) => count === paidCount[0]);
    if (!allEqual) {
      let ghost = 0;
      for (let i = 1; i < paidCount.length; i++) {
        if ((paidCount[i] as number) < (paidCount[ghost] as number)) ghost = i;
      }
      const count = paidCount[ghost] as number;
      result.push(
        award(
          "ghost",
          "The Ghost",
          ghost,
          count === 0
            ? "Never fronted a bill"
            : `Fronted only ${plural(count, "expense")}`,
        ),
      );
    }
  }

  // Fastest Settler: lowest average days between a confirmed settlement
  // the member sent and the most recent expense in the group on or
  // before that settlement's date. This is a defensible proxy for
  // "settles promptly after spending happens"; it does not age individual
  // debts, because a settlement is not tied to a specific expense.
  // Settlements with no prior expense, a bad date, or a non-member
  // sender are ignored, as are pending/voided settlements.
  const expenseDates = live
    .map((expense) => parseDate(expense.date))
    .filter((ms): ms is number => ms !== null)
    .sort((a, b) => a - b);

  const settleDaysTotal = members.map(() => 0);
  const settleCount = members.map(() => 0);
  for (const settlement of settlements) {
    if (settlement.groupId !== group.id) continue;
    if (settlement.voidedAt) continue;
    if (settlement.status !== undefined && settlement.status !== "confirmed") {
      continue;
    }
    const sender = memberIndex.get(settlement.fromMemberId);
    if (sender === undefined) continue;
    const settledAt = parseDate(settlement.date);
    if (settledAt === null) continue;
    // Most recent expense date on or before the settlement date.
    let prior: number | null = null;
    for (const ms of expenseDates) {
      if (ms > settledAt) break;
      prior = ms;
    }
    if (prior === null) continue;
    settleDaysTotal[sender] =
      (settleDaysTotal[sender] as number) + (settledAt - prior) / DAY_MS;
    settleCount[sender] = (settleCount[sender] as number) + 1;
  }

  let fastest = -1;
  let fastestAverage = Infinity;
  for (let i = 0; i < members.length; i++) {
    const count = settleCount[i] as number;
    if (count === 0) continue;
    const average = (settleDaysTotal[i] as number) / count;
    if (average < fastestAverage) {
      fastestAverage = average;
      fastest = i;
    }
  }
  if (fastest !== -1) {
    const averageText = Number.isInteger(fastestAverage)
      ? String(fastestAverage)
      : fastestAverage.toFixed(1);
    result.push(
      award(
        "fastest_settler",
        "Fastest Settler",
        fastest,
        `Settles in ${averageText} day${fastestAverage === 1 ? "" : "s"} on average (${plural(settleCount[fastest] as number, "settlement")})`,
      ),
    );
  }

  // Biggest Single Expense: its payer. Ties go to the earlier expense
  // date, then input order, so the result never depends on sort luck.
  let biggest: RecapExpense | null = null;
  for (const expense of live) {
    if (expense.amountMinor <= 0) continue;
    if (!memberIndex.has(expense.paidByMemberId)) continue;
    if (
      biggest === null ||
      expense.amountMinor > biggest.amountMinor ||
      (expense.amountMinor === biggest.amountMinor &&
        expense.date < biggest.date)
    ) {
      biggest = expense;
    }
  }
  if (biggest !== null) {
    const payer = memberIndex.get(biggest.paidByMemberId) as number;
    const description = biggest.description.trim() || "Expense";
    result.push(
      award(
        "biggest_expense",
        "Biggest Single Expense",
        payer,
        `"${description}" · ${formatMoney(biggest.amountMinor, group.currency)}`,
      ),
    );
  }

  // Most Generous: highest net fronted for others (paid minus own
  // shares), strictly positive only. In a perfectly even group nobody
  // is positive and the award is skipped.
  const netFronted = members.map(
    (_, i) => (paidTotal[i] as number) - (ownShareTotal[i] as number),
  );
  const generous = argmaxFirst(netFronted, (net) => net > 0);
  if (generous !== -1) {
    result.push(
      award(
        "most_generous",
        "Most Generous",
        generous,
        `Fronted ${formatMoney(netFronted[generous] as number, group.currency)} more than their own share`,
      ),
    );
  }

  return result;
}
