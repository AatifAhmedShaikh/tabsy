import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  formatPercentageBps,
  formatShareWeight,
  parsePercentageBps,
  parseShareWeight,
  reduceShareWeights,
  splitEqual,
  splitExact,
  splitPercentage,
  splitShares,
  validateExactSplit,
} from "./split";

const shares = (result: { shareMinor: number }[]) =>
  result.map((r) => r.shareMinor);

describe("splitEqual", () => {
  it("splits ₹100.00 three ways as 3334, 3333, 3333", () => {
    expect(shares(splitEqual(10000, ["a", "b", "c"]))).toEqual([3334, 3333, 3333]);
  });

  it("handles one paise, exact division and a single participant", () => {
    expect(shares(splitEqual(1, ["a", "b", "c"]))).toEqual([1, 0, 0]);
    expect(shares(splitEqual(900, ["a", "b", "c"]))).toEqual([300, 300, 300]);
    expect(shares(splitEqual(500, ["a"]))).toEqual([500]);
    expect(shares(splitEqual(0, ["a", "b"]))).toEqual([0, 0]);
  });

  it("preserves input order and rejects bad input", () => {
    expect(splitEqual(100, ["z", "a"]).map((r) => r.memberId)).toEqual(["z", "a"]);
    expect(() => splitEqual(100, [])).toThrow();
    expect(() => splitEqual(100, ["a", "a"])).toThrow();
    expect(() => splitEqual(-1, ["a"])).toThrow();
    expect(() => splitEqual(10.5, ["a"])).toThrow();
  });
});

describe("splitPercentage", () => {
  it("allocates by basis points with largest remainder", () => {
    // 33.33 / 33.33 / 33.34 of ₹100.00
    const result = splitPercentage(10000, [
      { memberId: "a", bps: 3333 },
      { memberId: "b", bps: 3333 },
      { memberId: "c", bps: 3334 },
    ]);
    expect(shares(result)).toEqual([3333, 3333, 3334]);
  });

  it("breaks remainder ties by input order", () => {
    // 50/50 of 1 paise: both remainders equal, first in order wins.
    const result = splitPercentage(1, [
      { memberId: "a", bps: 5000 },
      { memberId: "b", bps: 5000 },
    ]);
    expect(shares(result)).toEqual([1, 0]);
  });

  it("requires basis points to total exactly 10000", () => {
    expect(() =>
      splitPercentage(10000, [
        { memberId: "a", bps: 5000 },
        { memberId: "b", bps: 4999 },
      ]),
    ).toThrow(/add up to 100%/);
    expect(() =>
      splitPercentage(10000, [{ memberId: "a", bps: 10001 }]),
    ).toThrow();
    expect(() =>
      splitPercentage(10000, [
        { memberId: "a", bps: -1 },
        { memberId: "b", bps: 10001 },
      ]),
    ).toThrow();
  });

  it("allows a zero-percent participant", () => {
    const result = splitPercentage(10000, [
      { memberId: "a", bps: 10000 },
      { memberId: "b", bps: 0 },
    ]);
    expect(shares(result)).toEqual([10000, 0]);
  });
});

describe("splitShares", () => {
  it("weights shares and distributes the leftover by largest remainder", () => {
    // Weights 2:1:1 of ₹100.01 → 5000.5 / 2500.25 / 2500.25 → leftover
    // paise to the largest remainder (a).
    const result = splitShares(10001, [
      { memberId: "a", weight: 2 },
      { memberId: "b", weight: 1 },
      { memberId: "c", weight: 1 },
    ]);
    expect(shares(result)).toEqual([5001, 2500, 2500]);
  });

  it("rejects zero, unscaled-fractional and oversized weights", () => {
    expect(() => splitShares(100, [{ memberId: "a", weight: 0 }])).toThrow();
    // Decimal shares must be scaled to integers first (parseShareWeight);
    // a raw 1.5 weight is a caller bug, not something to round away.
    expect(() => splitShares(100, [{ memberId: "a", weight: 1.5 }])).toThrow();
    expect(() => splitShares(100, [{ memberId: "a", weight: 1_000_001 }])).toThrow();
  });

  it("allocates decimal shares via scaled weights exactly", () => {
    // 1.5 : 1 of ₹100.00 → 6000 / 4000.
    const scaled = splitShares(10000, [
      { memberId: "a", weight: parseShareWeight("1.5") },
      { memberId: "b", weight: parseShareWeight("1") },
    ]);
    expect(shares(scaled)).toEqual([6000, 4000]);
    // GCD-reduced weights (3:2, what gets stored) allocate identically,
    // including the largest-remainder paise on an awkward total.
    const reduced = splitShares(10001, [
      { memberId: "a", weight: 3 },
      { memberId: "b", weight: 2 },
    ]);
    const unreduced = splitShares(10001, [
      { memberId: "a", weight: 1500 },
      { memberId: "b", weight: 1000 },
    ]);
    expect(shares(reduced)).toEqual(shares(unreduced));
    expect(reduced.reduce((acc, r) => acc + r.shareMinor, 0)).toBe(10001);
  });
});

