/**
 * Balances and settlement suggestions.
 *
 * Sign convention (get this right or every screen lies):
 *   net = amount paid − assigned expense shares
 *       + settlements paid − settlements received
 * Positive net = the group owes this member. Negative = they owe.
 * Sanity check: A owes B ₹100 (A net −100, B net +100). A pays B ₹100.
 * A's settlements-paid term adds +100 → net 0. B's settlements-received
 * term subtracts 100 → net 0. Correct.
 *
 * Net balances in a group always sum to zero; the property tests hold
 * that line. Deleted expenses and non-confirmed settlements (pending
 * confirmation or voided) never count.
 */

export interface BalanceExpense {
  paidBy: string;
  splits: readonly { memberId: string; shareMinor: number }[];
  /**
   * Converted total in group currency. Optional: when omitted it is the
   * sum of the splits, which the split invariants guarantee. When given,
   * it must equal that sum — a mismatch means corrupted input, and we
   * refuse to compute balances from it.
   */
  amountMinor?: number;
  deleted?: boolean;
}

export interface BalanceSettlement {
  from: string;
  to: string;
  amountMinor: number;
  voided?: boolean;
  /** Only confirmed (or unspecified, legacy) settlements count. */
  status?: "pending" | "confirmed" | "voided";
}

function countsInBalances(s: BalanceSettlement): boolean {
  return !s.voided && (s.status === undefined || s.status === "confirmed");
}

