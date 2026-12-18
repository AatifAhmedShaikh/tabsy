import { describe, expect, it } from "vitest";
import {
  CURRENCIES,
  POPULAR_FOR_INDIA,
  getCurrency,
  isSupportedCurrency,
} from "./currencies";

describe("currencies", () => {
  it("covers the required set with correct exponents", () => {
    const required: Record<string, number> = {
      INR: 2, USD: 2, EUR: 2, GBP: 2, AED: 2, SGD: 2, THB: 2, IDR: 2,
      MYR: 2, JPY: 0, KWD: 3, LKR: 2, NPR: 2, VND: 0, AUD: 2, CAD: 2,
      CHF: 2, CNY: 2, HKD: 2, NZD: 2, ZAR: 2, BRL: 2, KRW: 0, PKR: 2,
      BDT: 2, SAR: 2, QAR: 2, MVR: 2, MXN: 2, TRY: 2, PLN: 2,
      SEK: 2, NOK: 2, DKK: 2, PHP: 2, TWD: 2, OMR: 3, BHD: 3,
    };
    for (const [code, exponent] of Object.entries(required)) {
      expect(CURRENCIES[code]?.exponent, code).toBe(exponent);
      expect(CURRENCIES[code]?.name.length, code).toBeGreaterThan(0);
      expect(CURRENCIES[code]?.symbol.length, code).toBeGreaterThan(0);
    }
  });

  it("mirrors all 38 currencies seeded in the database", () => {
    expect(Object.keys(CURRENCIES)).toHaveLength(38);
  });

  it("lists popular currencies for India in spec order", () => {
    expect(POPULAR_FOR_INDIA).toEqual([
      "USD", "EUR", "GBP", "AED", "SGD", "THB", "IDR", "MYR", "JPY",
      "LKR", "NPR",
    ]);
    for (const code of POPULAR_FOR_INDIA) {
      expect(isSupportedCurrency(code)).toBe(true);
    }
  });

  it("normalises case and whitespace, throws on unknown codes", () => {
    expect(getCurrency(" inr ").code).toBe("INR");
    expect(isSupportedCurrency("XXX")).toBe(false);
    expect(() => getCurrency("XXX")).toThrow(/Unsupported currency/);
  });
});
