import { describe, expect, it } from "vitest";
import { aggregatePeople, settleNudges } from "./people";
import type { Expense, Group } from "./types";

const group = (id: string, currency: string, members: [string, string][]): Group => ({
  id,
  name: id,
  emoji: "🏠",
  color: "#5FD3B0",
  type: "flat",
  currency,
  createdAt: "2026-01-01T00:00:00Z",
  members: members.map(([mid, name]) => ({
    id: mid,
    name,
    isYou: mid === "you",
    placeholder: mid !== "you",
    joinedAt: "2026-01-01T00:00:00Z",
  })),
});

const expense = (groupId: string, paidBy: string, splits: [string, number][]): Expense => ({
  id: `e-${groupId}-${paidBy}`,
  groupId,
  description: "x",
  category: "Other",
  amountMinor: splits.reduce((s, [, v]) => s + v, 0),
  originalAmountMinor: splits.reduce((s, [, v]) => s + v, 0),
  originalCurrency: "INR",
  fxRate: "1",
  fxRateSource: "auto",
  paidByMemberId: paidBy,
  splits: splits.map(([memberId, shareMinor]) => ({ memberId, shareMinor })),
  splitMethod: "equal",
  date: "2026-01-02",
  createdByMemberId: paidBy,
  createdAt: "2026-01-02T00:00:00Z",
});

describe("aggregatePeople", () => {
  it("sums a person across groups per currency, net vs you", () => {
    const flat = group("flat", "INR", [["you", "You"], ["p1", "Priya"]]);
    const trip = group("trip", "INR", [["you", "You"], ["p2", "Priya"], ["k1", "Kabir"]]);
    const dubai = group("dubai", "AED", [["you", "You"], ["p3", "Priya"]]);
    const expenses = [
      expense("flat", "you", [["you", 50000], ["p1", 50000]]), // Priya owes you 500
      expense("trip", "p2", [["you", 30000], ["p2", 30000], ["k1", 30000]]), // you owe Priya 300
      expense("dubai", "you", [["you", 10000], ["p3", 10000]]), // Priya owes you AED 100
    ];
    const people = aggregatePeople([flat, trip, dubai], expenses, [], () => new Map());
    const priya = people.find((p) => p.key === "priya")!;
    expect(priya.groups).toHaveLength(3);
    expect(priya.netByCurrency.get("INR")).toBe(20000);
    expect(priya.netByCurrency.get("AED")).toBe(10000);
    const kabir = people.find((p) => p.key === "kabir")!;
    expect(kabir.netByCurrency.get("INR") ?? 0).toBe(0);

    const nudges = settleNudges(people);
    expect(nudges[0]?.person.key).toBe("priya");
    expect(nudges[0]?.currency).toBe("INR");
    expect(nudges[0]?.amountMinor).toBe(20000);
  });

  it("skips archived groups and yourself", () => {
    const g = { ...group("g", "INR", [["you", "You"], ["p1", "Priya"]]), archivedAt: "2026-02-01" };
    expect(aggregatePeople([g], [], [], () => new Map())).toEqual([]);
  });
});
