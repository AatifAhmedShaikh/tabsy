/**
 * Indicative rates used until the Supabase fx_rates table is connected.
 * Values are units of INR per 1 unit of the currency. The production path
 * reads rates from our own database (see docs/ARCHITECTURE.md); the browser
 * never fetches a third-party rate API directly.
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

/** Rate from `from` to `to` as a decimal string, via INR. Null if unknown. */
export function indicativeRate(from: string, to: string): string | null {
  if (from === to) return "1";
  const fromInr = INDICATIVE_INR_RATES[from];
  const toInr = INDICATIVE_INR_RATES[to];
  if (!fromInr || !toInr) return null;
  const rate = Number(fromInr) / Number(toInr);
  return rate.toPrecision(10).replace(/\.?0+$/, "");
}
