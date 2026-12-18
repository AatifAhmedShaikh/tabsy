import type { TabsyState } from "./types";
import { parseStoredState, serializeState } from "./state-schema";

/**
 * Device-only mode: the user's own groups, stored only in this browser.
 * Separate storage key from the dev-demo seed state so the two can never
 * mix, and a persisted flag records the explicit "continue on this
 * device" choice. Nothing here is uploaded; signing in switches to the
 * account and leaves this data untouched until the user imports it.
 */
export const DEVICE_STATE_KEY = "tabsy-device-state-v1";
export const DEVICE_FLAG_KEY = "tabsy-device-mode";
const DEVICE_IMPORTED_KEY = "tabsy-device-imported-groups";

export function emptyDeviceState(): TabsyState {
  return {
    profile: { name: "", username: null, upiId: "", venmoUsername: "", cashAppTag: "", defaultCurrency: "INR", theme: "system" },
    groups: [],
    expenses: [],
    settlements: [],
    activity: [],
    lastGroupId: null,
  };
}

export function hasDeviceChoice(): boolean {
  try {
    return localStorage.getItem(DEVICE_FLAG_KEY) === "1";
  } catch {
    return false;
  }
}

/** Validated device state, or a fresh empty one. Corrupt data never loads. */
export function readDeviceState(): TabsyState {
  try {
    const raw = localStorage.getItem(DEVICE_STATE_KEY);
    if (raw) {
      const parsed = parseStoredState(raw);
      if (parsed) return parsed;
    }
  } catch {
    // storage unavailable; fall through to empty
  }
  return emptyDeviceState();
}

export function writeDeviceState(state: TabsyState): void {
  try {
    localStorage.setItem(DEVICE_STATE_KEY, serializeState(state));
  } catch {
    // storage full or unavailable; the app keeps working in memory
  }
}

/** Record the explicit choice and make sure a state payload exists. */
export function enterDeviceMode(): TabsyState {
  const state = readDeviceState();
  try {
    localStorage.setItem(DEVICE_FLAG_KEY, "1");
    if (!localStorage.getItem(DEVICE_STATE_KEY)) writeDeviceState(state);
  } catch {
    // storage unavailable; choice lasts for this session only
  }
  return state;
}

export function clearDeviceMode(): void {
  try {
    localStorage.removeItem(DEVICE_FLAG_KEY);
    localStorage.removeItem(DEVICE_STATE_KEY);
    localStorage.removeItem(DEVICE_IMPORTED_KEY);
  } catch {
    // ignore
  }
}

/** Device group ids already imported into an account (skip on re-import). */
export function readImportedDeviceGroups(): Set<string> {
  try {
    const raw = localStorage.getItem(DEVICE_IMPORTED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(
      Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [],
    );
  } catch {
    return new Set();
  }
}

export function markDeviceGroupsImported(ids: string[]): void {
  try {
    const merged = new Set([...readImportedDeviceGroups(), ...ids]);
    localStorage.setItem(DEVICE_IMPORTED_KEY, JSON.stringify([...merged]));
  } catch {
    // ignore
  }
}

/** Device groups not yet imported into an account. */
export function pendingDeviceGroups(): TabsyState["groups"] {
  const imported = readImportedDeviceGroups();
  return readDeviceState().groups.filter((g) => !imported.has(g.id));
}
