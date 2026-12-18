import { describe, expect, it } from "vitest";
import { seedState } from "./seed";
import { parseStoredState, serializeState } from "./state-schema";
import { validateVpa } from "./upi";

describe("parseStoredState", () => {
  it("round-trips the versioned envelope", () => {
    const seed = seedState();
    expect(parseStoredState(serializeState(seed))).toEqual(seed);
  });

  it("accepts the legacy bare-state format when valid", () => {
    const seed = seedState();
    expect(parseStoredState(JSON.stringify(seed))).toEqual(seed);
  });

  it("rejects corrupt JSON", () => {
    expect(parseStoredState("{not json")).toBeNull();
  });

  it("rejects structurally wrong state", () => {
    expect(parseStoredState(JSON.stringify({ groups: "nope" }))).toBeNull();
    expect(
      parseStoredState(JSON.stringify({ version: 99, state: seedState() })),
    ).toBeNull();
  });

  it("rejects non-integer money", () => {
    const seed = seedState();
    seed.expenses[0]!.amountMinor = 100.5;
    expect(parseStoredState(serializeState(seed))).toBeNull();
  });
});

describe("seed data safety", () => {
  it("contains no UPI ID that could open a real payment", () => {
    const seed = seedState();
    const vpas = [
      seed.profile.upiId,
      ...seed.groups.flatMap((g) => g.members.map((m) => m.upiId ?? "")),
    ].filter(Boolean);
    expect(vpas.length).toBeGreaterThan(0);
    for (const vpa of vpas) expect(validateVpa(vpa)).toBe(false);
  });

  it("does not use a real person's name for the profile", () => {
    expect(seedState().profile.name).not.toBe("Aatif");
  });
});
