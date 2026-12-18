/**
 * Haptic feedback via the Vibration API.
 *
 * Support is patchy: Android Chrome vibrates, iOS Safari has no
 * Vibration API at all and simply never buzzes. Every call here is
 * feature-detected and silent on unsupported browsers — haptics are
 * an enhancement, never a requirement, and never an error.
 *
 * Two user-level brakes, both honoured on every call:
 * - the in-app setting (localStorage `tabsy-haptics`, default on,
 *   toggled in the You tab)
 * - `prefers-reduced-motion`, which turns haptics off entirely
 *
 * Keep usage sparing: major actions and state changes only, never
 * keystrokes, scrolling or slider drags.
 */

export type HapticPattern =
  | "tap"
  | "select"
  | "toggle"
  | "success"
  | "error"
  | "settle";

/** Vibration patterns in milliseconds: [buzz, pause, buzz, …]. */
export const HAPTIC_PATTERNS: Record<HapticPattern, number | number[]> = {
  /** Light touch: nav taps, preset taps, slider release. */
  tap: 10,
  /** Picking an option: split method, participant, currency, payer. */
  select: 15,
  /** A switch flipping: theme toggle, haptics toggle preview. */
  toggle: [10, 40, 10],
  /** Something saved: expense added, group created, link copied. */
  success: [15, 60, 15],
  /** Something failed: error toasts, delete/void. */
  error: [60, 50, 60],
  /** The ALL SQUARE moment: a group settling to zero. */
  settle: [20, 50, 20, 50, 45],
};

const STORAGE_KEY = "tabsy-haptics";

const listeners = new Set<() => void>();

/** True when this browser can vibrate at all (false on iOS Safari). */
export function hapticsSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.vibrate === "function"
  );
}

/** The user's stored preference. Default on; only "off" disables. */
export function hapticsEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    // Private mode / storage unavailable: default on for the session.
    return true;
  }
}

export function setHapticsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // Preference just won't persist; the toggle still works this session
    // via the change notification below.
  }
  for (const listener of listeners) listener();
}

/** Subscribe to setting changes (for useSyncExternalStore). */
export function subscribeHaptics(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

function reducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Fire a named haptic pattern. No-op when unsupported, disabled in
 * settings, or the user prefers reduced motion. Never throws.
 */
export function haptic(pattern: HapticPattern): void {
  try {
    if (!hapticsSupported() || !hapticsEnabled() || reducedMotion()) return;
    navigator.vibrate(HAPTIC_PATTERNS[pattern]);
  } catch {
    // Some browsers throw on vibrate without user activation; ignore.
  }
}
