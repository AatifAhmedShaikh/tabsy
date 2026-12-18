import { getCurrency, normalizeCurrencyCode } from "./money/currencies";
import { convertMinor } from "./money/fx";

/**
 * Cross-currency netting between "you" and one person across groups.
 *
 * The same person can owe you in one group (say a Goa trip in INR) while
 * you owe them in another (a Dubai trip in AED). Settling both legs in
 * full moves money twice; economically only the difference needs to move.
 * This module computes that difference in a chosen base currency and
 * produces a guided set of steps to record it.
 *
 * Money rules, as everywhere in Tabsy: integer minor units only, never
 * floats. Conversion goes through `convertMinor`, which parses the
 * decimal-string rate into an exact BigInt rational and adjusts for the
 * currency exponents. We convert the absolute value and re-apply the
 * sign, so rounding is half away from zero.
 *
 * The guided model is a single net payment plus offset records:
 *
 * - `steps[0]` (only when there are opposite directions and a non-zero
 *   net) is the one real cash payment: `|netBaseMinor|` in the base
 *   currency, in the direction the net sign dictates. It is an
 *   instruction, NOT a ledger entry: recording it as a settlement in its
 *   anchor group as well as the offset records below would double-count.
 *   Its `groupId`/`groupName` name the anchor group (the largest
 *   converted balance on the side that receives the net payment) purely
 *   so the UI has a group to point at.
 * - The remaining steps are the actual per-group ledger entries: one
 *   settlement record per group for that group's full balance, in the
 *   group's own currency and direction, noted as settled by offset.
 *   Recorded together they zero every (convertible) group balance, and
 *   their converted total equals the single cash payment, so the books
 *   and the cash agree.
 * - When the net is exactly zero there is no cash step at all: the offset
 *   records alone zero every group and no money moves.
 * - When every balance points the same way there is nothing to net:
 *   `hasOppositeDirections` is false and the steps are simply the full
 *   settlement of each group in its own currency.
 *
 * Missing rates: a currency with no usable rate (absent, malformed, or
 * zero/negative) cannot be converted, so it is excluded from
 * `netBaseMinor`, listed in `missingRates`, and kept in `legs` with
 * `convertedBaseMinor: 0` so the UI can still show it. Its step is a
 * full settlement in its own currency, appended after the netted steps:
 * it must be settled separately, never silently offset. If opposite
 * directions exist only because of an unconvertible leg, no net payment
 * is suggested for the convertible legs either; everything settles in
 * full, per group.
 *
 * Zero balances are dropped entirely: there is nothing to settle.
 * Unsupported currency codes throw (via `getCurrency`) rather than
 * guessing an exponent. Duplicate entries for the same group are kept as
 * separate legs; callers are expected to pass one balance per group.
 */

export interface PersonGroupBalance {
  groupId: string;
  groupName: string;
  currency: string;
  /** Positive = person owes you, negative = you owe person, minor units of `currency`. */
  amountMinor: number;
}

export type NettingDirection = "person_pays_you" | "you_pay_person";

export interface NettedLeg {
  groupId: string;
  groupName: string;
  currency: string;
  /** Absolute balance in the group's currency, minor units (always > 0). */
  amountMinor: number;
  /**
   * Signed balance converted to base-currency minor units: positive =
   * person owes you. The convertible legs sum exactly to `netBaseMinor`.
   * Legs without a usable rate carry 0 here and are excluded from the net.
   */
  convertedBaseMinor: number;
  direction: NettingDirection;
}

export interface NettedStep {
  groupId: string;
  groupName: string;
  currency: string;
  /** Absolute amount to pay/record, minor units of `currency` (always > 0). */
  amountMinor: number;
  direction: NettingDirection;
  note: string;
}

export interface NettedSuggestion {
  baseCurrency: string;
  /** Net in base-currency minor units. Positive = person owes you overall. */
  netBaseMinor: number;
  legs: NettedLeg[];
  /**
   * Guided settlement steps. With opposite directions: one net cash
   * payment (absent when the net is zero) followed by a full-amount
   * offset record per group. With a single direction: a full settlement
   * per group. Groups without a rate always settle in full, separately.
   */
  steps: NettedStep[];
  /** True when non-zero balances point both ways (including unconvertible ones). */
  hasOppositeDirections: boolean;
  /** Currencies (normalised codes, first-seen order) with no usable rate to base. */
  missingRates: string[];
}

interface PreparedLeg extends NettedLeg {
  convertible: boolean;
}

function directionOf(amountMinor: number): NettingDirection {
  return amountMinor > 0 ? "person_pays_you" : "you_pay_person";
}

/**
 * Convert a signed minor amount to base minor units, or return null when
 * the rate is missing/unusable. Same-currency conversion is implicitly
 * rate 1, whatever `ratesToBase` claims.
 */
