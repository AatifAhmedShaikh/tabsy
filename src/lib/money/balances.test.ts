import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  computeBalances,
  pairwiseDebts,
  suggestSettlements,
  type BalanceExpense,
  type BalanceSettlement,
} from "./balances";
import { splitEqual, splitShares } from "./split";

describe("computeBalances", () => {
  it("credits the payer and debits each participant", () => {
    // Riya paid ₹2,400 for dinner, split four ways.
    const balances = computeBalances(
      ["riya", "aman", "kabir", "meera"],
      [
        {
          paidBy: "riya",
          splits: splitEqual(240000, ["riya", "aman", "kabir", "meera"]),
        },
      ],
      [],
    );
    expect(balances.get("riya")).toBe(180000);
    expect(balances.get("aman")).toBe(-60000);
    expect(balances.get("kabir")).toBe(-60000);
    expect(balances.get("meera")).toBe(-60000);
  });

  it("a settlement moves both parties toward zero", () => {
    // A owes B ₹100, then pays it. Both end square. This pins the
    // settlement signs: paid adds, received subtracts.
    const expenses: BalanceExpense[] = [
      {
        paidBy: "b",
        splits: [
          { memberId: "a", shareMinor: 10000 },
          { memberId: "b", shareMinor: 0 },
        ],
      },
    ];
    const before = computeBalances(["a", "b"], expenses, []);
    expect(before.get("a")).toBe(-10000);
    expect(before.get("b")).toBe(10000);

    const after = computeBalances(["a", "b"], expenses, [
      { from: "a", to: "b", amountMinor: 10000 },
    ]);
    expect(after.get("a")).toBe(0);
    expect(after.get("b")).toBe(0);
  });

  it("ignores deleted expenses and voided settlements", () => {
    const balances = computeBalances(
      ["a", "b"],
      [
        { paidBy: "a", splits: [{ memberId: "b", shareMinor: 5000 }], deleted: true },
        { paidBy: "a", splits: [{ memberId: "b", shareMinor: 3000 }] },
      ],
      [{ from: "b", to: "a", amountMinor: 3000, voided: true }],
    );
    expect(balances.get("a")).toBe(3000);
    expect(balances.get("b")).toBe(-3000);
  });

  it("pending settlements do not count until confirmed", () => {
    const expenses = [
      { paidBy: "b", splits: [{ memberId: "a", shareMinor: 5000 }] },
    ];
    const pending = computeBalances(["a", "b"], expenses, [
      { from: "a", to: "b", amountMinor: 5000, status: "pending" },
    ]);
    expect(pending.get("a")).toBe(-5000);
    expect(pending.get("b")).toBe(5000);
    const confirmed = computeBalances(["a", "b"], expenses, [
      { from: "a", to: "b", amountMinor: 5000, status: "confirmed" },
    ]);
    expect(confirmed.get("a")).toBe(0);
    expect(confirmed.get("b")).toBe(0);
    // Pairwise debts follow the same rule.
    expect(
      pairwiseDebts(expenses, [
        { from: "a", to: "b", amountMinor: 5000, status: "pending" },
      ]),
    ).toEqual([{ from: "a", to: "b", amountMinor: 5000 }]);
  });

  it("keeps former members with open balances in the result", () => {
    const balances = computeBalances(
      ["a"],
      [{ paidBy: "a", splits: [{ memberId: "gone", shareMinor: 45000 }] }],
      [],
    );
    expect(balances.get("gone")).toBe(-45000);
  });

  it("rejects an expense whose amount disagrees with its shares", () => {
    expect(() =>
      computeBalances(
        ["a", "b"],
        [
          {
            paidBy: "a",
            amountMinor: 9999,
            splits: [{ memberId: "b", shareMinor: 10000 }],
          },
        ],
        [],
      ),
    ).toThrow(/does not match/);
  });
});

describe("suggestSettlements", () => {
  it("matches largest debtor with largest creditor", () => {
    const plan = suggestSettlements(
      new Map([
        ["aman", -120000],
        ["riya", 90000],
        ["kabir", -30000],
        ["meera", 60000],
      ]),
    );
    expect(plan).toEqual([
      { from: "aman", to: "riya", amountMinor: 90000 },
      { from: "aman", to: "meera", amountMinor: 30000 },
      { from: "kabir", to: "meera", amountMinor: 30000 },
    ]);
  });

  it("returns nothing when everyone is square", () => {
    expect(suggestSettlements(new Map([["a", 0], ["b", 0]]))).toEqual([]);
  });

  it("accepts records and arrays, rejects non-zero-sum input", () => {
    expect(suggestSettlements({ a: -500, b: 500 })).toEqual([
      { from: "a", to: "b", amountMinor: 500 },
    ]);
    expect(
      suggestSettlements([
        { memberId: "a", netMinor: -500 },
        { memberId: "b", netMinor: 500 },
      ]),
    ).toEqual([{ from: "a", to: "b", amountMinor: 500 }]);
    expect(() => suggestSettlements({ a: -500, b: 400 })).toThrow(/zero/);
  });
});

