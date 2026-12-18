import { describe, expect, it } from "vitest";
import { generateInviteToken, hashInviteToken } from "./invite";

describe("invite tokens", () => {
  it("generates 43-character base64url tokens (32 random bytes)", () => {
    for (let i = 0; i < 20; i++) {
      const token = generateInviteToken();
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
  });

  it("generates distinct tokens", () => {
    const tokens = new Set(Array.from({ length: 100 }, generateInviteToken));
    expect(tokens.size).toBe(100);
  });

  it("hashes to SHA-256 hex, deterministically", async () => {
    const token = generateInviteToken();
    const hash = await hashInviteToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashInviteToken(token)).toBe(hash);
    expect(await hashInviteToken(generateInviteToken())).not.toBe(hash);
  });

  it("matches the known SHA-256 of a fixed input", async () => {
    // SHA-256("abc"), the standard test vector.
    expect(await hashInviteToken("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("rejects an empty token", async () => {
    await expect(hashInviteToken("  ")).rejects.toThrow();
  });
});
