import { describe, expect, it } from "vitest";
import { searchExpenses } from "./search";
import type { Expense, Group, Member } from "./types";

function member(id: string, name: string): Member {
  return { id, name, joinedAt: "2026-01-01T00:00:00Z" };
}

const goa: Group = {
  id: "goa",
  name: "Goa trip",
  emoji: "🏖️",
  color: "#FFB400",
  type: "trip",
  currency: "INR",
  members: [member("you", "Aatif"), member("priya", "Priya"), member("rahul", "Rahul")],
  createdAt: "2026-01-01T00:00:00Z",
};

const flat: Group = {
  id: "flat",
  name: "Flatmates",
  emoji: "🏠",
  color: "#5FD3B0",
  type: "flat",
  currency: "INR",
  members: [member("you2", "Aatif"), member("sneha", "Sneha")],
  createdAt: "2026-01-01T00:00:00Z",
};

let seq = 0;
function expense(overrides: Partial<Expense> = {}): Expense {
  seq += 1;
  return {
    id: `e${seq}`,
    groupId: "goa",
    description: "Dinner",
    category: "Food",
    amountMinor: 45_000,
    originalAmountMinor: 45_000,
    originalCurrency: "INR",
    fxRate: "1",
    fxRateSource: "manual",
    paidByMemberId: "priya",
    splits: [
      { memberId: "you", shareMinor: 15_000 },
      { memberId: "priya", shareMinor: 15_000 },
      { memberId: "rahul", shareMinor: 15_000 },
    ],
    splitMethod: "equal",
    date: "2026-12-01",
    createdByMemberId: "priya",
    createdAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

const groups = [goa, flat];

describe("searchExpenses: basics", () => {
  it("returns [] for empty or whitespace queries", () => {
    expect(searchExpenses(groups, [expense()], "")).toEqual([]);
    expect(searchExpenses(groups, [expense()], "   ")).toEqual([]);
  });

  it("matches description case-insensitively and reports group and payer", () => {
    const dinner = expense();
    const hits = searchExpenses(groups, [dinner, expense({ description: "Cab" })], "DINNER");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.expense.id).toBe(dinner.id);
    expect(hits[0]?.group.id).toBe("goa");
    expect(hits[0]?.payerName).toBe("Priya");
  });

  it("is accent-insensitive", () => {
    const cafe = expense({ description: "Café breakfast" });
    expect(searchExpenses(groups, [cafe], "cafe")).toHaveLength(1);
  });

  it("excludes deleted expenses and expenses from unknown groups", () => {
    const hits = searchExpenses(
      groups,
      [
        expense({ deletedAt: "2026-12-02T00:00:00Z" }),
        expense({ groupId: "nowhere" }),
      ],
      "dinner",
    );
    expect(hits).toEqual([]);
  });

  it("searches across groups", () => {
    const hits = searchExpenses(
      groups,
      [
        expense(),
        expense({
          groupId: "flat",
          paidByMemberId: "sneha",
          splits: [{ memberId: "sneha", shareMinor: 45_000 }],
        }),
      ],
      "dinner",
    );
    expect(hits.map((h) => h.group.id).sort()).toEqual(["flat", "goa"]);
  });

  it("respects the limit, and a non-positive limit returns nothing", () => {
    const many = [expense(), expense(), expense()];
    expect(searchExpenses(groups, many, "dinner", 2)).toHaveLength(2);
    expect(searchExpenses(groups, many, "dinner", 0)).toEqual([]);
  });
});

describe("searchExpenses: fields", () => {
  it("matches note, category, group name, payer and participants", () => {
    const target = expense({ note: "beach shack, ask for Mario" });
    const others = [expense({ description: "Cab", category: "Travel" })];
    const all = [target, ...others];

    expect(searchExpenses(groups, all, "mario")[0]?.expense.id).toBe(target.id);
    expect(searchExpenses(groups, all, "food")[0]?.expense.id).toBe(target.id);
    expect(searchExpenses(groups, all, "goa").length).toBeGreaterThan(0);
    expect(searchExpenses(groups, all, "priya")[0]?.expense.id).toBe(target.id);
    // Rahul is a participant, not the payer.
    expect(searchExpenses(groups, all, "rahul")[0]?.expense.id).toBe(target.id);
    // Someone in another group does not match.
    expect(searchExpenses(groups, all, "sneha")).toEqual([]);
  });

  it("requires every token to match (AND semantics)", () => {
    const dinnerWithPriya = expense();
    const dinnerWithoutPriya = expense({
      paidByMemberId: "rahul",
      splits: [{ memberId: "rahul", shareMinor: 45_000 }],
    });
    const cabWithPriya = expense({ description: "Cab to airport" });
    const hits = searchExpenses(
      groups,
      [dinnerWithPriya, dinnerWithoutPriya, cabWithPriya],
      "priya dinner",
    );
    expect(hits.map((h) => h.expense.id)).toEqual([dinnerWithPriya.id]);
  });

  it("lets tokens match different fields of the same expense", () => {
    const target = expense({ description: "Seafood platter", category: "Food" });
    const hits = searchExpenses(groups, [target], "goa seafood priya");
    expect(hits).toHaveLength(1);
  });
});

describe("searchExpenses: amounts", () => {
  const bill = expense({ description: "Groceries", amountMinor: 45_050, originalAmountMinor: 45_050 });

  it("matches the major amount, with or without symbol and grouping", () => {
    expect(searchExpenses(groups, [bill], "450.50")).toHaveLength(1);
    expect(searchExpenses(groups, [bill], "₹450.50")).toHaveLength(1);
    const big = expense({ amountMinor: 120_000, originalAmountMinor: 120_000 });
    expect(searchExpenses(groups, [big], "1,200")).toHaveLength(1);
    expect(searchExpenses(groups, [big], "1200")).toHaveLength(1);
  });

  it("matches the minor-unit integer", () => {
    expect(searchExpenses(groups, [bill], "45050")).toHaveLength(1);
  });

  it("does not match by amount prefix or rounded value", () => {
    expect(searchExpenses(groups, [bill], "450")).toEqual([]); // ₹450 != ₹450.50
    expect(searchExpenses(groups, [bill], "45")).toEqual([]);
    expect(searchExpenses(groups, [bill], "450.5")).toHaveLength(1); // same value
    expect(searchExpenses(groups, [bill], "450.505")).toEqual([]); // excess precision
  });

  it("matches the original entered amount in its own currency", () => {
    // Entered as $10, converted to ₹830 in the INR group.
    const foreign = expense({
      description: "Museum tickets",
      amountMinor: 83_000,
      originalAmountMinor: 1_000,
      originalCurrency: "USD",
    });
    expect(searchExpenses(groups, [foreign], "10")).toHaveLength(1);
    expect(searchExpenses(groups, [foreign], "830")).toHaveLength(1);
  });

  it("combines amount tokens with text tokens", () => {
    const hits = searchExpenses(groups, [bill, expense()], "groceries 450.50");
    expect(hits.map((h) => h.expense.id)).toEqual([bill.id]);
  });
});

describe("searchExpenses: ranking", () => {
  it("ranks description prefix above contains above member above group above category above amount", () => {
    const prefix = expense({ description: "Pizza night" });
    const wordPrefix = expense({ description: "Late pizza" });
    const contains = expense({ description: "Cheesepizza slice" });
    const member = expense({
      description: "Groceries",
      paidByMemberId: "rahul",
      splits: [{ memberId: "rahul", shareMinor: 45_000 }],
    });
    // "pizza" as a member name is contrived; use a member-token query instead
    // for the member tier and check scores directly below.
    const hits = searchExpenses(groups, [contains, wordPrefix, prefix], "pizza");
    expect(hits.map((h) => h.expense.id)).toEqual([
      prefix.id,
      wordPrefix.id,
      contains.id,
    ]);
    expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
    expect(hits[1]!.score).toBeGreaterThan(hits[2]!.score);

    const memberHit = searchExpenses(groups, [member], "rahul")[0];
    const groupHit = searchExpenses(
      groups,
      [expense({ description: "Groceries", paidByMemberId: "you", splits: [] })],
      "goa",
    )[0];
    const categoryHit = searchExpenses(
      groups,
      [expense({ description: "Groceries", paidByMemberId: "you", splits: [] })],
      "food",
    )[0];
    const amountHit = searchExpenses(groups, [bill450()], "450")[0];
    expect(memberHit!.score).toBeGreaterThan(groupHit!.score);
    expect(groupHit!.score).toBeGreaterThan(categoryHit!.score);
    expect(categoryHit!.score).toBeGreaterThan(amountHit!.score);

    function bill450() {
      return expense({ description: "Groceries", amountMinor: 45_000, originalAmountMinor: 45_000 });
    }
  });

  it("sums token scores, so matching more fields ranks higher", () => {
    const both = expense({ description: "Dinner at beach" });
    const oneOnly = expense({
      description: "Dinner",
      note: "beach",
      paidByMemberId: "rahul",
    });
    const hits = searchExpenses(groups, [oneOnly, both], "dinner beach");
    expect(hits[0]?.expense.id).toBe(both.id);
  });

  it("breaks score ties by most recent date first", () => {
    const older = expense({ date: "2026-11-01" });
    const newer = expense({ date: "2026-12-05" });
    const hits = searchExpenses(groups, [older, newer], "dinner");
    expect(hits.map((h) => h.expense.id)).toEqual([newer.id, older.id]);
  });

  it("reports Unknown payer when the payer is not a group member", () => {
    const orphan = expense({ paidByMemberId: "ghost-id", splits: [] });
    const hits = searchExpenses(groups, [orphan], "dinner");
    expect(hits[0]?.payerName).toBe("Unknown");
  });
});
