import { describe, expect, it } from "vitest";
import { netAcrossCurrencies, type PersonGroupBalance } from "./netting";

function balance(
  overrides: Partial<PersonGroupBalance> & { amountMinor: number },
): PersonGroupBalance {
  return {
    groupId: "g1",
    groupName: "Goa trip",
    currency: "INR",
    ...overrides,
  };
}

describe("netAcrossCurrencies: single direction", () => {
  it("settles each group in full when the person owes you everywhere", () => {
    const result = netAcrossCurrencies(
      [
        balance({ amountMinor: 100_000 }), // ₹1,000 owed to you
        balance({
          groupId: "g2",
          groupName: "Dubai trip",
          currency: "AED",
          amountMinor: 10_000, // AED 100 owed to you
        }),
      ],
      { AED: "22.65" },
      "INR",
    );

    expect(result.baseCurrency).toBe("INR");
    expect(result.hasOppositeDirections).toBe(false);
    expect(result.missingRates).toEqual([]);
    // ₹1,000 + AED 100 × 22.65 = ₹1,000 + ₹2,265 = ₹3,265.
    expect(result.netBaseMinor).toBe(326_500);
    expect(result.legs).toEqual([
      {
        groupId: "g1",
        groupName: "Goa trip",
        currency: "INR",
        amountMinor: 100_000,
        convertedBaseMinor: 100_000,
        direction: "person_pays_you",
      },
      {
        groupId: "g2",
        groupName: "Dubai trip",
        currency: "AED",
        amountMinor: 10_000,
        convertedBaseMinor: 226_500,
        direction: "person_pays_you",
      },
    ]);
    // No netting: full settlement per group, in each group's currency.
    expect(result.steps).toHaveLength(2);
    expect(result.steps[0]).toMatchObject({
      groupId: "g1",
      currency: "INR",
      amountMinor: 100_000,
      direction: "person_pays_you",
    });
    expect(result.steps[1]).toMatchObject({
      groupId: "g2",
      currency: "AED",
      amountMinor: 10_000,
      direction: "person_pays_you",
    });
  });

  it("handles a single balance where you owe the person", () => {
    const result = netAcrossCurrencies(
      [balance({ amountMinor: -45_050 })],
      {},
      "INR",
    );
    expect(result.netBaseMinor).toBe(-45_050);
    expect(result.hasOppositeDirections).toBe(false);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]).toMatchObject({
      amountMinor: 45_050,
      direction: "you_pay_person",
    });
  });

  it("treats the base currency rate as implicitly 1, ignoring a bogus quote", () => {
    const result = netAcrossCurrencies(
      [balance({ amountMinor: 12_345 })],
      { INR: "999" },
      "INR",
    );
    expect(result.netBaseMinor).toBe(12_345);
    expect(result.missingRates).toEqual([]);
  });

  it("normalises currency codes and rate keys", () => {
    const result = netAcrossCurrencies(
      [balance({ currency: " aed ", amountMinor: 10_000 })],
      { aed: "22.65" },
      "inr",
    );
    expect(result.baseCurrency).toBe("INR");
    expect(result.legs[0]?.currency).toBe("AED");
    expect(result.netBaseMinor).toBe(226_500);
  });
});

