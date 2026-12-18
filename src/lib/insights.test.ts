import { describe, expect, it } from "vitest";
import { spendByCategory, spendByMember, spendOverTime } from "./insights";
import type { Expense, Group, Member } from "./types";

function member(id: string, name: string): Member {
  return { id, name, joinedAt: "2026-01-01T00:00:00Z" };
}

const group: Group = {
  id: "g1",
  name: "Goa trip",
  emoji: "🏖️",
  color: "#FFB400",
  type: "trip",
  currency: "INR",
  members: [member("you", "Aatif"), member("priya", "Priya"), member("rahul", "Rahul")],
  createdAt: "2026-01-01T00:00:00Z",
};

let seq = 0;
function expense(overrides: Partial<Expense> = {}): Expense {
  seq += 1;
  return {
    id: `e${seq}`,
    groupId: "g1",
    description: `Expense ${seq}`,
    category: "Food",
    amountMinor: 10_000,
    originalAmountMinor: 10_000,
    originalCurrency: "INR",
    fxRate: "1",
    fxRateSource: "manual",
    paidByMemberId: "you",
    splits: [{ memberId: "you", shareMinor: 10_000 }],
    splitMethod: "exact",
    date: "2026-12-01",
    createdByMemberId: "you",
    createdAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

describe("spendByCategory", () => {
  it("sums per category, largest first, with shares summing to 10000 bps", () => {
    const rows = spendByCategory([
      expense({ category: "Food", amountMinor: 30_000 }),
      expense({ category: "Travel", amountMinor: 50_000 }),
      expense({ category: "Food", amountMinor: 10_000 }),
    ]);
    // Total ₹900: Travel 500/900 = 5555.5.. bps rounds up via largest
    // remainder, Food 400/900 = 4444.4.. bps; shares sum to 10000.
    expect(rows).toEqual([
      { category: "Travel", amountMinor: 50_000, shareBps: 5_556 },
      { category: "Food", amountMinor: 40_000, shareBps: 4_444 },
    ]);
  });

  it("uses largest-remainder rounding so thirds sum to exactly 10000", () => {
    const rows = spendByCategory([
      expense({ category: "Food", amountMinor: 10_000 }),
      expense({ category: "Travel", amountMinor: 10_000 }),
      expense({ category: "Stay", amountMinor: 10_000 }),
    ]);
    const shares = rows.map((r) => r.shareBps).sort((a, b) => b - a);
    expect(shares).toEqual([3_334, 3_333, 3_333]);
    expect(rows.reduce((sum, r) => sum + r.shareBps, 0)).toBe(10_000);
  });

  it("breaks amount ties alphabetically by category", () => {
    const rows = spendByCategory([
      expense({ category: "Travel", amountMinor: 10_000 }),
      expense({ category: "Food", amountMinor: 10_000 }),
    ]);
    expect(rows.map((r) => r.category)).toEqual(["Food", "Travel"]);
  });

  it("excludes deleted expenses and groups blank categories under Other", () => {
    const rows = spendByCategory([
      expense({ category: "  ", amountMinor: 5_000 }),
      expense({ category: "Food", amountMinor: 99_900, deletedAt: "2026-12-02T00:00:00Z" }),
    ]);
    expect(rows).toEqual([{ category: "Other", amountMinor: 5_000, shareBps: 10_000 }]);
  });

  it("returns [] with no expenses and zero shares when total spend is zero", () => {
    expect(spendByCategory([])).toEqual([]);
    expect(spendByCategory([expense({ amountMinor: 0 })])).toEqual([
      { category: "Food", amountMinor: 0, shareBps: 0 },
    ]);
  });
});

describe("spendByMember", () => {
  it("reports paid and own-share per member, paid descending", () => {
    const rows = spendByMember(group, [
      expense({
        paidByMemberId: "priya",
        amountMinor: 30_000,
        splits: [
          { memberId: "you", shareMinor: 10_000 },
          { memberId: "priya", shareMinor: 10_000 },
          { memberId: "rahul", shareMinor: 10_000 },
        ],
      }),
      expense({
        paidByMemberId: "you",
        amountMinor: 6_000,
        splits: [
          { memberId: "you", shareMinor: 3_000 },
          { memberId: "priya", shareMinor: 3_000 },
        ],
      }),
    ]);
    expect(rows).toEqual([
      { memberId: "priya", name: "Priya", paidMinor: 30_000, shareMinor: 13_000 },
      { memberId: "you", name: "Aatif", paidMinor: 6_000, shareMinor: 13_000 },
      { memberId: "rahul", name: "Rahul", paidMinor: 0, shareMinor: 10_000 },
    ]);
  });

  it("includes every member even with no activity", () => {
    const rows = spendByMember(group, []);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.paidMinor === 0 && r.shareMinor === 0)).toBe(true);
  });

  it("ignores deleted, other-group, and non-member rows", () => {
    const rows = spendByMember(group, [
      expense({ amountMinor: 99_900, deletedAt: "2026-12-02T00:00:00Z" }),
      expense({ groupId: "other", amountMinor: 88_800 }),
      expense({
        paidByMemberId: "stranger",
        amountMinor: 77_700,
        splits: [{ memberId: "stranger", shareMinor: 77_700 }],
      }),
    ]);
    expect(rows.every((r) => r.paidMinor === 0 && r.shareMinor === 0)).toBe(true);
  });
});

