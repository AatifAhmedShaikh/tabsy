import { describe, expect, it } from "vitest";
import {
  groupSuperlatives,
  type RecapExpense,
  type RecapGroup,
  type RecapSettlement,
} from "./recap";

const group: RecapGroup = {
  id: "g1",
  name: "Goa trip",
  currency: "INR",
  members: [
    { id: "you", name: "Aatif" },
    { id: "priya", name: "Priya" },
    { id: "rahul", name: "Rahul" },
    { id: "sneha", name: "Sneha" },
  ],
};

let seq = 0;
function expense(overrides: Partial<RecapExpense> = {}): RecapExpense {
  seq += 1;
  return {
    groupId: "g1",
    description: `Expense ${seq}`,
    amountMinor: 10_000,
    paidByMemberId: "you",
    splits: [
      { memberId: "you", shareMinor: 2_500 },
      { memberId: "priya", shareMinor: 2_500 },
      { memberId: "rahul", shareMinor: 2_500 },
      { memberId: "sneha", shareMinor: 2_500 },
    ],
    date: "2026-12-01",
    ...overrides,
  };
}

function settlement(overrides: Partial<RecapSettlement> = {}): RecapSettlement {
  return {
    groupId: "g1",
    fromMemberId: "priya",
    toMemberId: "you",
    amountMinor: 2_500,
    date: "2026-12-03",
    ...overrides,
  };
}

function byKey(
  result: ReturnType<typeof groupSuperlatives>,
  key: string,
) {
  return result.find((s) => s.key === key);
}

describe("groupSuperlatives: The Bank", () => {
  it("awards whoever fronted the most, with formatted total and count", () => {
    const result = groupSuperlatives(
      group,
      [
        expense({ paidByMemberId: "priya", amountMinor: 30_000 }),
        expense({ paidByMemberId: "priya", amountMinor: 20_000 }),
        expense({ paidByMemberId: "you", amountMinor: 40_000 }),
      ],
      [],
    );
    expect(byKey(result, "bank")).toMatchObject({
      title: "The Bank",
      memberId: "priya",
      memberName: "Priya",
      detail: "₹500 fronted across 2 expenses",
    });
  });

  it("breaks ties by member order and ignores deleted/other-group expenses", () => {
    const result = groupSuperlatives(
      group,
      [
        expense({ paidByMemberId: "rahul", amountMinor: 10_000 }),
        expense({ paidByMemberId: "priya", amountMinor: 10_000 }),
        expense({
          paidByMemberId: "sneha",
          amountMinor: 999_900,
          deletedAt: "2026-12-02T00:00:00Z",
        }),
        expense({ groupId: "other", paidByMemberId: "sneha", amountMinor: 999_900 }),
      ],
      [],
    );
    // Priya precedes Rahul in member order.
    expect(byKey(result, "bank")?.memberId).toBe("priya");
  });

  it("uses singular wording for one expense", () => {
    const result = groupSuperlatives(group, [expense()], []);
    expect(byKey(result, "bank")?.detail).toBe("₹100 fronted across 1 expense");
  });
});

