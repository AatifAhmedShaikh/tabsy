import { getCurrency } from "./currencies";

/**
 * The one place money becomes text.
 *
 * Rules (spec 8.6):
 * - INR groups the Indian way (₹1,23,456.50) via the en-IN locale; other
 *   currencies use conventional western grouping.
 * - Minor units appear only when non-zero: "₹450", but "₹450.50".
 * - The symbol is used for an amount in its own currency. Callers pass
 *   `showCode` for foreign amounts, which then read "AED 200" — symbols
 *   like $ are ambiguous across countries, ISO codes are not.
 * - Zero-exponent currencies (JPY) never show a fraction; three-exponent
 *   currencies (KWD) show three places when the fraction is non-zero.
 *
 * The integer part is grouped by Intl from a BigInt, so no float ever
 * touches the value, however large.
 */

export interface FormatMoneyOptions {
  /** Prefix the ISO code ("AED 200") instead of the symbol ("د.إ200"). */
  showCode?: boolean;
}

const groupers = new Map<string, Intl.NumberFormat>();

function grouperFor(currencyCode: string): Intl.NumberFormat {
  const locale = currencyCode === "INR" ? "en-IN" : "en-US";
  let formatter = groupers.get(locale);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, { useGrouping: true });
    groupers.set(locale, formatter);
  }
  return formatter;
}

export function formatMoney(
  minor: number,
  currencyCode: string,
  opts: FormatMoneyOptions = {},
): string {
  const currency = getCurrency(currencyCode);
  if (!Number.isSafeInteger(minor)) {
    throw new Error("Amount must be a whole number of minor units.");
  }

  const negative = minor < 0;
  const abs = BigInt(negative ? -minor : minor);
  const scale = 10n ** BigInt(currency.exponent);
  const whole = abs / scale;
  const fraction = abs % scale;

  let digits = grouperFor(currency.code).format(whole);
  if (currency.exponent > 0 && fraction !== 0n) {
    digits += `.${fraction.toString().padStart(currency.exponent, "0")}`;
  }

  const prefix = opts.showCode ? `${currency.code} ` : currency.symbol;
  return `${negative ? "-" : ""}${prefix}${digits}`;
}