function assertMinor(value: number, what: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${what} must be a non-negative whole number of minor units.`);
  }
}

/**
 * Net balance per member, in minor units of the group currency.
 *
 * `memberIds` seeds the result (everyone starts at zero, in that order).
 * Anyone appearing in the ledger but not in `memberIds` — a former member
 * with an open balance, say — is added as encountered, so the zero-sum
 * invariant survives removals.
 */
export function computeBalances(
  memberIds: readonly string[],
  expenses: readonly BalanceExpense[],
  settlements: readonly BalanceSettlement[],
): Map<string, number> {
  const balances = new Map<string, number>();
  for (const id of memberIds) {
    if (!balances.has(id)) balances.set(id, 0);
  }
  const add = (id: string, delta: number) => {
    balances.set(id, (balances.get(id) ?? 0) + delta);
  };

  for (const expense of expenses) {
    if (expense.deleted) continue;
    let splitSum = 0;
    for (const split of expense.splits) {
      assertMinor(split.shareMinor, "Expense share");
      splitSum += split.shareMinor;
    }
    if (expense.amountMinor !== undefined) {
      assertMinor(expense.amountMinor, "Expense amount");
      if (expense.amountMinor !== splitSum) {
        throw new Error("Expense amount does not match the sum of its shares.");
      }
    }
    add(expense.paidBy, splitSum);
    for (const split of expense.splits) {
      add(split.memberId, -split.shareMinor);
    }
  }

  for (const settlement of settlements) {
    if (!countsInBalances(settlement)) continue;
    assertMinor(settlement.amountMinor, "Settlement amount");
    if (settlement.from === settlement.to) {
      throw new Error("A settlement needs two different people.");
    }
    add(settlement.from, settlement.amountMinor);
    add(settlement.to, -settlement.amountMinor);
  }

  return balances;
}

export interface SuggestedSettlement {
  from: string;
  to: string;
  amountMinor: number;
}

export type BalancesInput =
  | ReadonlyMap<string, number>
  | Readonly<Record<string, number>>
  | readonly { memberId: string; netMinor: number }[];

function toEntries(
  balances: BalancesInput,
): { memberId: string; netMinor: number; index: number }[] {
  const raw: [string, number][] =
    balances instanceof Map
      ? [...balances.entries()]
      : Array.isArray(balances)
        ? balances.map((b) => [b.memberId, b.netMinor] as [string, number])
        : Object.entries(balances);
  return raw.map(([memberId, netMinor], index) => {
    if (!Number.isSafeInteger(netMinor)) {
      throw new Error("Balances must be whole numbers of minor units.");
    }
    return { memberId, netMinor, index };
  });
}

/**
 * A simplified settlement plan: repeatedly match the largest debtor with
 * the largest creditor and transfer the smaller outstanding amount, until
 * everyone is at zero. Ties break by input order, so the plan is
 * deterministic. This is a valid simplification, never claimed "optimal".
 * Members of any status with a non-zero balance are included — a removed
 * member's debt still has to be payable.
 */
export function suggestSettlements(
  balances: BalancesInput,
): SuggestedSettlement[] {
  const outstanding = toEntries(balances).filter((e) => e.netMinor !== 0);

  const sum = outstanding.reduce((acc, e) => acc + e.netMinor, 0);
  if (sum !== 0) {
    throw new Error("Balances do not add up to zero, so no plan can settle them.");
  }

  const suggestions: SuggestedSettlement[] = [];

  for (;;) {
    let debtor: (typeof outstanding)[number] | undefined;
    let creditor: (typeof outstanding)[number] | undefined;
    for (const entry of outstanding) {
      if (
        entry.netMinor < 0 &&
        (!debtor ||
          entry.netMinor < debtor.netMinor ||
          (entry.netMinor === debtor.netMinor && entry.index < debtor.index))
      ) {
        debtor = entry;
      }
      if (
        entry.netMinor > 0 &&
        (!creditor ||
          entry.netMinor > creditor.netMinor ||
          (entry.netMinor === creditor.netMinor && entry.index < creditor.index))
      ) {
        creditor = entry;
      }
    }
    if (!debtor || !creditor) break;

    const amountMinor = Math.min(-debtor.netMinor, creditor.netMinor);
    suggestions.push({ from: debtor.memberId, to: creditor.memberId, amountMinor });
    debtor.netMinor += amountMinor;
    creditor.netMinor -= amountMinor;
  }

  return suggestions;
}

export interface PairDebt {
  /** The member who owes. */
  from: string;
  /** The member who is owed. */
  to: string;
  amountMinor: number;
}

/**
 * Raw who-owes-whom, before simplification. For each expense, every
 * participant other than the payer owes the payer their share; recorded
 * settlements reduce the matching pair (overpaying flips the direction).
 * Reported net per unordered pair, in first-appearance order. This is the
 * trust view next to the simplified plan, not the plan itself.
 */
export function pairwiseDebts(
  expenses: readonly BalanceExpense[],
  settlements: readonly BalanceSettlement[],
): PairDebt[] {
  // Key is the unordered pair sorted lexicographically; the signed value is
  // positive when the first of the pair owes the second.
  const pairs = new Map<string, { a: string; b: string; signed: number }>();

  const adjust = (ower: string, owed: string, amountMinor: number) => {
    if (ower === owed || amountMinor === 0) return;
    const [a, b] = ower < owed ? [ower, owed] : [owed, ower];
    const key = `${a}\u0000${b}`;
    let pair = pairs.get(key);
    if (!pair) {
      pair = { a: a as string, b: b as string, signed: 0 };
      pairs.set(key, pair);
    }
    pair.signed += ower === a ? amountMinor : -amountMinor;
  };

  for (const expense of expenses) {
    if (expense.deleted) continue;
    for (const split of expense.splits) {
      assertMinor(split.shareMinor, "Expense share");
      adjust(split.memberId, expense.paidBy, split.shareMinor);
    }
  }

  for (const settlement of settlements) {
    if (!countsInBalances(settlement)) continue;
    assertMinor(settlement.amountMinor, "Settlement amount");
    // Paying reduces what `from` owes `to`.
    adjust(settlement.from, settlement.to, -settlement.amountMinor);
  }

  const debts: PairDebt[] = [];
  for (const pair of pairs.values()) {
    if (pair.signed > 0) {
      debts.push({ from: pair.a, to: pair.b, amountMinor: pair.signed });
    } else if (pair.signed < 0) {
      debts.push({ from: pair.b, to: pair.a, amountMinor: -pair.signed });
    }
  }
  return debts;
}
