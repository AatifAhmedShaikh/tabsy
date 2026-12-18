import { describe, expect, it } from "vitest";
import { contactKey, duplicateName, normalizePhone, parsePastedContacts, sortContacts, type SyncedContact } from "./contacts";

describe("contactKey", () => {
  it("normalises case and whitespace", () => {
    expect(contactKey("  Priya   Sharma ")).toBe("priya sharma");
  });
});

describe("duplicateName", () => {
  it("catches normalised duplicates", () => {
    expect(duplicateName(["Priya Sharma", "Kabir"], "  priya   sharma ")).toBe("Priya Sharma");
    expect(duplicateName(["Kabir"], "KABIR")).toBe("Kabir");
  });
  it("allows surname-initial disambiguation and new names", () => {
    expect(duplicateName(["Priya"], "Priya S")).toBeNull();
    expect(duplicateName(["Priya"], "Meera")).toBeNull();
    expect(duplicateName(["Priya"], "  ")).toBeNull();
  });
});

describe("normalizePhone", () => {
  it("adds the Indian country code to a bare mobile", () => {
    expect(normalizePhone("98765 43210")).toBe("919876543210");
    expect(normalizePhone("09876543210")).toBe("919876543210");
  });
  it("keeps full international numbers", () => {
    expect(normalizePhone("+91 98765 43210")).toBe("919876543210");
    expect(normalizePhone("+1 (415) 555-0132")).toBe("14155550132");
  });
  it("rejects junk", () => {
    expect(normalizePhone("12345")).toBeUndefined();
    expect(normalizePhone("")).toBeUndefined();
  });
});

describe("parsePastedContacts", () => {
  it("splits commas and newlines", () => {
    expect(parsePastedContacts("Priya, Kabir\nMeera; Arjun")).toEqual([
      { name: "Priya", phone: undefined },
      { name: "Kabir", phone: undefined },
      { name: "Meera", phone: undefined },
      { name: "Arjun", phone: undefined },
    ]);
  });
  it("extracts a trailing phone number", () => {
    expect(parsePastedContacts("Priya Sharma 98765 43210\nKabir +91 98111 22222")).toEqual([
      { name: "Priya Sharma", phone: "919876543210" },
      { name: "Kabir", phone: "919811122222" },
    ]);
  });
  it("dedupes and drops pure numbers", () => {
    expect(parsePastedContacts("Priya, priya, 9876543210")).toEqual([
      { name: "Priya", phone: undefined },
    ]);
  });
});

describe("sortContacts", () => {
  const base: SyncedContact = { key: "a", name: "A", source: "manual", addedAt: "2026-01-01" };
  it("puts recently used first", () => {
    const sorted = sortContacts([
      { ...base, key: "old", name: "Old", addedAt: "2026-01-02" },
      { ...base, key: "used", name: "Used", lastUsedAt: "2026-02-01" },
    ]);
    expect(sorted[0]?.key).toBe("used");
  });
});
