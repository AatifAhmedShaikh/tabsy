import type { Expense, Group } from "./types";

/**
 * Group insights: plain data shapes for hand-rolled SVG charts.
 *
 * Everything here counts non-deleted expenses only, in group-currency
 * minor units (`amountMinor`), as integers. No floats: category shares
 * are basis points computed with exact integer arithmetic.
 *
 * `spendByCategory` and `spendByMember` sort descending (largest first,
 * which is the order a bar chart wants); `spendOverTime` sorts ascending
 * by time. All orderings are deterministic on ties.
 */

export interface CategorySpend {
  category: string;
  amountMinor: number;
  /** Share of total spend in basis points (10000 = 100%). */
  shareBps: number;
}

export interface MemberSpend {
  memberId: string;
  name: string;
  /** Total this member fronted (paid) for the group. */
  paidMinor: number;
  /** Total of this member's own shares across expenses. */
  shareMinor: number;
}

export interface TimeBucket {
  /** Axis label: "2026-12-18" (day), "Week of 2026-12-14" (week), "2026-12" (month). */
  label: string;
  /** First day of the bucket, yyyy-mm-dd (Monday for weeks, the 1st for months). */
  startDate: string;
  amountMinor: number;
}

function liveExpenses(expenses: Expense[]): Expense[] {
  return expenses.filter((expense) => !expense.deletedAt);
}

/**
 * Spend per category, largest first (ties alphabetical). Blank
 * categories are grouped under "Other".
 *
 * `shareBps` uses the largest-remainder method so the shares sum to
 * exactly 10000 whenever total spend is positive, instead of drifting
 * to 9999/10001 from independent rounding. When total spend is zero or
 * negative (no real spend recorded) every share is 0.
 */
export function spendByCategory(expenses: Expense[]): CategorySpend[] {
  const totals = new Map<string, number>();
  for (const expense of liveExpenses(expenses)) {
    const category = expense.category.trim() || "Other";
    totals.set(category, (totals.get(category) ?? 0) + expense.amountMinor);
  }

  const rows = [...totals.entries()]
    .map(([category, amountMinor]) => ({ category, amountMinor, shareBps: 0 }))
    .sort(
      (a, b) =>
        b.amountMinor - a.amountMinor || a.category.localeCompare(b.category),
    );

  const total = rows.reduce((sum, row) => sum + row.amountMinor, 0);
  if (total > 0) {
    const totalBig = BigInt(total);
    // Exact floor shares and remainders: amount*10000 = share*total + rem.
    const parts = rows.map((row) => {
      const numerator = BigInt(row.amountMinor) * 10_000n;
      const share = numerator / totalBig;
      return { row, share, remainder: numerator - share * totalBig };
    });
    let assigned = 0n;
    for (const part of parts) {
      part.row.shareBps = Number(part.share);
      assigned += part.share;
    }
    // Hand out the leftover basis points to the largest remainders;
    // ties keep the display order (amount desc, category asc).
    let leftover = Number(10_000n - assigned);
    const byRemainder = [...parts].sort((a, b) =>
      a.remainder === b.remainder ? 0 : a.remainder > b.remainder ? -1 : 1,
    );
    for (const part of byRemainder) {
      if (leftover <= 0) break;
      part.row.shareBps += 1;
      leftover -= 1;
    }
  }

  return rows;
}

/**
 * Paid vs own-share per member. Every group member is included, even
 * with zeros, so a chart can show who never fronts anything. Rows sort
 * by paid descending, then share descending, then name. Expenses from
 * other groups, and splits/payers naming non-members, are ignored.
 */
export function spendByMember(group: Group, expenses: Expense[]): MemberSpend[] {
  const rows = new Map<string, MemberSpend>(
    group.members.map((member) => [
      member.id,
      { memberId: member.id, name: member.name, paidMinor: 0, shareMinor: 0 },
    ]),
  );

  for (const expense of liveExpenses(expenses)) {
    if (expense.groupId !== group.id) continue;
    const payer = rows.get(expense.paidByMemberId);
    if (payer) payer.paidMinor += expense.amountMinor;
    for (const split of expense.splits) {
      const row = rows.get(split.memberId);
      if (row) row.shareMinor += split.shareMinor;
    }
  }

  return [...rows.values()].sort(
    (a, b) =>
      b.paidMinor - a.paidMinor ||
      b.shareMinor - a.shareMinor ||
      a.name.localeCompare(b.name),
  );
}

const DAY_MS = 86_400_000;

/** Parse a strict yyyy-mm-dd date to UTC epoch ms, or null when malformed. */
function parseDate(date: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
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

function toIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Spend over time in day, Monday-start week, or calendar-month buckets,
 * ascending by bucket start. Only buckets that contain spend are
 * returned (no zero-filled gaps, so a group idle for a year does not
 * produce hundreds of empty points; the chart layer can zero-fill a
 * bounded range if it wants a continuous axis). Expenses with a
 * malformed date are skipped.
 */
export function spendOverTime(
  expenses: Expense[],
  bucket: "day" | "week" | "month",
): TimeBucket[] {
  const totals = new Map<string, number>();

  for (const expense of liveExpenses(expenses)) {
    const ms = parseDate(expense.date);
    if (ms === null) continue;
    let start: string;
    if (bucket === "day") {
      start = expense.date;
    } else if (bucket === "month") {
      start = `${expense.date.slice(0, 7)}-01`;
    } else {
      // Monday-start week: getUTCDay() is 0=Sunday..6=Saturday, so the
      // distance back to Monday is (day + 6) % 7.
      const dayOfWeek = new Date(ms).getUTCDay();
      start = toIsoDate(ms - ((dayOfWeek + 6) % 7) * DAY_MS);
    }
    totals.set(start, (totals.get(start) ?? 0) + expense.amountMinor);
  }

  return [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([startDate, amountMinor]) => ({
      label:
        bucket === "week"
          ? `Week of ${startDate}`
          : bucket === "month"
            ? startDate.slice(0, 7)
            : startDate,
      startDate,
      amountMinor,
    }));
}
