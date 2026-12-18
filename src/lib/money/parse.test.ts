import { describe, expect, it } from "vitest";
import { formatMinorForInput, maxAmountMinor, parseMoneyInput } from "./parse";

describe("parseMoneyInput", () => {
  it("parses whole and decimal amounts to minor units", () => {
    expect(parseMoneyInput("450", "INR")).toBe(45000);
    expect(parseMoneyInput("450.5", "INR")).toBe(45050);
    expect(parseMoneyInput("450.50", "INR")).toBe(45050);
    expect(parseMoneyInput("0.01", "INR")).toBe(1);
    expect(parseMoneyInput(".50", "INR")).toBe(50);
    expect(parseMoneyInput(" 1840 ", "INR")).toBe(184000);
    expect(parseMoneyInput("1,840", "INR")).toBe(184000);
    expect(parseMoneyInput("1,23,456.50", "INR")).toBe(12345650);
    expect(parseMoneyInput("0", "INR")).toBe(0);
  });

  it("respects zero- and three-decimal currencies", () => {
    expect(parseMoneyInput("1555", "JPY")).toBe(1555);
    expect(() => parseMoneyInput("1555.5", "JPY")).toThrow(/doesn't use decimals/);
    expect(parseMoneyInput("1.234", "KWD")).toBe(1234);
    expect(parseMoneyInput("1.2", "KWD")).toBe(1200);
    expect(() => parseMoneyInput("1.2345", "KWD")).toThrow(/at most 3/);
  });

  it("rejects extra decimals instead of rounding", () => {
    expect(() => parseMoneyInput("10.005", "INR")).toThrow(/at most 2/);
  });

  it("rejects empty, negative and non-numeric input", () => {
    for (const bad of ["", "   ", "-50", "+50", "abc", "12a", "1.2.3", "₹450", "1e3", "."]) {
      expect(() => parseMoneyInput(bad, "INR"), bad).toThrow();
    }
  });

  it("rejects amounts beyond the safe-integer range", () => {
    expect(() => parseMoneyInput("99999999999999999999", "INR")).toThrow(/too large/);
  });
});

describe("formatMinorForInput", () => {
  it("round-trips through parseMoneyInput", () => {
    for (const [minor, code] of [
      [45000, "INR"],
      [45050, "INR"],
      [1, "INR"],
      [1555, "JPY"],
      [1234, "KWD"],
      [1200, "KWD"],
      [0, "INR"],
    ] as const) {
      expect(parseMoneyInput(formatMinorForInput(minor, code), code)).toBe(minor);
    }
  });

  it("omits a zero fraction and keeps full precision otherwise", () => {
    expect(formatMinorForInput(45000, "INR")).toBe("450");
    expect(formatMinorForInput(45050, "INR")).toBe("450.50");
    expect(formatMinorForInput(1200, "KWD")).toBe("1.200");
    expect(formatMinorForInput(-45050, "INR")).toBe("-450.50");
  });
});

describe("maxAmountMinor", () => {
  it("is 10,000,000 major units in minor terms", () => {
    expect(maxAmountMinor("INR")).toBe(1_000_000_000);
    expect(maxAmountMinor("JPY")).toBe(10_000_000);
    expect(maxAmountMinor("KWD")).toBe(10_000_000_000);
  });
});
