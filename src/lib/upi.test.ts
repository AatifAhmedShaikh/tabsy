import { describe, expect, it } from "vitest";
import { buildUpiLink, validateVpa } from "./upi";

describe("validateVpa", () => {
  it("accepts ordinary UPI IDs", () => {
    for (const vpa of [
      "riya@okhdfcbank",
      "9876543210@paytm",
      "aman.sharma@okaxis",
      "kabir_99@ybl",
      "meera@upi",
    ]) {
      expect(validateVpa(vpa), vpa).toBe(true);
    }
  });

  it("rejects malformed UPI IDs", () => {
    for (const vpa of [
      "",
      "riya",
      "riya@",
      "@okhdfcbank",
      "riya sharma@okaxis",
      "riya@ok axis",
      "riya@@okaxis",
      "r@okaxis",
    ]) {
      expect(validateVpa(vpa), vpa).toBe(false);
    }
  });
});

describe("buildUpiLink", () => {
  it("builds a percent-encoded upi://pay link with two-decimal amount", () => {
    expect(
      buildUpiLink({
        vpa: "riya@okhdfcbank",
        name: "Riya Sharma",
        amountMinor: 45000,
        note: "Goa Trip",
      }),
    ).toBe(
      "upi://pay?pa=riya%40okhdfcbank&pn=Riya%20Sharma&am=450.00&cu=INR&tn=Goa%20Trip",
    );
  });

  it("formats paise exactly and omits an empty note", () => {
    expect(
      buildUpiLink({ vpa: "aman@paytm", name: "Aman", amountMinor: 45050 }),
    ).toContain("am=450.50");
    expect(
      buildUpiLink({ vpa: "aman@paytm", name: "Aman", amountMinor: 5 }),
    ).toContain("am=0.05");
    expect(
      buildUpiLink({ vpa: "aman@paytm", name: "Aman", amountMinor: 100, note: "  " }),
    ).not.toContain("tn=");
  });

  it("encodes special characters in name and note", () => {
    const link = buildUpiLink({
      vpa: "aman@paytm",
      name: "Aman & Kabir",
      amountMinor: 10000,
      note: "Flat 402: rent?",
    });
    expect(link).toContain("pn=Aman%20%26%20Kabir");
    expect(link).toContain("tn=Flat%20402%3A%20rent%3F");
  });

  it("rejects invalid VPAs and non-positive amounts", () => {
    expect(() =>
      buildUpiLink({ vpa: "not-a-vpa", name: "Aman", amountMinor: 100 }),
    ).toThrow(/UPI ID/);
    expect(() =>
      buildUpiLink({ vpa: "aman@paytm", name: "Aman", amountMinor: 0 }),
    ).toThrow(/above zero/);
    expect(() =>
      buildUpiLink({ vpa: "aman@paytm", name: " ", amountMinor: 100 }),
    ).toThrow();
  });
});