describe("groupSuperlatives: The Ghost", () => {
  it("awards a member who never fronted a bill", () => {
    const result = groupSuperlatives(
      group,
      [
        expense({ paidByMemberId: "you" }),
        expense({ paidByMemberId: "priya" }),
        expense({ paidByMemberId: "rahul" }),
      ],
      [],
    );
    expect(byKey(result, "ghost")).toMatchObject({
      memberId: "sneha",
      detail: "Never fronted a bill",
    });
  });

  it("awards the strictly least frequent payer with a count", () => {
    const result = groupSuperlatives(
      group,
      [
        expense({ paidByMemberId: "you" }),
        expense({ paidByMemberId: "you" }),
        expense({ paidByMemberId: "priya" }),
        expense({ paidByMemberId: "priya" }),
        expense({ paidByMemberId: "rahul" }),
        expense({ paidByMemberId: "rahul" }),
        expense({ paidByMemberId: "sneha" }),
      ],
      [],
    );
    expect(byKey(result, "ghost")).toMatchObject({
      memberId: "sneha",
      detail: "Fronted only 1 expense",
    });
  });

  it("is skipped when everyone fronted equally often", () => {
    const result = groupSuperlatives(
      group,
      group.members.map((m) => expense({ paidByMemberId: m.id })),
      [],
    );
    expect(byKey(result, "ghost")).toBeUndefined();
  });

  it("is skipped for groups with fewer than three members", () => {
    const duo: RecapGroup = {
      ...group,
      members: group.members.slice(0, 2),
    };
    const result = groupSuperlatives(duo, [expense()], []);
    expect(byKey(result, "ghost")).toBeUndefined();
  });

  it("breaks a tie for fewest by member order", () => {
    const result = groupSuperlatives(
      group,
      [expense({ paidByMemberId: "you" }), expense({ paidByMemberId: "you" })],
      [],
    );
    // Priya, Rahul, Sneha all fronted 0; Priya is first in member order.
    expect(byKey(result, "ghost")?.memberId).toBe("priya");
  });
});

describe("groupSuperlatives: Fastest Settler", () => {
  const expenses = [
    expense({ date: "2026-12-01" }),
    expense({ date: "2026-12-10" }),
  ];

  it("averages days from the most recent prior expense", () => {
    const result = groupSuperlatives(group, expenses, [
      // Priya settles 2 days after the Dec 1 expense, then 1 day after Dec 10.
      settlement({ fromMemberId: "priya", date: "2026-12-03" }),
      settlement({ fromMemberId: "priya", date: "2026-12-11" }),
      // Rahul settles 5 days after Dec 10.
      settlement({ fromMemberId: "rahul", date: "2026-12-15" }),
    ]);
    expect(byKey(result, "fastest_settler")).toMatchObject({
      memberId: "priya",
      detail: "Settles in 1.5 days on average (2 settlements)",
    });
  });

  it("counts same-day settlement as 0 days", () => {
    const result = groupSuperlatives(group, expenses, [
      settlement({ fromMemberId: "sneha", date: "2026-12-10" }),
    ]);
    expect(byKey(result, "fastest_settler")?.detail).toBe(
      "Settles in 0 days on average (1 settlement)",
    );
  });

  it("ignores pending, voided, other-group and pre-expense settlements", () => {
    const result = groupSuperlatives(group, expenses, [
      settlement({ fromMemberId: "priya", date: "2026-12-02", status: "pending" }),
      settlement({ fromMemberId: "rahul", date: "2026-12-02", status: "voided" }),
      settlement({
        fromMemberId: "sneha",
        date: "2026-12-02",
        voidedAt: "2026-12-04T00:00:00Z",
      }),
      settlement({ groupId: "other", fromMemberId: "you", date: "2026-12-02" }),
      // Before any expense: no prior expense to measure from.
      settlement({ fromMemberId: "you", date: "2026-11-20" }),
    ]);
    expect(byKey(result, "fastest_settler")).toBeUndefined();
  });

  it("treats a settlement with no status field as confirmed (legacy rows)", () => {
    const result = groupSuperlatives(group, expenses, [
      settlement({ fromMemberId: "priya", date: "2026-12-02" }),
    ]);
    expect(byKey(result, "fastest_settler")?.memberId).toBe("priya");
  });

  it("breaks average ties by member order", () => {
    const result = groupSuperlatives(group, expenses, [
      settlement({ fromMemberId: "rahul", date: "2026-12-03" }),
      settlement({ fromMemberId: "priya", date: "2026-12-03" }),
    ]);
    expect(byKey(result, "fastest_settler")?.memberId).toBe("priya");
  });
});