describe("spendOverTime", () => {
  const expenses = [
    expense({ date: "2026-12-01", amountMinor: 10_000 }), // Tuesday
    expense({ date: "2026-12-01", amountMinor: 5_000 }),
    expense({ date: "2026-12-06", amountMinor: 7_000 }), // Sunday, same Mon-week
    expense({ date: "2026-12-07", amountMinor: 3_000 }), // Monday, next week
    expense({ date: "2027-01-15", amountMinor: 20_000 }),
  ];

  it("buckets by day, ascending, summing same-day spend", () => {
    expect(spendOverTime(expenses, "day")).toEqual([
      { label: "2026-12-01", startDate: "2026-12-01", amountMinor: 15_000 },
      { label: "2026-12-06", startDate: "2026-12-06", amountMinor: 7_000 },
      { label: "2026-12-07", startDate: "2026-12-07", amountMinor: 3_000 },
      { label: "2027-01-15", startDate: "2027-01-15", amountMinor: 20_000 },
    ]);
  });

  it("buckets by Monday-start week (Sunday belongs to the week that began Monday)", () => {
    // 2026-11-30 is the Monday of the week containing Dec 1 and Dec 6.
    expect(spendOverTime(expenses, "week")).toEqual([
      { label: "Week of 2026-11-30", startDate: "2026-11-30", amountMinor: 22_000 },
      { label: "Week of 2026-12-07", startDate: "2026-12-07", amountMinor: 3_000 },
      { label: "Week of 2027-01-11", startDate: "2027-01-11", amountMinor: 20_000 },
    ]);
  });

  it("buckets by calendar month across a year boundary", () => {
    expect(spendOverTime(expenses, "month")).toEqual([
      { label: "2026-12", startDate: "2026-12-01", amountMinor: 25_000 },
      { label: "2027-01", startDate: "2027-01-01", amountMinor: 20_000 },
    ]);
  });

  it("excludes deleted expenses and malformed dates, and does not zero-fill gaps", () => {
    const rows = spendOverTime(
      [
        expense({ date: "2026-12-01", amountMinor: 10_000 }),
        expense({ date: "2026-12-20", amountMinor: 99_900, deletedAt: "2026-12-21T00:00:00Z" }),
        expense({ date: "not-a-date", amountMinor: 88_800 }),
        expense({ date: "2026-02-31", amountMinor: 77_700 }),
        expense({ date: "2027-03-01", amountMinor: 5_000 }),
      ],
      "month",
    );
    // Jan/Feb 2027 have no spend and are absent, not zero-filled.
    expect(rows.map((r) => r.label)).toEqual(["2026-12", "2027-03"]);
  });

  it("returns [] with no expenses", () => {
    expect(spendOverTime([], "day")).toEqual([]);
    expect(spendOverTime([], "week")).toEqual([]);
    expect(spendOverTime([], "month")).toEqual([]);
  });
});
