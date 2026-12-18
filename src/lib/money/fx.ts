import { getCurrency } from "./currencies";

/**
 * Currency conversion, exactly.
 *
 * A group settles in one currency. An expense entered in another currency
 * is converted once, at entry, with the rate snapshotted on the row;
 * history never re-prices. The conversion is:
 *
 *   converted = round_half_up(original × rate × 10^(groupExp − originalExp))
 *
 * computed in exact integer arithmetic. Rates are decimal strings scaled
 * by 10^14 (tiny-value currencies like VND need the places: 1 VND is about
 * ₹0.0034, and a rate stored to 6 places would mangle it). With
 * rateScaled = rate × 10^14:
 *
 *   n = original × rateScaled × 10^max(0, ge − oe)
 *   d = 10^14 × 10^max(0, oe − ge)
 *   converted = (2n + d) / (2d)        (integer division = round half up)
 *
 * The Postgres RPC implements the identical rule with `numeric` and
 * `floor(x + 0.5)` and requires an exact match, so a tampered or buggy
 * client cannot write a wrong ledger amount. Shared fixtures in the tests
 * pin the two implementations to the same answers.
 */

export const RATE_SCALE_DECIMALS = 14;
const RATE_SCALE = 10n ** BigInt(RATE_SCALE_DECIMALS);

/**
 * Parse a decimal rate string into a BigInt scaled by 10^14.
 * Accepts up to 14 decimal places (stored market rates); user-typed rates
 * are limited to 6 by the UI. Throws on anything that isn't a plain
 * non-negative decimal — no exponent notation, no signs, no commas.
 */
export function parseRate(rate: string): bigint {
  const raw = rate.trim();
  const match = /^(\d*)(?:\.(\d*))?$/.exec(raw);
  if (!match || (match[1] === "" && (match[2] ?? "") === "")) {
    throw new Error("That doesn't look like an exchange rate.");
  }
  const whole = match[1] === "" ? "0" : (match[1] as string);
  const fraction = match[2] ?? "";
  if (fraction.length > RATE_SCALE_DECIMALS) {
    throw new Error(
      `Exchange rates can have at most ${RATE_SCALE_DECIMALS} decimal places.`,
    );
  }
  return (
    BigInt(whole) * RATE_SCALE +
    BigInt(fraction.padEnd(RATE_SCALE_DECIMALS, "0") || "0")
  );
}

/** Render a scaled rate back to a decimal string, trailing zeros trimmed. */
export function formatRate(scaled: bigint): string {
  if (scaled < 0n) throw new Error("Exchange rate cannot be negative.");
  const whole = scaled / RATE_SCALE;
  const fraction = (scaled % RATE_SCALE)
    .toString()
    .padStart(RATE_SCALE_DECIMALS, "0")
    .replace(/0+$/, "");
  return fraction === "" ? whole.toString() : `${whole}.${fraction}`;
}

/**
 * Convert minor units between currencies at a decimal-string rate
 * (1 unit of original = `rate` units of group currency). Rounds half up.
 * Same-currency expenses pass rate "1" and come back unchanged.
 */
export function convertMinor(
  originalMinor: number,
  rateDecimalString: string,
  originalCurrency: string,
  groupCurrency: string,
): number {
  if (!Number.isSafeInteger(originalMinor) || originalMinor < 0) {
    throw new Error("Amount must be a non-negative whole number of minor units.");
  }
  const oe = getCurrency(originalCurrency).exponent;
  const ge = getCurrency(groupCurrency).exponent;

  const rateScaled = parseRate(rateDecimalString);
  if (rateScaled === 0n) {
    throw new Error("Enter an exchange rate above zero.");
  }

  const n =
    BigInt(originalMinor) *
    rateScaled *
    10n ** BigInt(Math.max(0, ge - oe));
  const d = RATE_SCALE * 10n ** BigInt(Math.max(0, oe - ge));
  const converted = (2n * n + d) / (2n * d);

  if (converted > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("That converted amount is too large.");
  }
  return Number(converted);
}

/**
 * Cross rate from USD-based quotes: given USD→A and USD→B, the A→B rate is
 * (USD→B) / (USD→A). Computed in exact decimal to 14 places, rounded half
 * up, returned as a decimal string. Inputs may be strings (preferred —
 * exact) or numbers (provider JSON, already approximate).
 */
export function crossRate(
  usdToA: string | number,
  usdToB: string | number,
): string {
  const a = parseRate(String(usdToA));
  const b = parseRate(String(usdToB));
  if (a === 0n || b === 0n) {
    throw new Error("Exchange rates must be above zero.");
  }
  // (b / a) scaled by 10^14, rounded half up: floor((2·b·10^14 + a) / 2a).
  const scaled = (2n * b * RATE_SCALE + a) / (2n * a);
  if (scaled === 0n) {
    throw new Error("That exchange rate is too small to represent.");
  }
  return formatRate(scaled);
}

/** The inverse of a rate (A→B becomes B→A), to 14 decimal places. */
export function inverseRate(rateDecimalString: string): string {
  return crossRate(rateDecimalString, "1");
}

/**
 * Sanity bounds for a rate, enforced again server-side. Without a market
 * reference: strictly positive and within [10^-12, 10^9] — wide enough for
 * VND→INR at one end and INR→VND at the other, narrow enough to catch a
 * slipped decimal point on a typed rate. With a market rate: within a
 * factor of 10 of it. (A gentler 20% deviation only warns; see below.)
 */
export function isRateSane(
  rate: string | number,
  marketRate?: string | number,
): boolean {
  let scaled: bigint;
  try {
    scaled = parseRate(String(rate));
  } catch {
    return false;
  }
  if (scaled === 0n) return false;
  // 10^-12 scaled = 100; 10^9 scaled = 10^23.
  if (scaled < 100n || scaled > 10n ** 23n) return false;

  if (marketRate !== undefined) {
    let market: bigint;
    try {
      market = parseRate(String(marketRate));
    } catch {
      return false;
    }
    if (market === 0n) return false;
    if (scaled > market * 10n || scaled * 10n < market) return false;
  }
  return true;
}

/**
 * True when a manual rate differs from the market rate by more than
 * `thresholdPercent` (default 20). The UI warns but does not block: the
 * cash rate at a money changer really can be that far off.
 */
export function rateDiffersFromMarket(
  rate: string | number,
  marketRate: string | number,
  thresholdPercent = 20,
): boolean {
  const scaled = parseRate(String(rate));
  const market = parseRate(String(marketRate));
  if (market === 0n) return true;
  const diff = scaled > market ? scaled - market : market - scaled;
  // diff / market > threshold / 100, cross-multiplied to stay exact.
  return diff * 100n > BigInt(thresholdPercent) * market;
}
