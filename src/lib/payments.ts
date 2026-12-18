/**
 * Venmo and Cash App settlement links (US, USD only).
 *
 * Same rule as UPI (see upi.ts): Tabsy never moves money and never
 * claims a payment succeeded. These links hand off to the payer's own
 * Venmo / Cash App with the payee and amount prefilled; when they come
 * back we ask "Did you pay?" and only then record the settlement.
 *
 * Link formats (public, stable URL schemes both apps document for
 * sharing/payment requests):
 *   Venmo:    https://venmo.com/<username>?txn=pay&amount=<dollars.cents>&note=<note>
 *   Cash App: https://cash.app/$<cashtag>/<dollars.cents>
 * Cash App's scheme has no note parameter, so none is sent. Amounts
 * always carry exactly two decimals. Handles are validated before they
 * reach a URL and are never logged.
 *
 * Handles are stored canonically without their sigil: Venmo usernames
 * without "@", cashtags without "$". The normalisers accept the sigil
 * because that is how people copy them from the apps.
 */

// Venmo usernames: 5-16 chars of letters, digits, hyphen, underscore.
// Must start alphanumeric so a handle can never look like a path trick.
const VENMO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{4,15}$/;
// Cashtags: 1-20 chars of letters, digits, underscore (stored without $).
const CASHTAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_]{0,19}$/;

/** Canonical Venmo username (no @), or null if it can't be one. */
export function normalizeVenmoUsername(raw: string): string | null {
  const handle = raw.trim().replace(/^@/, "");
  return VENMO_PATTERN.test(handle) ? handle : null;
}

export function validateVenmoUsername(raw: string): boolean {
  return normalizeVenmoUsername(raw) !== null;
}

/** Canonical cashtag (no $), or null if it can't be one. */
export function normalizeCashAppTag(raw: string): string | null {
  const handle = raw.trim().replace(/^\$/, "");
  return CASHTAG_PATTERN.test(handle) ? handle : null;
}

export function validateCashAppTag(raw: string): boolean {
  return normalizeCashAppTag(raw) !== null;
}

/** Cents -> "dollars.cents" with exactly two decimals, no floats. */
function formatUsdAmount(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new Error("Enter an amount above zero.");
  }
  const dollars = BigInt(amountMinor) / 100n;
  const cents = (BigInt(amountMinor) % 100n).toString().padStart(2, "0");
  return `${dollars}.${cents}`;
}

// Venmo truncates long notes in its UI; cap ours well before that so
// the group name survives intact.
const VENMO_NOTE_MAX = 80;

export interface VenmoLinkInput {
  /** Receiver's Venmo username, with or without the leading @. */
  username: string;
  /** Amount in cents; must be positive. Venmo is USD-only here. */
  amountMinor: number;
  /** Optional note, e.g. "Ski Trip on Tabsy". */
  note?: string;
}

export function buildVenmoLink({ username, amountMinor, note }: VenmoLinkInput): string {
  const handle = normalizeVenmoUsername(username);
  if (!handle) {
    throw new Error("That Venmo username doesn't look right.");
  }
  const params = [`txn=pay`, `amount=${formatUsdAmount(amountMinor)}`];
  const trimmedNote = note?.trim().slice(0, VENMO_NOTE_MAX);
  if (trimmedNote) {
    params.push(`note=${encodeURIComponent(trimmedNote)}`);
  }
  return `https://venmo.com/${encodeURIComponent(handle)}?${params.join("&")}`;
}

export interface CashAppLinkInput {
  /** Receiver's cashtag, with or without the leading $. */
  cashtag: string;
  /** Amount in cents; must be positive. Cash App links are USD-only. */
  amountMinor: number;
}

export function buildCashAppLink({ cashtag, amountMinor }: CashAppLinkInput): string {
  const handle = normalizeCashAppTag(cashtag);
  if (!handle) {
    throw new Error("That $cashtag doesn't look right.");
  }
  return `https://cash.app/$${encodeURIComponent(handle)}/${formatUsdAmount(amountMinor)}`;
}
