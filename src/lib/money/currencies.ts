/**
 * Currency metadata (ISO 4217).
 *
 * `exponent` is the number of decimal places between the major unit and the
 * minor unit we store amounts in: 2 for INR (paise), 0 for JPY (no minor
 * unit), 3 for KWD (fils). Every amount in Tabsy is an integer count of
 * minor units; the exponent is what makes that count meaningful.
 *
 * This is the client-side mirror of the `currencies` table: all 38 seeded
 * currencies, so every picker can offer everything the database accepts.
 * `getCurrency` throws on an unknown code rather than guessing an
 * exponent, because a wrong exponent silently corrupts money.
 */

export interface Currency {
  /** ISO 4217 alphabetic code, e.g. "INR". */
  code: string;
  /** English name, e.g. "Indian rupee". */
  name: string;
  /** Display symbol for amounts in this currency, e.g. "₹". */
  symbol: string;
  /** Decimal places in one major unit (minor units = major × 10^exponent). */
  exponent: number;
}

const list: Currency[] = [
  { code: "INR", name: "Indian rupee", symbol: "₹", exponent: 2 },
  { code: "USD", name: "US dollar", symbol: "$", exponent: 2 },
  { code: "EUR", name: "Euro", symbol: "€", exponent: 2 },
  { code: "GBP", name: "British pound", symbol: "£", exponent: 2 },
  { code: "AED", name: "UAE dirham", symbol: "د.إ", exponent: 2 },
  { code: "SGD", name: "Singapore dollar", symbol: "S$", exponent: 2 },
  { code: "THB", name: "Thai baht", symbol: "฿", exponent: 2 },
  { code: "IDR", name: "Indonesian rupiah", symbol: "Rp", exponent: 2 },
  { code: "MYR", name: "Malaysian ringgit", symbol: "RM", exponent: 2 },
  { code: "JPY", name: "Japanese yen", symbol: "¥", exponent: 0 },
  { code: "KWD", name: "Kuwaiti dinar", symbol: "د.ك", exponent: 3 },
  { code: "LKR", name: "Sri Lankan rupee", symbol: "Rs", exponent: 2 },
  { code: "NPR", name: "Nepalese rupee", symbol: "Rs", exponent: 2 },
  { code: "VND", name: "Vietnamese dong", symbol: "₫", exponent: 0 },
  { code: "AUD", name: "Australian dollar", symbol: "A$", exponent: 2 },
  { code: "CAD", name: "Canadian dollar", symbol: "C$", exponent: 2 },
  { code: "CHF", name: "Swiss franc", symbol: "CHF", exponent: 2 },
  { code: "CNY", name: "Chinese yuan", symbol: "CN¥", exponent: 2 },
  { code: "HKD", name: "Hong Kong dollar", symbol: "HK$", exponent: 2 },
  { code: "NZD", name: "New Zealand dollar", symbol: "NZ$", exponent: 2 },
  { code: "ZAR", name: "South African rand", symbol: "R", exponent: 2 },
  { code: "BRL", name: "Brazilian real", symbol: "R$", exponent: 2 },
  { code: "KRW", name: "South Korean won", symbol: "₩", exponent: 0 },
  { code: "PKR", name: "Pakistani rupee", symbol: "Rs", exponent: 2 },
  { code: "BDT", name: "Bangladeshi taka", symbol: "৳", exponent: 2 },
  { code: "SAR", name: "Saudi riyal", symbol: "ر.س", exponent: 2 },
  { code: "QAR", name: "Qatari riyal", symbol: "ر.ق", exponent: 2 },
  { code: "MVR", name: "Maldivian rufiyaa", symbol: "Rf", exponent: 2 },
  { code: "MXN", name: "Mexican peso", symbol: "Mex$", exponent: 2 },
  { code: "TRY", name: "Turkish lira", symbol: "₺", exponent: 2 },
  { code: "PLN", name: "Polish zloty", symbol: "zł", exponent: 2 },
  { code: "SEK", name: "Swedish krona", symbol: "kr", exponent: 2 },
  { code: "NOK", name: "Norwegian krone", symbol: "kr", exponent: 2 },
  { code: "DKK", name: "Danish krone", symbol: "kr", exponent: 2 },
  { code: "PHP", name: "Philippine peso", symbol: "₱", exponent: 2 },
  { code: "TWD", name: "New Taiwan dollar", symbol: "NT$", exponent: 2 },
  { code: "OMR", name: "Omani rial", symbol: "ر.ع.", exponent: 3 },
  { code: "BHD", name: "Bahraini dinar", symbol: "د.ب", exponent: 3 },
];

/** All supported currencies, keyed by ISO code. */
export const CURRENCIES: Readonly<Record<string, Currency>> = Object.freeze(
  Object.fromEntries(list.map((c) => [c.code, Object.freeze({ ...c })])),
);

/** Supported ISO codes, in declaration order (INR first). */
export const CURRENCY_CODES: readonly string[] = list.map((c) => c.code);

/**
 * Currencies shown first in the picker for an Indian group, after any the
 * group has used recently. Order is deliberate: the Gulf and South-East Asia
 * come before the majors people only meet on paper.
 */
export const POPULAR_FOR_INDIA: readonly string[] = [
  "USD",
  "EUR",
  "GBP",
  "AED",
  "SGD",
  "THB",
  "IDR",
  "MYR",
  "JPY",
  "LKR",
  "NPR",
];

/** Normalise a code the way callers might type it (" inr " → "INR"). */
export function normalizeCurrencyCode(code: string): string {
  return code.trim().toUpperCase();
}

export function isSupportedCurrency(code: string): boolean {
  return Object.prototype.hasOwnProperty.call(
    CURRENCIES,
    normalizeCurrencyCode(code),
  );
}

/** Look up a currency, or return undefined if we don't support it. */
export function tryGetCurrency(code: string): Currency | undefined {
  return CURRENCIES[normalizeCurrencyCode(code)];
}

/**
 * Look up a currency. Throws on an unknown code: money code must never
 * silently fall back to exponent 2 for a currency it doesn't know.
 */
export function getCurrency(code: string): Currency {
  const currency = tryGetCurrency(code);
  if (!currency) {
    throw new Error(`Unsupported currency: ${code}`);
  }
  return currency;
}
