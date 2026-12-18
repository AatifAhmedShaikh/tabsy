import { describe, expect, it } from "vitest";
import { safeNextPath } from "./redirect";

describe("safeNextPath", () => {
  it("accepts plain relative paths", () => {
    expect(safeNextPath("/")).toBe("/");
    expect(safeNextPath("/groups/abc")).toBe("/groups/abc");
    expect(safeNextPath("/join/token123")).toBe("/join/token123");
    expect(safeNextPath("/groups/abc?tab=balances")).toBe(
      "/groups/abc?tab=balances",
    );
    expect(safeNextPath("/groups/abc#expenses")).toBe("/groups/abc#expenses");
    expect(safeNextPath("  /groups/abc  ")).toBe("/groups/abc");
  });

  it("rejects absolute and protocol-relative URLs", () => {
    expect(safeNextPath("https://evil.com")).toBeNull();
    expect(safeNextPath("http://evil.com/groups")).toBeNull();
    expect(safeNextPath("//evil.com")).toBeNull();
    expect(safeNextPath("///evil.com")).toBeNull();
    expect(safeNextPath("javascript:alert(1)")).toBeNull();
    expect(safeNextPath("groups/abc")).toBeNull();
  });

  it("rejects backslash and encoded bypasses", () => {
    expect(safeNextPath("/\\evil.com")).toBeNull();
    expect(safeNextPath("\\/evil.com")).toBeNull();
    expect(safeNextPath("/groups\\@evil.com")).toBeNull();
    expect(safeNextPath("/%2f%2fevil.com")).toBeNull();
    expect(safeNextPath("/%5cevil.com")).toBeNull();
    expect(safeNextPath("/%2Fevil.com")).toBeNull();
  });

  it("rejects empty, non-string and control-character input", () => {
    expect(safeNextPath("")).toBeNull();
    expect(safeNextPath("   ")).toBeNull();
    expect(safeNextPath(null)).toBeNull();
    expect(safeNextPath(undefined)).toBeNull();
    expect(safeNextPath(42)).toBeNull();
    expect(safeNextPath("/groups/\nabc")).toBeNull();
    expect(safeNextPath("/groups/%zz")).toBeNull();
  });
});