describe("netAcrossCurrencies: opposite directions (single net payment)", () => {
  it("nets a smaller opposite leg into one payment plus offset records", () => {
    // Person owes you ₹1,000 in Goa; you owe them AED 10 (= ₹226.50) in Dubai.
    const result = netAcrossCurrencies(
      [
        balance({ amountMinor: 100_000 }),
        balance({
          groupId: "g2",
          groupName: "Dubai trip",
          currency: "AED",
          amountMinor: -1_000,
        }),
      ],
      { AED: "22.65" },
      "INR",
    );

    expect(result.hasOppositeDirections).toBe(true);
    expect(result.netBaseMinor).toBe(100_000 - 22_650);

    // Step 0 is the one real payment, anchored on the largest leg on the
    // receiving side; it must not be recorded as a settlement itself.
    expect(result.steps[0]).toMatchObject({
      groupId: "g1",
      currency: "INR",
      amountMinor: 77_350,
      direction: "person_pays_you",
    });
    expect(result.steps[0]?.note).toMatch(/Do not record/);

    // Remaining steps are full-amount offset records, one per group, in
    // each group's own currency and original direction. Together they
    // zero both groups and sum (converted) to the cash payment.
    expect(result.steps).toHaveLength(3);
    expect(result.steps[1]).toMatchObject({
      groupId: "g1",
      currency: "INR",
      amountMinor: 100_000,
      direction: "person_pays_you",
    });
    expect(result.steps[1]?.note).toMatch(/offset/);
    expect(result.steps[2]).toMatchObject({
      groupId: "g2",
      currency: "AED",
      amountMinor: 1_000,
      direction: "you_pay_person",
    });
    expect(result.steps[2]?.note).toMatch(/offset/);

    const legsSum = result.legs.reduce(
      (sum, leg) => sum + leg.convertedBaseMinor,
      0,
    );
    expect(legsSum).toBe(result.netBaseMinor);
  });

  it("pays the other way when you owe more overall, anchoring on your largest debt", () => {
    const result = netAcrossCurrencies(
      [
        balance({ amountMinor: 10_000 }), // they owe you ₹100
        balance({
          groupId: "g2",
          groupName: "Dubai trip",
          currency: "AED",
          amountMinor: -10_000, // you owe AED 100 = ₹2,265
        }),
      ],
      { AED: "22.65" },
      "INR",
    );
    expect(result.netBaseMinor).toBe(10_000 - 226_500);
    expect(result.steps[0]).toMatchObject({
      groupId: "g2",
      currency: "INR",
      amountMinor: 216_500,
      direction: "you_pay_person",
    });
  });

  it("needs no payment at all when the balances cancel exactly", () => {
    const result = netAcrossCurrencies(
      [
        balance({ amountMinor: 22_650 }),
        balance({
          groupId: "g2",
          groupName: "Dubai trip",
          currency: "AED",
          amountMinor: -1_000, // AED 10 × 22.65 = ₹226.50
        }),
      ],
      { AED: "22.65" },
      "INR",
    );
    expect(result.hasOppositeDirections).toBe(true);
    expect(result.netBaseMinor).toBe(0);
    // Only the two offset records; no cash step.
    expect(result.steps).toHaveLength(2);
    for (const step of result.steps) {
      expect(step.note).toMatch(/no payment is needed/);
    }
  });

  it("nets across several groups on both sides", () => {
    const result = netAcrossCurrencies(
      [
        balance({ groupId: "g1", amountMinor: 50_000 }),
        balance({ groupId: "g2", groupName: "Flat", amountMinor: 30_000 }),
        balance({ groupId: "g3", groupName: "Dinner", amountMinor: -20_000 }),
      ],
      {},
      "INR",
    );
    expect(result.netBaseMinor).toBe(60_000);
    expect(result.steps).toHaveLength(4); // 1 payment + 3 offsets
    expect(result.steps[0]).toMatchObject({
      groupId: "g1", // largest receiving leg
      amountMinor: 60_000,
      direction: "person_pays_you",
    });
    expect(result.steps.slice(1).map((s) => s.amountMinor)).toEqual([
      50_000, 30_000, 20_000,
    ]);
  });
});

describe("netAcrossCurrencies: conversion exactness", () => {
  it("rounds half away from zero on both signs", () => {
    // 1 cent × 0.5 = 0.5 paise -> 1; -1 cent -> -1 (not 0).
    const positive = netAcrossCurrencies(
      [balance({ currency: "USD", amountMinor: 1 })],
      { USD: "0.5" },
      "INR",
    );
    expect(positive.netBaseMinor).toBe(1);

    const negative = netAcrossCurrencies(
      [balance({ currency: "USD", amountMinor: -1 })],
      { USD: "0.5" },
      "INR",
    );
    expect(negative.netBaseMinor).toBe(-1);
    expect(negative.legs[0]?.convertedBaseMinor).toBe(-1);
  });

  it("adjusts for exponent-0 currencies (JPY)", () => {
    // ¥1,555 at 0.55 INR per yen = ₹855.25.
    const result = netAcrossCurrencies(
      [balance({ currency: "JPY", amountMinor: 1_555 })],
      { JPY: "0.55" },
      "INR",
    );
    expect(result.netBaseMinor).toBe(85_525);
  });

  it("adjusts for exponent-3 currencies (KWD)", () => {
    // 1 fil (0.001 KWD) at 270 = ₹0.27.
    const result = netAcrossCurrencies(
      [balance({ currency: "KWD", amountMinor: 1 })],
      { KWD: "270" },
      "INR",
    );
    expect(result.netBaseMinor).toBe(27);
  });

  it("converts into a non-INR base currency", () => {
    // ₹8,300 owed to you, base USD at 1 INR = 0.012 USD -> $99.60.
    const result = netAcrossCurrencies(
      [balance({ amountMinor: 830_000 })],
      { INR: "0.012" },
      "USD",
    );
    expect(result.netBaseMinor).toBe(9_960);
    expect(result.steps[0]?.currency).toBe("INR");
  });
});