function convertToBase(
  amountMinor: number,
  currency: string,
  ratesToBase: Record<string, string>,
  baseCurrency: string,
): number | null {
  if (currency === baseCurrency) return amountMinor;
  const rate = ratesToBase[currency];
  if (rate === undefined) return null;
  try {
    const convertedAbs = convertMinor(
      Math.abs(amountMinor),
      rate,
      currency,
      baseCurrency,
    );
    return amountMinor < 0 ? -convertedAbs : convertedAbs;
  } catch {
    // Malformed or zero rate: treat exactly like a missing rate. The
    // caller surfaces it via `missingRates` instead of crashing a screen
    // over one bad quote. (Unsupported currencies throw earlier, in
    // `getCurrency`, and never reach here.)
    return null;
  }
}

export function netAcrossCurrencies(
  balances: PersonGroupBalance[],
  ratesToBase: Record<string, string>,
  baseCurrency: string,
): NettedSuggestion {
  const base = normalizeCurrencyCode(baseCurrency);
  getCurrency(base); // throws on an unsupported base currency

  // Normalise rate keys once so "aed" and "AED" both work.
  const rates: Record<string, string> = {};
  for (const [code, rate] of Object.entries(ratesToBase)) {
    rates[normalizeCurrencyCode(code)] = rate;
  }

  const prepared: PreparedLeg[] = [];
  const missingRates: string[] = [];
  for (const balance of balances) {
    if (!Number.isSafeInteger(balance.amountMinor)) {
      throw new Error("Balance must be a whole number of minor units.");
    }
    if (balance.amountMinor === 0) continue;
    const currency = normalizeCurrencyCode(balance.currency);
    getCurrency(currency); // throws on an unsupported currency
    const converted = convertToBase(balance.amountMinor, currency, rates, base);
    if (converted === null && !missingRates.includes(currency)) {
      missingRates.push(currency);
    }
    prepared.push({
      groupId: balance.groupId,
      groupName: balance.groupName,
      currency,
      amountMinor: Math.abs(balance.amountMinor),
      convertedBaseMinor: converted ?? 0,
      direction: directionOf(balance.amountMinor),
      convertible: converted !== null,
    });
  }

  const convertible = prepared.filter((leg) => leg.convertible);
  const unconvertible = prepared.filter((leg) => !leg.convertible);

  let netBaseMinor = 0;
  for (const leg of convertible) {
    netBaseMinor += leg.convertedBaseMinor;
    if (!Number.isSafeInteger(netBaseMinor)) {
      throw new Error("That netted amount is too large.");
    }
  }

  const hasPositive = prepared.some((leg) => leg.direction === "person_pays_you");
  const hasNegative = prepared.some((leg) => leg.direction === "you_pay_person");
  const hasOppositeDirections = hasPositive && hasNegative;

  const convertibleOpposite =
    convertible.some((leg) => leg.direction === "person_pays_you") &&
    convertible.some((leg) => leg.direction === "you_pay_person");

  const fullStep = (leg: PreparedLeg, note: string): NettedStep => ({
    groupId: leg.groupId,
    groupName: leg.groupName,
    currency: leg.currency,
    amountMinor: leg.amountMinor,
    direction: leg.direction,
    note,
  });

  const steps: NettedStep[] = [];

  if (convertibleOpposite) {
    if (netBaseMinor !== 0) {
      // Anchor: largest converted balance on the side receiving the net
      // payment (positive legs when the person owes you overall, negative
      // legs when you owe them). Ties keep input order.
      const receiving = convertible.filter((leg) =>
        netBaseMinor > 0
          ? leg.convertedBaseMinor > 0
          : leg.convertedBaseMinor < 0,
      );
      const anchor = receiving.reduce((best, leg) =>
        Math.abs(leg.convertedBaseMinor) > Math.abs(best.convertedBaseMinor)
          ? leg
          : best,
      );
      steps.push({
        groupId: anchor.groupId,
        groupName: anchor.groupName,
        currency: base,
        amountMinor: Math.abs(netBaseMinor),
        direction: directionOf(netBaseMinor),
        note:
          `One net payment in ${base}. Do not record this payment ` +
          `separately: record the offset settlements below in each ` +
          `group instead; together they add up to this amount.`,
      });
    }
    for (const leg of convertible) {
      steps.push(
        fullStep(
          leg,
          netBaseMinor === 0
            ? "Record as settled by offset: the balances cancel out, so no payment is needed."
            : "Record as settled by offset: covered by the net payment.",
        ),
      );
    }
  } else {
    for (const leg of convertible) {
      steps.push(fullStep(leg, "Settle this group in full."));
    }
  }

  for (const leg of unconvertible) {
    steps.push(
      fullStep(
        leg,
        `No exchange rate for ${leg.currency} to ${base}: settle this group separately in ${leg.currency}.`,
      ),
    );
  }

  return {
    baseCurrency: base,
    netBaseMinor,
    legs: prepared.map((leg) => ({
      groupId: leg.groupId,
      groupName: leg.groupName,
      currency: leg.currency,
      amountMinor: leg.amountMinor,
      convertedBaseMinor: leg.convertedBaseMinor,
      direction: leg.direction,
    })),
    steps,
    hasOppositeDirections,
    missingRates,
  };
}
