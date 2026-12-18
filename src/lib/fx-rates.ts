import { crossRate, formatRate, parseRate } from "./money/fx";

/**
 * Exchange-rate sources for the expense form, in priority order:
 *
 * 1. Live market rate — read from our own `fx_rates` table (USD-based
 *    rows written by the server-side refresh) via the Supabase client;
 *    see `cloudFetchLiveFxRate` in cloud.ts. Sent to the server as
 *    source "auto", which migration 0002 only accepts within 2% of the
 *    stored market rate, so this must be the stored rate itself, not an
 *    approximation of it.
 * 2. Indicative rate — the hardcoded table below, used only when the
 *    live fetch fails or has no row for a currency. It is sent as
 *    source "manual" (allowed within 25% of market) and labelled in the
 *    UI as an indicative rate the user should check. It must never be
 *    sent as "auto": it drifts from the stored market rate and the
 *    server would reject the expense.
 *
 * All rate maths here is exact BigInt/rational arithmetic via
 * money/fx.ts (`crossRate` divides two 10^14-scaled integers and rounds
 * half up to 14 decimal places, matching the server's numeric(30,14)).
 */

/**
 * Indicative fallback rates: units of INR per 1 unit of the currency.
 * Deliberately rough — a starting point the user is told to check, not
 * a market quote.
 */
export const INDICATIVE_INR_RATES: Record<string, string> = {
  INR: "1",
  USD: "88.40",
  EUR: "102.60",
  GBP: "118.90",
  AED: "24.07",
  SGD: "68.20",
  THB: "2.72",
  IDR: "0.0053",
  MYR: "21.30",
  JPY: "0.57",
  LKR: "0.29",
  NPR: "0.625",
  VND: "0.0034",
  AUD: "58.10",
  CAD: "63.40",
  CHF: "111.20",
  CNY: "12.40",
  HKD: "11.30",
  NZD: "51.60",
  KWD: "288.50",
  PKR: "0.31",
  BDT: "0.72",
};

/**
 * Indicative rate from `from` to `to` as an exact decimal string, via
 * the INR table: (INR per `from`) / (INR per `to`). Null if either
 * currency has no indicative value.
 */
export function indicativeRate(from: string, to: string): string | null {
  if (from === to) return "1";
  const fromInr = INDICATIVE_INR_RATES[from];
  const toInr = INDICATIVE_INR_RATES[to];
  if (!fromInr || !toInr) return null;
  // crossRate(usdToA, usdToB) = usdToB / usdToA, so the INR-per-unit
  // values go in swapped: we want fromInr / toInr.
  return crossRate(toInr, fromInr);
}

/**
 * Normalise a rate value coming back from PostgREST into a canonical
 * decimal string, or null if it isn't a usable positive rate.
 *
 * `numeric` columns arrive as JSON numbers unless cast to text in the
 * select (cloud.ts asks for `rate::text` first, so strings are the
 * normal path and stay exact). A number is rendered in shortest
 * round-trip form, with exponent notation ("3.4e-6", which parseRate
 * rightly rejects) expanded and excess places rounded half up to the
 * column's numeric(30,14) precision. The result is validated and
 * canonicalised through parseRate/formatRate either way.
 */
export function normalizeRateValue(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  let text: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    // Shortest round-trip rendering ("88.4", not toFixed's
    // "88.40000000000001"); exponent form is expanded at 14 places.
    text = String(value);
    if (text.includes("e") || text.includes("E")) {
      text = value.toFixed(14);
    } else if ((text.split(".")[1] ?? "").length > 14) {
      // More places than numeric(30,14) can hold: round half up to 14
      // exactly, on the decimal string, not through float arithmetic.
      const [whole, fraction] = text.split(".") as [string, string];
      const kept = fraction.slice(0, 14);
      const scaled =
        parseRate(`${whole}.${kept}`) + (fraction[14]! >= "5" ? 1n : 0n);
      return scaled === 0n ? null : formatRate(scaled);
    }
  } else {
    text = value.trim();
  }
  try {
    const scaled = parseRate(text);
    if (scaled === 0n) return null;
    return formatRate(scaled);
  } catch {
    return null;
  }
}

/**
 * Cross rate `from` → `to` from USD-based quotes: given USD→from and
 * USD→to, the rate is (USD→to) / (USD→from), computed exactly by
 * money/fx `crossRate`. USD itself needs no row (USD→USD is 1).
 * Returns null when either side is missing or unusable, so the caller
 * can fall back to the indicative table / manual entry.
 */
export function usdCrossRate(
  from: string,
  to: string,
  usdRates: Readonly<Record<string, string | number | null | undefined>>,
): string | null {
  if (from === to) return "1";
  const usdToFrom = from === "USD" ? "1" : normalizeRateValue(usdRates[from]);
  const usdToTo = to === "USD" ? "1" : normalizeRateValue(usdRates[to]);
  if (!usdToFrom || !usdToTo) return null;
  try {
    return crossRate(usdToFrom, usdToTo);
  } catch {
    return null;
  }
}

/**
 * Short display form of a rate ("22.65486725663717" → "22.6549",
 * "0.00340000000001" → "0.0034"). Display only — conversion always
 * uses the full-precision string. Six significant figures, trailing
 * zeros trimmed.
 */
export function formatRateForDisplay(rate: string): string {
  const value = Number(rate);
  if (!Number.isFinite(value) || value <= 0) return rate;
  const precise = value.toPrecision(6);
  if (precise.includes("e") || precise.includes("E")) {
    // Very small/large rates: fall back to a fixed rendering.
    const fixed = value.toFixed(14);
    return fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
  }
  return precise.includes(".") ? precise.replace(/\.?0+$/, "") : precise;
}