describe("netAcrossCurrencies: missing rates", () => {
  it("excludes unconvertible legs from the net but keeps and settles them separately", () => {
    const result = netAcrossCurrencies(
      [
        balance({ amountMinor: 100_000 }),
        balance({
          groupId: "g2",
          groupName: "Bangkok trip",
          currency: "THB",
          amountMinor: -50_000,
        }),
      ],
      {}, // no THB rate
      "INR",
    );

    expect(result.missingRates).toEqual(["THB"]);
    expect(result.netBaseMinor).toBe(100_000); // THB leg excluded
    expect(result.hasOppositeDirections).toBe(true); // directions still reported honestly
    expect(result.legs).toHaveLength(2);
    expect(result.legs[1]).toMatchObject({
      currency: "THB",
      amountMinor: 50_000,
      convertedBaseMinor: 0,
      direction: "you_pay_person",
    });

    // No netting against an unknown rate: both groups settle in full,
    // the unconvertible one flagged as separate.
    expect(result.steps).toHaveLength(2);
    expect(result.steps[0]).toMatchObject({ groupId: "g1", amountMinor: 100_000 });
    expect(result.steps[1]).toMatchObject({
      groupId: "g2",
      currency: "THB",
      amountMinor: 50_000,
      direction: "you_pay_person",
    });
    expect(result.steps[1]?.note).toMatch(/settle this group separately/);
  });

  it("still nets the convertible legs when another currency lacks a rate", () => {
    const result = netAcrossCurrencies(
      [
        balance({ amountMinor: 100_000 }),
        balance({
          groupId: "g2",
          groupName: "Dubai trip",
          currency: "AED",
          amountMinor: -1_000,
        }),
        balance({
          groupId: "g3",
          groupName: "Bangkok trip",
          currency: "THB",
          amountMinor: 50_000,
        }),
      ],
      { AED: "22.65" },
      "INR",
    );
    expect(result.missingRates).toEqual(["THB"]);
    expect(result.netBaseMinor).toBe(77_350);
    // Net payment + 2 offsets + 1 separate full settlement.
    expect(result.steps).toHaveLength(4);
    expect(result.steps[0]).toMatchObject({ amountMinor: 77_350 });
    expect(result.steps[3]).toMatchObject({
      groupId: "g3",
      currency: "THB",
      amountMinor: 50_000,
    });
    expect(result.steps[3]?.note).toMatch(/separately/);
  });

  it("treats malformed and zero rates as missing, listing each currency once", () => {
    const result = netAcrossCurrencies(
      [
        balance({ groupId: "g1", currency: "AED", amountMinor: 100 }),
        balance({ groupId: "g2", currency: "AED", amountMinor: 200 }),
        balance({ groupId: "g3", currency: "USD", amountMinor: 300 }),
      ],
      { AED: "not-a-rate", USD: "0" },
      "INR",
    );
    expect(result.missingRates).toEqual(["AED", "USD"]);
    expect(result.netBaseMinor).toBe(0);
    expect(result.steps).toHaveLength(3); // all settle in full, separately
  });

  it("reports a zero net with no steps when nothing is convertible", () => {
    const result = netAcrossCurrencies(
      [balance({ currency: "THB", amountMinor: 50_000 })],
      {},
      "INR",
    );
    expect(result.netBaseMinor).toBe(0);
    expect(result.missingRates).toEqual(["THB"]);
    expect(result.steps).toHaveLength(1);
  });
});

describe("netAcrossCurrencies: edge cases", () => {
  it("returns an empty suggestion for no balances", () => {
    expect(netAcrossCurrencies([], {}, "INR")).toEqual({
      baseCurrency: "INR",
      netBaseMinor: 0,
      legs: [],
      steps: [],
      hasOppositeDirections: false,
      missingRates: [],
    });
  });

  it("drops zero balances entirely", () => {
    const result = netAcrossCurrencies(
      [
        balance({ amountMinor: 0 }),
        balance({ groupId: "g2", currency: "THB", amountMinor: 0 }),
      ],
      {},
      "INR",
    );
    expect(result.legs).toEqual([]);
    expect(result.steps).toEqual([]);
    expect(result.missingRates).toEqual([]); // zero THB needs no rate
  });

  it("throws on unsupported currencies and non-integer amounts", () => {
    expect(() =>
      netAcrossCurrencies([balance({ currency: "XXX", amountMinor: 100 })], {}, "INR"),
    ).toThrow(/Unsupported/);
    expect(() => netAcrossCurrencies([], {}, "XXX")).toThrow(/Unsupported/);
    expect(() =>
      netAcrossCurrencies([balance({ amountMinor: 10.5 })], {}, "INR"),
    ).toThrow(/whole number/);
  });
});
