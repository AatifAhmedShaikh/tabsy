import { describe, expect, it } from "vitest";
import {
  buildCashAppLink,
  buildVenmoLink,
  normalizeCashAppTag,
  normalizeVenmoUsername,
  validateCashAppTag,
  validateVenmoUsername,
} from "./payments";

describe("validateVenmoUsername", () => {
  it("accepts ordinary Venmo usernames, with or without @", () => {
    for (const name of ["riya-sharma", "@kabir_99", "AmanVerma", "meera99", "a".repeat(16)]) {
      expect(validateVenmoUsername(name), name).toBe(true);
    }
  });

  it("rejects malformed Venmo usernames", () => {
    for (const name of [
      "",
      "@",
      "riya", // too short (<5)
      "a".repeat(17), // too long (>16)
      "riya sharma",
      "riya.sharma", // dots are not allowed
      "-riya-sharma",
      "_riya-sharma",
      "riya/sharma",
      "riya?txn=pay",
    ]) {
      expect(validateVenmoUsername(name), name).toBe(false);
    }
  });

  it("normalises by trimming and stripping the @", () => {
    expect(normalizeVenmoUsername("  @Riya-Sharma ")).toBe("Riya-Sharma");
    expect(normalizeVenmoUsername("nope!")).toBeNull();
  });
});

describe("validateCashAppTag", () => {
  it("accepts ordinary cashtags, with or without $", () => {
    for (const tag of ["$RiyaSharma", "kabir_99", "A1", "x", "a".repeat(20)]) {
      expect(validateCashAppTag(tag), tag).toBe(true);
    }
  });

  it("rejects malformed cashtags", () => {
    for (const tag of [
      "",
      "$",
      "a".repeat(21), // too long (>20)
      "riya sharma",
      "riya-sharma", // hyphens are not allowed
      "_riya",
      "riya/sharma",
      "$$riya",
    ]) {
      expect(validateCashAppTag(tag), tag).toBe(false);
    }
  });

  it("normalises by trimming and stripping the $", () => {
    expect(normalizeCashAppTag("  $RiyaSharma ")).toBe("RiyaSharma");
    expect(normalizeCashAppTag("nope!")).toBeNull();
  });
});

describe("buildVenmoLink", () => {
  it("builds a pay link with two-decimal amount and encoded note", () => {
    expect(
      buildVenmoLink({ username: "@riya-sharma", amountMinor: 45050, note: "Ski Trip on Tabsy" }),
    ).toBe("https://venmo.com/riya-sharma?txn=pay&amount=450.50&note=Ski%20Trip%20on%20Tabsy");
  });

  it("omits an empty note and pads cents", () => {
    expect(buildVenmoLink({ username: "kabir_99", amountMinor: 700 })).toBe(
      "https://venmo.com/kabir_99?txn=pay&amount=7.00",
    );
    expect(buildVenmoLink({ username: "kabir_99", amountMinor: 5, note: "  " })).toBe(
      "https://venmo.com/kabir_99?txn=pay&amount=0.05",
    );
  });

  it("caps the note length", () => {
    const link = buildVenmoLink({ username: "kabir_99", amountMinor: 100, note: "x".repeat(200) });
    expect(link).toContain(`note=${"x".repeat(80)}`);
    expect(link).not.toContain("x".repeat(81));
  });

  it("rejects invalid handles and amounts", () => {
    expect(() => buildVenmoLink({ username: "no", amountMinor: 100 })).toThrow();
    expect(() => buildVenmoLink({ username: "kabir_99", amountMinor: 0 })).toThrow();
    expect(() => buildVenmoLink({ username: "kabir_99", amountMinor: -100 })).toThrow();
    expect(() => buildVenmoLink({ username: "kabir_99", amountMinor: 10.5 })).toThrow();
  });
});

describe("buildCashAppLink", () => {
  it("builds a payment link with two-decimal amount", () => {
    expect(buildCashAppLink({ cashtag: "$RiyaSharma", amountMinor: 45050 })).toBe(
      "https://cash.app/$RiyaSharma/450.50",
    );
    expect(buildCashAppLink({ cashtag: "kabir_99", amountMinor: 700 })).toBe(
      "https://cash.app/$kabir_99/7.00",
    );
    expect(buildCashAppLink({ cashtag: "kabir_99", amountMinor: 5 })).toBe(
      "https://cash.app/$kabir_99/0.05",
    );
  });

  it("rejects invalid handles and amounts", () => {
    expect(() => buildCashAppLink({ cashtag: "$bad-tag", amountMinor: 100 })).toThrow();
    expect(() => buildCashAppLink({ cashtag: "kabir_99", amountMinor: 0 })).toThrow();
    expect(() => buildCashAppLink({ cashtag: "kabir_99", amountMinor: -100 })).toThrow();
    expect(() => buildCashAppLink({ cashtag: "kabir_99", amountMinor: 10.5 })).toThrow();
  });
});