describe("parseShareWeight / formatShareWeight / reduceShareWeights", () => {
  it("scales decimal shares by 1000 exactly", () => {
    expect(parseShareWeight("1")).toBe(1000);
    expect(parseShareWeight("1.5")).toBe(1500);
    expect(parseShareWeight("0.25")).toBe(250);
    expect(parseShareWeight("0.001")).toBe(1);
    expect(parseShareWeight(" 2.500 ")).toBe(2500);
    expect(parseShareWeight(".5")).toBe(500);
  });

  it("rejects bad shares with specific messages, never mangling", () => {
    expect(() => parseShareWeight("")).toThrow(/Enter a number of shares/);
    expect(() => parseShareWeight("0")).toThrow(/above 0/);
    expect(() => parseShareWeight("-1")).toThrow(/doesn't look like/);
    expect(() => parseShareWeight("1,5")).toThrow(/doesn't look like/);
    expect(() => parseShareWeight("abc")).toThrow(/doesn't look like/);
    expect(() => parseShareWeight("1.2345")).toThrow(/at most 3 decimal places/);
    expect(() => parseShareWeight("1001")).toThrow(/at most 1000/);
  });

  it("formats scaled weights back for inputs", () => {
    expect(formatShareWeight(1500)).toBe("1.5");
    expect(formatShareWeight(1000)).toBe("1");
    expect(formatShareWeight(250)).toBe("0.25");
    expect(formatShareWeight(1)).toBe("0.001");
  });

  it("reduces weights by GCD, preserving ratios", () => {
    expect(reduceShareWeights([1500, 1000])).toEqual([3, 2]);
    expect(reduceShareWeights([1000, 1000, 1000])).toEqual([1, 1, 1]);
    expect(reduceShareWeights([2000, 1000])).toEqual([2, 1]);
    expect(reduceShareWeights([1001, 1000])).toEqual([1001, 1000]);
    expect(reduceShareWeights([500])).toEqual([1]);
  });
});

describe("parsePercentageBps / formatPercentageBps", () => {
  it("parses decimal percentages to exact basis points", () => {
    expect(parsePercentageBps("50")).toBe(5000);
    expect(parsePercentageBps("12.5")).toBe(1250);
    expect(parsePercentageBps("33.33")).toBe(3333);
    expect(parsePercentageBps("0.01")).toBe(1);
    expect(parsePercentageBps("100")).toBe(10000);
    expect(parsePercentageBps("0")).toBe(0);
    // The classic float trap: 0.29% and 33.33+33.33+33.34 sum exactly.
    expect(parsePercentageBps("0.29")).toBe(29);
    expect(
      parsePercentageBps("33.33") +
        parsePercentageBps("33.33") +
        parsePercentageBps("33.34"),
    ).toBe(10000);
  });

  it("rejects bad percentages with specific messages, never rounding", () => {
    expect(() => parsePercentageBps("")).toThrow(/Enter a percentage/);
    expect(() => parsePercentageBps("33.333")).toThrow(/at most 2 decimal places/);
    expect(() => parsePercentageBps("100.01")).toThrow(/more than 100%/);
    expect(() => parsePercentageBps("-5")).toThrow(/doesn't look like/);
    expect(() => parsePercentageBps("50%")).toThrow(/doesn't look like/);
  });

  it("formats basis points back for inputs", () => {
    expect(formatPercentageBps(3333)).toBe("33.33");
    expect(formatPercentageBps(1250)).toBe("12.5");
    expect(formatPercentageBps(10000)).toBe("100");
    expect(formatPercentageBps(1)).toBe("0.01");
    expect(formatPercentageBps(0)).toBe("0");
  });
});

describe("splitExact", () => {
  it("accepts shares that sum to the total", () => {
    expect(
      shares(
        splitExact(10000, [
          { memberId: "a", shareMinor: 6000 },
          { memberId: "b", shareMinor: 4000 },
        ]),
      ),
    ).toEqual([6000, 4000]);
  });

  it("rejects shares that miss the total, and reports the gap", () => {
    const entries = [
      { memberId: "a", shareMinor: 6000 },
      { memberId: "b", shareMinor: 3000 },
    ];
    expect(() => splitExact(10000, entries)).toThrow(/less than the total/);
    expect(validateExactSplit(10000, entries)).toEqual({
      ok: false,
      remainingMinor: 1000,
    });
    expect(validateExactSplit(9000, entries)).toEqual({ ok: true });
  });
});

describe("split properties", () => {
  const memberIds = (n: number) => Array.from({ length: n }, (_, i) => `m${i}`);
  const totalArb = fc.integer({ min: 0, max: 1_000_000_000 });
  const countArb = fc.integer({ min: 1, max: 12 });

  it("equal shares always sum to the total and are non-negative", () => {
    fc.assert(
      fc.property(totalArb, countArb, (total, n) => {
        const result = splitEqual(total, memberIds(n));
        expect(result.reduce((acc, r) => acc + r.shareMinor, 0)).toBe(total);
        for (const r of result) expect(r.shareMinor).toBeGreaterThanOrEqual(0);
        // Equal means shares differ by at most one minor unit.
        const values = shares(result);
        expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(1);
      }),
      { seed: 42, numRuns: 200 },
    );
  });

  it("percentage shares always sum to the total and are non-negative", () => {
    fc.assert(
      fc.property(
        totalArb,
        fc.array(fc.integer({ min: 0, max: 999 }), { minLength: 1, maxLength: 8 }),
        (total, weights) => {
          // Turn arbitrary weights into basis points summing to 10000.
          const bps =
            weights.every((w) => w === 0)
              ? weights.map((_, i) => (i === 0 ? 10000 : 0))
              : splitShares(
                  10000,
                  weights.map((w, i) => ({ memberId: `m${i}`, weight: w + 1 })),
                ).map((r) => r.shareMinor);
          const entries = bps.map((b, i) => ({ memberId: `m${i}`, bps: b }));
          const result = splitPercentage(total, entries);
          expect(result.reduce((acc, r) => acc + r.shareMinor, 0)).toBe(total);
          for (const r of result) expect(r.shareMinor).toBeGreaterThanOrEqual(0);
        },
      ),
      { seed: 42, numRuns: 200 },
    );
  });

  it("share-weighted splits always sum to the total and are non-negative", () => {
    fc.assert(
      fc.property(
        totalArb,
        fc.array(fc.integer({ min: 1, max: 1000 }), { minLength: 1, maxLength: 8 }),
        (total, weights) => {
          const entries = weights.map((w, i) => ({ memberId: `m${i}`, weight: w }));
          const result = splitShares(total, entries);
          expect(result.reduce((acc, r) => acc + r.shareMinor, 0)).toBe(total);
          for (const r of result) expect(r.shareMinor).toBeGreaterThanOrEqual(0);
        },
      ),
      { seed: 42, numRuns: 200 },
    );
  });

  it("splits are deterministic for the same input", () => {
    fc.assert(
      fc.property(totalArb, countArb, (total, n) => {
        expect(splitEqual(total, memberIds(n))).toEqual(
          splitEqual(total, memberIds(n)),
        );
      }),
      { seed: 7, numRuns: 100 },
    );
  });
});
