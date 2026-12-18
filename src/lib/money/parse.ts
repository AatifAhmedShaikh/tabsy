import { getCurrency } from "./currencies";

/**
 * Parsing user-typed amounts into integer minor units.
 *
 * Contract: `parseMoneyInput` either returns an exact integer count of
 * minor units or throws an `Error` whose message is safe to show the user.
 * It never returns null and never rounds: "10.005" in INR is rejected, not
 * quietly turned into 1000 or 1001 paise, because the person typing it
 * meant something specific and we should ask rather than guess.
 *
 * No floats anywhere: the string is split on the decimal point and the two
 * halves are combined with BigInt, then checked against the safe-integer
 * range before coming back as a number.
 */

/** Largest expense Tabsy accepts, in major units of the group currency. */
export const MAX_AMOUNT_MAJOR = 10_000_000;

/** The cap above expressed in minor units for a given currency. */
export function maxAmountMinor(currencyCode: string): number {
  const { exponent } = getCurrency(currencyCode);
  return MAX_AMOUNT_MAJOR * 10 ** exponent;
}

export function parseMoneyInput(input: string, currencyCode: string): number {
  const currency = getCurrency(currencyCode);
  const raw = input.trim();

  if (raw === "") {
    throw new Error("Enter an amount.");
  }
  if (raw.startsWith("-") || raw.startsWith("+")) {
    throw new Error("Enter an amount above zero.");
  }

  // People paste grouped amounts ("1,840", "1,23,456"). Commas carry no
  // value, so drop them; anything else non-numeric is rejected below.
  const cleaned = raw.replace(/,/g, "");

  const match = /^(\d*)(?:\.(\d*))?$/.exec(cleaned);
  if (!match || (match[1] === "" && (match[2] ?? "") === "")) {
    throw new Error("That doesn't look like an amount. Use numbers only.");
  }

  const whole = match[1] === "" ? "0" : (match[1] as string);
  const fraction = match[2] ?? "";

  if (fraction.length > currency.exponent) {
    throw new Error(
      currency.exponent === 0
        ? `${currency.code} doesn't use decimals. Enter a whole amount.`
        : `Use at most ${currency.exponent} decimal places for ${currency.code}.`,
    );
  }

  const scale = 10n ** BigInt(currency.exponent);
  const fractionPadded = fraction.padEnd(currency.exponent, "0");
  const minor =
    BigInt(whole) * scale +
    (fractionPadded === "" ? 0n : BigInt(fractionPadded));

  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("That amount is too large.");
  }
  return Number(minor);
}

/**
 * Render minor units back into a plain decimal string for an input field:
 * 45050 INR → "450.50", 45000 INR → "450", 1555 JPY → "1555",
 * 1200 KWD → "1.200" (fraction kept at full precision so editing shows
 * exactly what is stored). No grouping, no symbol.
 */
export function formatMinorForInput(
  minor: number,
  currencyCode: string,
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

  let out = whole.toString();
  if (currency.exponent > 0 && fraction !== 0n) {
    out += `.${fraction.toString().padStart(currency.exponent, "0")}`;
  }
  return negative ? `-${out}` : out;
}