describe("pairwiseDebts", () => {
  it("reports raw pair debts, reduced by settlements", () => {
    const expenses: BalanceExpense[] = [
      {
        paidBy: "riya",
        splits: splitEqual(240000, ["riya", "aman", "kabir", "meera"]),
      },
      {
        paidBy: "aman",
        splits: [
          { memberId: "riya", shareMinor: 10000 },
          { memberId: "aman", shareMinor: 10000 },
        ],
      },
    ];
    // Aman owes Riya 60000 − 10000 = 50000 net.
    expect(pairwiseDebts(expenses, [])).toEqual([
      { from: "aman", to: "riya", amountMinor: 50000 },
      { from: "kabir", to: "riya", amountMinor: 60000 },
      { from: "meera", to: "riya", amountMinor: 60000 },
    ]);

    const settlements: BalanceSettlement[] = [
      { from: "aman", to: "riya", amountMinor: 50000 },
    ];
    expect(pairwiseDebts(expenses, settlements)).toEqual([
      { from: "kabir", to: "riya", amountMinor: 60000 },
      { from: "meera", to: "riya", amountMinor: 60000 },
    ]);
  });

  it("flips direction on overpayment and skips deleted/voided rows", () => {
    const debts = pairwiseDebts(
      [
        { paidBy: "b", splits: [{ memberId: "a", shareMinor: 10000 }] },
        { paidBy: "b", splits: [{ memberId: "a", shareMinor: 99900 }], deleted: true },
      ],
      [
        { from: "a", to: "b", amountMinor: 15000 },
        { from: "a", to: "b", amountMinor: 50000, voided: true },
      ],
    );
    expect(debts).toEqual([{ from: "b", to: "a", amountMinor: 5000 }]);
  });
});

describe("balance properties", () => {
  const ledgerArb = fc.integer({ min: 2, max: 6 }).chain((n) => {
    const ids = Array.from({ length: n }, (_, i) => `m${i}`);
    const expenseArb = fc.record({
      payer: fc.integer({ min: 0, max: n - 1 }),
      total: fc.integer({ min: 1, max: 1_000_000 }),
      weights: fc.array(fc.integer({ min: 1, max: 5 }), {
        minLength: n,
        maxLength: n,
      }),
      deleted: fc.boolean(),
    });
    const settlementArb = fc
      .record({
        from: fc.integer({ min: 0, max: n - 1 }),
        to: fc.integer({ min: 0, max: n - 1 }),
        amountMinor: fc.integer({ min: 1, max: 500_000 }),
        voided: fc.boolean(),
      })
      .filter((s) => s.from !== s.to);
    return fc.record({
      ids: fc.constant(ids),
      expenses: fc.array(expenseArb, { maxLength: 10 }),
      settlements: fc.array(settlementArb, { maxLength: 5 }),
    });
  });

  function toLedger(raw: {
    ids: string[];
    expenses: { payer: number; total: number; weights: number[]; deleted: boolean }[];
    settlements: { from: number; to: number; amountMinor: number; voided: boolean }[];
  }): { expenses: BalanceExpense[]; settlements: BalanceSettlement[] } {
    return {
      expenses: raw.expenses.map((e) => ({
        paidBy: raw.ids[e.payer] as string,
        splits: splitShares(
          e.total,
          e.weights.map((w, i) => ({ memberId: raw.ids[i] as string, weight: w })),
        ),
        deleted: e.deleted,
      })),
      settlements: raw.settlements.map((s) => ({
        from: raw.ids[s.from] as string,
        to: raw.ids[s.to] as string,
        amountMinor: s.amountMinor,
        voided: s.voided,
      })),
    };
  }

  it("balances always sum to zero", () => {
    fc.assert(
      fc.property(ledgerArb, (raw) => {
        const { expenses, settlements } = toLedger(raw);
        const balances = computeBalances(raw.ids, expenses, settlements);
        const sum = [...balances.values()].reduce((acc, v) => acc + v, 0);
        expect(sum).toBe(0);
      }),
      { seed: 42, numRuns: 200 },
    );
  });

  it("applying every suggested settlement zeroes every balance", () => {
    fc.assert(
      fc.property(ledgerArb, (raw) => {
        const { expenses, settlements } = toLedger(raw);
        const balances = computeBalances(raw.ids, expenses, settlements);
        const plan = suggestSettlements(balances);
        const settled = computeBalances(raw.ids, expenses, [
          ...settlements,
          ...plan,
        ]);
        for (const net of settled.values()) expect(net).toBe(0);
        // A plan never needs more transfers than members − 1.
        const nonZero = [...balances.values()].filter((v) => v !== 0).length;
        expect(plan.length).toBeLessThanOrEqual(Math.max(0, nonZero - 1));
      }),
      { seed: 42, numRuns: 200 },
    );
  });

  it("suggestions are deterministic", () => {
    fc.assert(
      fc.property(ledgerArb, (raw) => {
        const { expenses, settlements } = toLedger(raw);
        const balances = computeBalances(raw.ids, expenses, settlements);
        expect(suggestSettlements(balances)).toEqual(suggestSettlements(balances));
      }),
      { seed: 7, numRuns: 100 },
    );
  });
});
