import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HAPTIC_PATTERNS,
  haptic,
  hapticsEnabled,
  hapticsSupported,
  setHapticsEnabled,
} from "./haptics";

function stubBrowser({
  vibrate = vi.fn(() => true),
  stored = null as string | null,
  reducedMotion = false,
} = {}) {
  const store = new Map<string, string>();
  if (stored !== null) store.set("tabsy-haptics", stored);
  vi.stubGlobal("navigator", { vibrate });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  });
  vi.stubGlobal("window", {
    matchMedia: (query: string) => ({
      matches: reducedMotion && query.includes("prefers-reduced-motion"),
    }),
  });
  return { vibrate, store };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("haptics", () => {
  it("fires the named pattern when supported and enabled", () => {
    const { vibrate } = stubBrowser();
    haptic("success");
    expect(vibrate).toHaveBeenCalledWith(HAPTIC_PATTERNS.success);
    haptic("tap");
    expect(vibrate).toHaveBeenCalledWith(10);
  });

  it("defaults to enabled and persists the off setting", () => {
    const { vibrate, store } = stubBrowser();
    expect(hapticsEnabled()).toBe(true);
    setHapticsEnabled(false);
    expect(store.get("tabsy-haptics")).toBe("off");
    expect(hapticsEnabled()).toBe(false);
    haptic("tap");
    expect(vibrate).not.toHaveBeenCalled();
    setHapticsEnabled(true);
    expect(hapticsEnabled()).toBe(true);
  });

  it("stays silent under prefers-reduced-motion", () => {
    const { vibrate } = stubBrowser({ reducedMotion: true });
    haptic("settle");
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("degrades silently without the Vibration API (iOS Safari)", () => {
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    expect(hapticsSupported()).toBe(false);
    expect(() => haptic("error")).not.toThrow();
  });

  it("never throws when vibrate itself throws", () => {
    stubBrowser({
      vibrate: vi.fn(() => {
        throw new Error("no user activation");
      }),
    });
    expect(() => haptic("tap")).not.toThrow();
  });
});
