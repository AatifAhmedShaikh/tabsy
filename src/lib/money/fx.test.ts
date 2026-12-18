import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  convertMinor,
  crossRate,
  formatRate,
  inverseRate,
  isRateSane,
  parseRate,
  rateDiffersFromMarket,
} from "./fx";
import { splitEqual } from "./split";

describe("parseRate / formatRate", () => {
  it("scales rates by 10^14 exactly", () => {
    expect(parseRate("22.65")).toBe(2265n * 10n ** 12n);
    expect(parseRate("1")).toBe(10n ** 14n);
    expect(parseRate("0.0034")).toBe(34n * 10n ** 10n);
    expect(parseRate(".5")).toBe(5n * 10n ** 13n);
  });

  it("round-trips through formatRate with trailing zeros trimmed", () => {
    for (const rate of ["22.65", "1", "0.0034", "155.5", "0.00000000000001"]) {
      expect(formatRate(parseRate(rate))).toBe(rate);
    }
    expect(formatRate(parseRate("22.6500"))).toBe("22.65");
  });

  it("rejects signs, exponent notation and excess precision", () => {
    for (const bad of ["", "-1", "+1", "1e3", "abc", "1,5", "0.123456789012345"]) {
      expect(() => parseRate(bad), bad).toThrow();
    }
  });
});

describe("convertMinor", () => {
  it("converts AED 200 at 22.65 to ₹4,530", () => {
    expect(convertMinor(20000, "22.65", "AED", "INR")).toBe(453000);
  });

  it("is the identity at rate 1 in the same currency", () => {
    expect(convertMinor(123456, "1", "INR", "INR")).toBe(123456);
    expect(convertMinor(0, "22.65", "AED", "INR")).toBe(0);
  });

  it("rounds half up, never banker's rounding", () => {
    // 1 cent × 0.5 = 0.5 paise → 1. 3 cents × 0.5 = 1.5 → 2.
    expect(convertMinor(1, "0.5", "USD", "INR")).toBe(1);
    expect(convertMinor(3, "0.5", "USD", "INR")).toBe(2);
    // Just under half rounds down: 1 × 0.4999 = 0.4999 → 0.
    expect(convertMinor(1, "0.4999", "USD", "INR")).toBe(0);
  });

  it("handles exponent 0 (JPY) without fractional minor units", () => {
    // $10.00 at 155.5 → ¥1,555 exactly.
    expect(convertMinor(1000, "155.5", "USD", "JPY")).toBe(1555);
    // ¥1,555 back at 1/155.5 ≈ 0.0064308681672 → $10.00 (1000 cents).
    expect(convertMinor(1555, inverseRate("155.5"), "JPY", "USD")).toBe(1000);
  });

  it("handles exponent 3 (KWD) without fractional minor units", () => {
    // $10.00 at 0.308 → 3.080 KWD = 3080 fils.
    expect(convertMinor(1000, "0.308", "USD", "KWD")).toBe(3080);
    // 1 fil at 270 → ₹0.27 = 27 paise.
    expect(convertMinor(1, "270", "KWD", "INR")).toBe(27);
  });

  it("handles tiny-value currencies (VND) with 14-place rates", () => {
    // 500,000 VND at 0.0034 → ₹1,700 = 170000 paise.
    expect(convertMinor(500000, "0.0034", "VND", "INR")).toBe(170000);
  });

  it("rejects zero rates and negative amounts", () => {
    expect(() => convertMinor(100, "0", "USD", "INR")).toThrow(/above zero/);
    expect(() => convertMinor(-100, "83", "USD", "INR")).toThrow();
    expect(() => convertMinor(100, "83", "XXX", "INR")).toThrow(/Unsupported/);
  });
});

