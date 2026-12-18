import { describe, expect, it } from "vitest";
import { formatMoney } from "./format";

describe("formatMoney", () => {
  it("groups INR the Indian way (lakh/crore)", () => {
    expect(formatMoney(12345650, "INR")).toBe("₹1,23,456.50");
    expect(formatMoney(10000000, "INR")).toBe("₹1,00,000");
    expect(formatMoney(123456789, "INR")).toBe("₹12,34,567.89");
    expect(formatMoney(184000, "INR")).toBe("₹1,840");
  });

  it("shows minor units only when non-zero", () => {
    expect(formatMoney(45000, "INR")).toBe("₹450");
    expect(formatMoney(45050, "INR")).toBe("₹450.50");
    expect(formatMoney(5, "INR")).toBe("₹0.05");
    expect(formatMoney(0, "INR")).toBe("₹0");
  });

  it("uses the symbol by default and the ISO code with showCode", () => {
    expect(formatMoney(3500, "USD")).toBe("$35");
    expect(formatMoney(3500, "USD", { showCode: true })).toBe("USD 35");
    expect(formatMoney(20000, "AED", { showCode: true })).toBe("AED 200");
    expect(formatMoney(20050, "AED", { showCode: true })).toBe("AED 200.50");
  });

  it("groups other currencies conventionally", () => {
    expect(formatMoney(123456789, "USD")).toBe("$1,234,567.89");
  });

  it("handles zero- and three-decimal currencies", () => {
    expect(formatMoney(1555, "JPY")).toBe("¥1,555");
    expect(formatMoney(3080, "KWD", { showCode: true })).toBe("KWD 3.080");
    expect(formatMoney(3000, "KWD", { showCode: true })).toBe("KWD 3");
    expect(formatMoney(1, "KWD", { showCode: true })).toBe("KWD 0.001");
  });

  it("signs negatives and rejects non-integers", () => {
    expect(formatMoney(-45000, "INR")).toBe("-₹450");
    expect(formatMoney(-45000, "INR", { showCode: true })).toBe("-INR 450");
    expect(() => formatMoney(10.5, "INR")).toThrow();
    expect(() => formatMoney(100, "XXX")).toThrow(/Unsupported/);
  });
});
