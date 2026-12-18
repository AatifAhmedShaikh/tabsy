/**
 * Splitting a total between members.
 *
 * Invariants every function here keeps:
 * - Shares are integer minor units, never negative, and always sum to the
 *   total exactly. The odd paise has to land somewhere; it lands
 *   deterministically.
 * - Input order is the stable order (callers pass members in join order).
 *   Remainders and ties break by that order, so the preview on the phone
 *   and the row the server writes always agree.
 * - Multiplication is BigInt: total × weight overflows the safe-integer
 *   range long before the amounts get silly.
 *
 * The database RPC re-checks these invariants (sum, non-negative, weights)
 * but does not re-implement the algorithm; this module is the algorithm.
 */

export interface SplitShare {
  memberId: string;
  shareMinor: number;
}

function assertTotal(totalMinor: number): void {
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) {
    throw new Error("Total must be a non-negative whole number of minor units.");
  }
}

function assertMembers(memberIds: readonly string[]): void {
  if (memberIds.length === 0) {
    throw new Error("Choose at least one person to split with.");
  }
  if (new Set(memberIds).size !== memberIds.length) {
    throw new Error("Each person can only be in the split once.");
  }
}

/**
 * Equal split: base = floor(total / n), and the first (total mod n)
 * participants in stable order get one extra minor unit.
 * ₹100.00 between three → 3334, 3333, 3333.
 */
export function splitEqual(
  totalMinor: number,
  memberIds: readonly string[],
): SplitShare[] {
  assertTotal(totalMinor);
  assertMembers(memberIds);

  const n = BigInt(memberIds.length);
  const total = BigInt(totalMinor);
  const base = total / n;
  const remainder = total % n;

  return memberIds.map((memberId, i) => ({
    memberId,
    shareMinor: Number(base + (BigInt(i) < remainder ? 1n : 0n)),
  }));
}

/**
 * Largest-remainder allocation of `totalMinor` across integer weights.
 * Each share starts at floor(total × weight / sumWeights); the leftover
 * minor units go one each to the largest fractional remainders, ties
 * broken by stable (input) order.
 */
function allocateByWeights(
  totalMinor: number,
  entries: readonly { memberId: string; weight: number }[],
): SplitShare[] {
  const total = BigInt(totalMinor);
  const sumWeights = entries.reduce((acc, e) => acc + BigInt(e.weight), 0n);

  const parts = entries.map((entry, index) => {
    const numerator = total * BigInt(entry.weight);
    return {
      memberId: entry.memberId,
      index,
      floor: numerator / sumWeights,
      remainder: numerator % sumWeights,
    };
  });

  const allocated = parts.reduce((acc, p) => acc + p.floor, 0n);
  let leftover = total - allocated;

  const byRemainder = [...parts].sort((a, b) => {
    if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
    return a.index - b.index;
  });

  const bonus = new Set<number>();
  for (const part of byRemainder) {
    if (leftover === 0n) break;
    bonus.add(part.index);
    leftover -= 1n;
  }

  return parts.map((part) => ({
    memberId: part.memberId,
    shareMinor: Number(part.floor + (bonus.has(part.index) ? 1n : 0n)),
  }));
}

export interface PercentageEntry {
  memberId: string;
  /** Basis points: 10000 = 100%, 3333 = 33.33%. */
  bps: number;
}

/**
 * Percentage split. Basis points must total exactly 10000 — the UI shows
 * the live total and keeps Save disabled until it does, and this throws
 * if a buggy caller gets here anyway.
 */
export function splitPercentage(
  totalMinor: number,
  entries: readonly PercentageEntry[],
): SplitShare[] {
  assertTotal(totalMinor);
  assertMembers(entries.map((e) => e.memberId));

  let sum = 0;
  for (const entry of entries) {
    if (!Number.isSafeInteger(entry.bps) || entry.bps < 0 || entry.bps > 10_000) {
      throw new Error("Percentages must be between 0% and 100%.");
    }
    sum += entry.bps;
  }
  if (sum !== 10_000) {
    throw new Error("Percentages must add up to 100%.");
  }

  return allocateByWeights(
    totalMinor,
    entries.map((e) => ({ memberId: e.memberId, weight: e.bps })),
  );
}

export interface SharesEntry {
  memberId: string;
  /** Positive integer weight, at most 1000 (e.g. 2 for a couple). */
  weight: number;
}

export const MAX_SHARE_WEIGHT = 1000;

/** Shares split: "Aman counts double" → weights 2, 1, 1. */
export function splitShares(
  totalMinor: number,
  entries: readonly SharesEntry[],
): SplitShare[] {
  assertTotal(totalMinor);
  assertMembers(entries.map((e) => e.memberId));

  for (const entry of entries) {
    if (
      !Number.isSafeInteger(entry.weight) ||
      entry.weight < 1 ||
      entry.weight > MAX_SHARE_WEIGHT
    ) {
      throw new Error(`Shares must be whole numbers from 1 to ${MAX_SHARE_WEIGHT}.`);
    }
  }

  return allocateByWeights(totalMinor, entries);
}

export interface ExactEntry {
  memberId: string;
  shareMinor: number;
}

/**
 * Exact split: the user typed each share, so there is nothing to compute —
 * only to check. Returns the shares in input order, or throws with a
 * message that says how far off the entries are.
 */
export function splitExact(
  totalMinor: number,
  entries: readonly ExactEntry[],
): SplitShare[] {
  assertTotal(totalMinor);
  assertMembers(entries.map((e) => e.memberId));

  let sum = 0n;
  for (const entry of entries) {
    if (!Number.isSafeInteger(entry.shareMinor) || entry.shareMinor < 0) {
      throw new Error("Each share must be zero or more.");
    }
    sum += BigInt(entry.shareMinor);
  }
  if (sum !== BigInt(totalMinor)) {
    throw new Error(
      sum < BigInt(totalMinor)
        ? "The shares add up to less than the total."
        : "The shares add up to more than the total.",
    );
  }

  return entries.map((e) => ({ memberId: e.memberId, shareMinor: e.shareMinor }));
}

/** Non-throwing exact-split check, for live "remaining" UI state. */
export function validateExactSplit(
  totalMinor: number,
  entries: readonly ExactEntry[],
): { ok: true } | { ok: false; remainingMinor: number } {
  const sum = entries.reduce((acc, e) => acc + e.shareMinor, 0);
  const remainingMinor = totalMinor - sum;
  return remainingMinor === 0 ? { ok: true } : { ok: false, remainingMinor };
}