describe("crossRate / inverseRate", () => {
  it("derives A→B from USD quotes", () => {
    // USD→AED 3.6725, USD→INR 83.2 → 1 AED = 83.2/3.6725 INR.
    const rate = crossRate("3.6725", "83.2");
    expect(rate).toBe("22.65486725663717");
    // AED 200 at that rate is ₹4,530.97.
    expect(convertMinor(20000, rate, "AED", "INR")).toBe(453097);
  });

  it("inverts a rate", () => {
    expect(inverseRate("2")).toBe("0.5");
    expect(inverseRate("0.5")).toBe("2");
    expect(() => crossRate("0", "83.2")).toThrow();
  });
});

describe("rate sanity", () => {
  it("accepts plausible rates, rejects absurd ones", () => {
    expect(isRateSane("22.65")).toBe(true);
    expect(isRateSane("0.0034")).toBe(true);
    expect(isRateSane("0")).toBe(false);
    expect(isRateSane("-5")).toBe(false);
    expect(isRateSane("abc")).toBe(false);
    expect(isRateSane("99999999999")).toBe(false);
    expect(isRateSane("0.0000000000001")).toBe(false);
  });

  it("bounds a rate against the market within a factor of ten", () => {
    expect(isRateSane("24", "22.65")).toBe(true);
    expect(isRateSane("226.5", "22.65")).toBe(true);
    expect(isRateSane("227", "22.65")).toBe(false);
    expect(isRateSane("2.2", "22.65")).toBe(false);
  });

  it("flags manual rates more than 20% from market", () => {
    expect(rateDiffersFromMarket("24", "22.65")).toBe(false);
    expect(rateDiffersFromMarket("28", "22.65")).toBe(true);
    expect(rateDiffersFromMarket("18", "22.65")).toBe(true);
    // Exactly 20% over is not "more than 20%".
    expect(rateDiffersFromMarket("27.18", "22.65")).toBe(false);
  });
});

describe("conversion properties", () => {
  it("conversion is deterministic", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 1, max: 100_000 }),
        (original, rateHundredths) => {
          const rate = `${Math.floor(rateHundredths / 100)}.${String(
            rateHundredths % 100,
          ).padStart(2, "0")}`;
          expect(convertMinor(original, rate, "AED", "INR")).toBe(
            convertMinor(original, rate, "AED", "INR"),
          );
        },
      ),
      { seed: 42, numRuns: 200 },
    );
  });

  it("round-trip error stays within one minor unit for rates ≥ 1", () => {
    // Converting there and back: the forward rounding costs at most half
    // a minor unit of the target, which the inverse rate (≤ 1) shrinks
    // further, so the return trip lands within one minor unit. (For
    // rates far below 1 the target's minor unit is worth many of the
    // source's, and no rounding rule can promise this.)
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 100, max: 100_000 }),
        (original, rateHundredths) => {
          const rate = `${Math.floor(rateHundredths / 100)}.${String(
            rateHundredths % 100,
          ).padStart(2, "0")}`;
          const converted = convertMinor(original, rate, "AED", "INR");
          const back = convertMinor(converted, inverseRate(rate), "INR", "AED");
          expect(Math.abs(back - original)).toBeLessThanOrEqual(1);
        },
      ),
      { seed: 42, numRuns: 200 },
    );
  });

  it("converted shares always sum to the converted total", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 8 }),
        (original, n) => {
          const converted = convertMinor(original, "22.65", "AED", "INR");
          const ids = Array.from({ length: n }, (_, i) => `m${i}`);
          const result = splitEqual(converted, ids);
          expect(result.reduce((acc, r) => acc + r.shareMinor, 0)).toBe(converted);
        },
      ),
      { seed: 42, numRuns: 200 },
    );
  });

  it("JPY and KWD conversions are always whole minor units", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000_000 }), (original) => {
        const yen = convertMinor(original, "155.5", "USD", "JPY");
        const fils = convertMinor(original, "0.308", "USD", "KWD");
        expect(Number.isInteger(yen)).toBe(true);
        expect(Number.isInteger(fils)).toBe(true);
        expect(yen).toBeGreaterThanOrEqual(0);
        expect(fils).toBeGreaterThanOrEqual(0);
      }),
      { seed: 42, numRuns: 200 },
    );
  });
});
