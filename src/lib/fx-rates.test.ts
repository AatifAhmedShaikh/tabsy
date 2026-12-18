import { describe, expect, it } from "vitest";
import {
  formatRateForDisplay,
  indicativeRate,
  normalizeRateValue,
  usdCrossRate,
} from "./fx-rates";
import { convertMinor, crossRate } from "./money/fx";

describe("indicativeRate", () => {
  it("is exact rational maths via the INR table, not float division", () => {
    // EUR→USD = 102.60 / 88.40 exactly, to 14 places half-up.
    expect(indicativeRate("EUR", "USD")).toBe(crossRate("88.40", "102.60"));
    expect(indicativeRate("EUR", "USD")).toBe("1.1606334841629");
    expect(indicativeRate("USD", "INR")).toBe("88.4");
    expect(indicativeRate("INR", "USD")).toBe(crossRate("88.40", "1"));
  });

  it("returns 1 for same currency and null for unknown currencies", () => {
    expect(indicativeRate("INR", "INR")).toBe("1");
    // ZAR/BRL/KRW are supported currencies with no indicative value:
    // the form must offer manual entry instead of dead-ending.
    expect(indicativeRate("ZAR", "INR")).toBeNull();
    expect(indicativeRate("INR", "KRW")).toBeNull();
  });
});

describe("usdCrossRate", () => {
  it("derives expense→group cross rate from USD-based rows exactly", () => {
    // USD→AED 3.6725, USD→INR 83.2 → 1 AED = 83.2/3.6725 INR.
    const rate = usdCrossRate("AED", "INR", { AED: "3.6725", INR: "83.2" });
    expect(rate).toBe("22.65486725663717");
    expect(convertMinor(20000, rate!, "AED", "INR")).toBe(453097);
  });

  it("needs no row for the USD side", () => {
    expect(usdCrossRate("USD", "INR", { INR: "88.40" })).toBe("88.4");
    expect(usdCrossRate("INR", "USD", { INR: "88.40" })).toBe(
      crossRate("88.40", "1"),
    );
    expect(usdCrossRate("USD", "USD", {})).toBe("1");
  });

  it("returns null when a row is missing or unusable (fallback path)", () => {
    expect(usdCrossRate("AED", "INR", { AED: "3.6725" })).toBeNull();
    expect(usdCrossRate("AED", "INR", { AED: null, INR: "83.2" })).toBeNull();
    expect(usdCrossRate("AED", "INR", { AED: "0", INR: "83.2" })).toBeNull();
    expect(usdCrossRate("AED", "INR", { AED: "junk", INR: "83.2" })).toBeNull();
  });

  it("accepts numeric values as PostgREST returns them", () => {
    expect(usdCrossRate("AED", "INR", { AED: 3.6725, INR: 83.2 })).toBe(
      "22.65486725663717",
    );
  });
});

describe("normalizeRateValue", () => {
  it("canonicalises exact strings from rate::text", () => {
    expect(normalizeRateValue("88.40000000000000")).toBe("88.4");
    expect(normalizeRateValue(" 3.6725 ")).toBe("3.6725");
    expect(normalizeRateValue("0.00340000000000")).toBe("0.0034");
  });

  it("expands exponent-notation numbers instead of rejecting them", () => {
    expect(normalizeRateValue(3.4e-6)).toBe("0.0000034");
    expect(normalizeRateValue(88.4)).toBe("88.4");
  });

  it("rejects zero, negative, non-finite and junk values", () => {
    for (const bad of [null, undefined, "", "0", "-1", "1e3", "abc", 0, -5, NaN, Infinity]) {
      expect(normalizeRateValue(bad as never), String(bad)).toBeNull();
    }
  });
});

describe("formatRateForDisplay", () => {
  it("shows six significant figures, trimmed", () => {
    expect(formatRateForDisplay("22.65486725663717")).toBe("22.6549");
    expect(formatRateForDisplay("88.40")).toBe("88.4");
    expect(formatRateForDisplay("0.00340000000001")).toBe("0.0034");
    expect(formatRateForDisplay("26000.123456")).toBe("26000.1");
    expect(formatRateForDisplay("100000")).toBe("100000");
    expect(formatRateForDisplay("1")).toBe("1");
  });
});
