import { describe, expect, it } from "vitest";
import {
  isReservedUsername,
  isValidUsername,
  normalizeUsername,
  usernameProblem,
} from "./username";

describe("normalizeUsername", () => {
  it("trims, drops leading @ and lowercases", () => {
    expect(normalizeUsername("  @Aatif_99 ")).toBe("aatif_99");
    expect(normalizeUsername("@@priya")).toBe("priya");
  });
});

describe("isValidUsername", () => {
  it("accepts 3-20 lowercase letters, numbers, underscores", () => {
    expect(isValidUsername("abc")).toBe(true);
    expect(isValidUsername("aatif_99")).toBe(true);
    expect(isValidUsername("a".repeat(20))).toBe(true);
    expect(isValidUsername("@MixedCase")).toBe(true);
  });

  it("rejects too short, too long and bad characters", () => {
    expect(isValidUsername("ab")).toBe(false);
    expect(isValidUsername("a".repeat(21))).toBe(false);
    expect(isValidUsername("has space")).toBe(false);
    expect(isValidUsername("has-dash")).toBe(false);
    expect(isValidUsername("has.dot")).toBe(false);
    expect(isValidUsername("emoji😀x")).toBe(false);
    expect(isValidUsername("")).toBe(false);
  });
});

describe("reserved usernames", () => {
  it("blocks impersonation and route names", () => {
    expect(isReservedUsername("admin")).toBe(true);
    expect(isReservedUsername("@Tabsy")).toBe(true);
    expect(isReservedUsername("deleted_user")).toBe(true);
    expect(isReservedUsername("aatif")).toBe(false);
  });
});

describe("usernameProblem", () => {
  it("returns null for a usable username", () => {
    expect(usernameProblem("priya_sharma")).toBeNull();
  });

  it("explains length, charset and reserved problems", () => {
    expect(usernameProblem("ab")).toMatch(/3-20/);
    expect(usernameProblem("a".repeat(21))).toMatch(/3-20/);
    expect(usernameProblem("bad-name")).toMatch(/lowercase/);
    expect(usernameProblem("support")).toMatch(/reserved/);
  });
});