describe("groupSuperlatives: Biggest Single Expense", () => {
  it("awards the payer of the largest expense with its description", () => {
    const result = groupSuperlatives(
      group,
      [
        expense({ description: "Chai", amountMinor: 5_000 }),
        expense({
          description: "Villa booking",
          amountMinor: 1_250_000,
          paidByMemberId: "rahul",
        }),
      ],
      [],
    );
    expect(byKey(result, "biggest_expense")).toMatchObject({
      memberId: "rahul",
      detail: '"Villa booking" · ₹12,500',
    });
  });

  it("breaks amount ties toward the earlier expense", () => {
    const result = groupSuperlatives(
      group,
      [
        expense({
          description: "Later",
          amountMinor: 10_000,
          paidByMemberId: "priya",
          date: "2026-12-05",
        }),
        expense({
          description: "Earlier",
          amountMinor: 10_000,
          paidByMemberId: "rahul",
          date: "2026-12-02",
        }),
      ],
      [],
    );
    expect(byKey(result, "biggest_expense")?.memberId).toBe("rahul");
  });

  it("skips deleted expenses and non-member payers", () => {
    const result = groupSuperlatives(
      group,
      [
        expense({
          amountMinor: 999_900,
          paidByMemberId: "priya",
          deletedAt: "2026-12-02T00:00:00Z",
        }),
        expense({ amountMinor: 888_800, paidByMemberId: "stranger" }),
        expense({ description: "Real one", amountMinor: 10_000 }),
      ],
      [],
    );
    expect(byKey(result, "biggest_expense")?.detail).toContain("Real one");
  });
});

describe("groupSuperlatives: Most Generous", () => {
  it("awards the highest paid-minus-own-share, positive only", () => {
    const result = groupSuperlatives(
      group,
      [
        // Priya fronts ₹400; own shares ₹100 here + ₹25 below = ₹125,
        // so ₹275 net fronted for others.
        expense({
          paidByMemberId: "priya",
          amountMinor: 40_000,
          splits: group.members.map((m) => ({
            memberId: m.id,
            shareMinor: 10_000,
          })),
        }),
        // You front ₹100, own share ₹25 -> ₹75 net.
        expense({ paidByMemberId: "you", amountMinor: 10_000 }),
      ],
      [],
    );
    expect(byKey(result, "most_generous")).toMatchObject({
      memberId: "priya",
      detail: "Fronted ₹275 more than their own share",
    });
  });

  it("is skipped when nobody is net positive (everyone paid their own way)", () => {
    const solo = group.members.map((m) =>
      expense({
        paidByMemberId: m.id,
        amountMinor: 10_000,
        splits: [{ memberId: m.id, shareMinor: 10_000 }],
      }),
    );
    const result = groupSuperlatives(group, solo, []);
    expect(byKey(result, "most_generous")).toBeUndefined();
  });
});

describe("groupSuperlatives: overall", () => {
  it("returns nothing for a group with no expenses or settlements", () => {
    expect(groupSuperlatives(group, [], [])).toEqual([]);
  });

  it("returns awards in the fixed display order", () => {
    const result = groupSuperlatives(
      group,
      [
        expense({ paidByMemberId: "priya", amountMinor: 40_000, date: "2026-12-01" }),
        expense({ paidByMemberId: "you", amountMinor: 10_000, date: "2026-12-02" }),
      ],
      [settlement({ fromMemberId: "rahul", date: "2026-12-03" })],
    );
    expect(result.map((s) => s.key)).toEqual([
      "bank",
      "ghost",
      "fastest_settler",
      "biggest_expense",
      "most_generous",
    ]);
  });

  it("formats amounts in the group currency", () => {
    const dubai: RecapGroup = { ...group, currency: "AED" };
    const result = groupSuperlatives(
      dubai,
      [expense({ paidByMemberId: "priya", amountMinor: 20_000 })],
      [],
    );
    expect(byKey(result, "bank")?.detail).toContain("200");
    expect(byKey(result, "bank")?.detail).not.toContain("₹");
  });
});
