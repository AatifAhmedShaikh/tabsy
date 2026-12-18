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
  /**
   * Positive integer weight. Decimal shares are scaled by
   * SHARE_WEIGHT_SCALE before they get here (1.5 shares → weight 1500),
   * so this is always an integer; see parseShareWeight.
   */
  weight: number;
}

/**
 * Decimal shares are scaled by this factor into integer weights before
 * any split maths: 1.5 shares → 1500, 0.25 → 250. Three decimal places
 * of shares is far beyond what anyone means, and integer weights keep
 * the allocation exact (BigInt largest-remainder, no floats).
 */
export const SHARE_WEIGHT_SCALE = 1000;

/** Largest share count a person can be given, before scaling. */
export const MAX_SHARES = 1000;

/**
 * Largest scaled weight splitShares accepts: MAX_SHARES × scale.
 * Note the server (migration 0002 validate_splits) still caps each
 * stored weight at 1000, so the UI divides scaled weights by their GCD
 * before sending (reduceShareWeights) — 1.5:1 is sent as 3:2. Only an
 * irreducible weight above 1000 (e.g. 1.001 shares against 1) needs
 * the server cap raised; the allocation maths here already copes.
 */
export const MAX_SHARE_WEIGHT = MAX_SHARES * SHARE_WEIGHT_SCALE;

/** Shares split: "Aman counts double" → weights 2, 1, 1 (or 2000, 1000, 1000 scaled). */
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
      throw new Error(
        `Shares must be above 0 and at most ${MAX_SHARES}, with up to 3 decimal places (like 1.5).`,
      );
    }
  }

  return allocateByWeights(totalMinor, entries);
}

/**
 * Parse a typed share count ("1", "1.5", "0.25") into an integer weight
 * scaled by SHARE_WEIGHT_SCALE. Exact string parsing — no floats, no
 * rounding, no silent mangling: more than 3 decimal places, zero,
 * negatives and non-numbers all throw with a message safe to show.
 */
export function parseShareWeight(input: string): number {
  const raw = input.trim();
  if (raw === "") {
    throw new Error("Enter a number of shares, like 1 or 1.5.");
  }
  const match = /^(\d*)(?:\.(\d*))?$/.exec(raw);
  if (!match || (match[1] === "" && (match[2] ?? "") === "")) {
    throw new Error(`“${raw}” doesn't look like a number of shares. Use numbers only, like 1 or 1.5.`);
  }
  const whole = match[1] === "" ? "0" : (match[1] as string);
  const fraction = match[2] ?? "";
  if (fraction.length > 3) {
    throw new Error("Shares can have at most 3 decimal places, like 1.5 or 0.25.");
  }
  const weight =
    BigInt(whole) * BigInt(SHARE_WEIGHT_SCALE) +
    BigInt(fraction.padEnd(3, "0") || "0");
  if (weight === 0n) {
    throw new Error("Shares must be above 0. Remove the person instead if they aren't in this split.");
  }
  if (weight > BigInt(MAX_SHARE_WEIGHT)) {
    throw new Error(`Shares can be at most ${MAX_SHARES} per person.`);
  }
  return Number(weight);
}

/** Render a scaled share weight back for an input field: 1500 → "1.5", 1000 → "1". */
export function formatShareWeight(weight: number): string {
  if (!Number.isSafeInteger(weight) || weight < 0) {
    throw new Error("Share weight must be a non-negative whole number.");
  }
  const whole = Math.floor(weight / SHARE_WEIGHT_SCALE);
  const fraction = weight % SHARE_WEIGHT_SCALE;
  if (fraction === 0) return String(whole);
  return `${whole}.${String(fraction).padStart(3, "0").replace(/0+$/, "")}`;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    [x, y] = [y, x % y];
  }
  return x;
}

/**
 * Divide scaled share weights by their greatest common divisor,
 * preserving every ratio exactly: [1500, 1000] → [3, 2],
 * [1000, 1000] → [1, 1]. This keeps stored weights small (and within
 * the server's current per-weight cap of 1000) without changing the
 * allocation by a single minor unit — largest-remainder ordering is
 * invariant under uniform scaling.
 */
export function reduceShareWeights(weights: readonly number[]): number[] {
  const divisor = weights.reduce((acc, w) => gcd(acc, w), 0);
  if (divisor <= 1) return [...weights];
  return weights.map((w) => w / divisor);
}

/**
 * Parse a typed percentage ("50", "12.5", "33.33") into exact basis
 * points (5000, 1250, 3333). Two decimal places is the precision basis
 * points can represent and what the server stores (weights must sum to
 * exactly 10000), so a third decimal place is rejected with a clear
 * message instead of being silently rounded. No floats anywhere.
 */
export function parsePercentageBps(input: string): number {
  const raw = input.trim();
  if (raw === "") {
    throw new Error("Enter a percentage, like 50 or 12.5.");
  }
  const match = /^(\d*)(?:\.(\d*))?$/.exec(raw);
  if (!match || (match[1] === "" && (match[2] ?? "") === "")) {
    throw new Error(`“${raw}” doesn't look like a percentage. Use numbers only, like 50 or 12.5.`);
  }
  const whole = match[1] === "" ? "0" : (match[1] as string);
  const fraction = match[2] ?? "";
  if (fraction.length > 2) {
    throw new Error(
      "Percentages can have at most 2 decimal places, like 33.33. Adjust the last person so the total makes 100%.",
    );
  }
  const bps = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0") || "0");
  if (bps > 10_000n) {
    throw new Error("A percentage can't be more than 100%.");
  }
  return Number(bps);
}

/** Render basis points back for an input field: 3333 → "33.33", 1250 → "12.5", 10000 → "100". */
export function formatPercentageBps(bps: number): string {
  if (!Number.isSafeInteger(bps) || bps < 0) {
    throw new Error("Basis points must be a non-negative whole number.");
  }
  const whole = Math.floor(bps / 100);
  const fraction = bps % 100;
  if (fraction === 0) return String(whole);
  return `${whole}.${String(fraction).padStart(2, "0").replace(/0+$/, "")}`;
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
