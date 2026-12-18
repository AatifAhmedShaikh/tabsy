/**
 * UPI deep links.
 *
 * Tabsy never moves money. "Pay ₹450 via UPI" hands off to the payer's own
 * UPI app with the payee, amount and note prefilled; when they come back
 * we ask "Did you pay?" and only then record the settlement. Nothing here
 * claims, or can claim, that a payment succeeded.
 *
 * The VPA is the receiver's UPI ID. It is percent-encoded into the link
 * and must never be logged.
 */

// Local part: letters, digits, dot, underscore, hyphen (phone-number VPAs
// included). Handle: the PSP/bank suffix after @, letters then alphanumerics
// (okhdfcbank, paytm, ybl, upi, ...). Deliberately permissive about which
// handles exist — new PSPs appear, and the UPI app does the real check.
const VPA_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}@[A-Za-z][A-Za-z0-9]{1,63}$/;

export function validateVpa(vpa: string): boolean {
  return VPA_PATTERN.test(vpa.trim());
}

export interface UpiLinkInput {
  /** Receiver's UPI ID (VPA), e.g. "riya@okhdfcbank". */
  vpa: string;
  /** Receiver's display name, shown by the UPI app. */
  name: string;
  /** Amount in paise; must be positive. UPI is rupee-only. */
  amountMinor: number;
  /** Optional note, e.g. "Goa Trip". */
  note?: string;
}

/**
 * Build `upi://pay?pa=<vpa>&pn=<name>&am=<amount.00>&cu=INR&tn=<note>`.
 * The amount always carries exactly two decimals, as UPI apps expect.
 */
export function buildUpiLink({ vpa, name, amountMinor, note }: UpiLinkInput): string {
  const payee = vpa.trim();
  if (!validateVpa(payee)) {
    throw new Error("That UPI ID doesn't look right.");
  }
  const payeeName = name.trim();
  if (payeeName === "") {
    throw new Error("A name is needed for the UPI payment.");
  }
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new Error("Enter an amount above zero.");
  }

  const rupees = BigInt(amountMinor) / 100n;
  const paise = (BigInt(amountMinor) % 100n).toString().padStart(2, "0");
  const amount = `${rupees}.${paise}`;

  const params = [
    `pa=${encodeURIComponent(payee)}`,
    `pn=${encodeURIComponent(payeeName)}`,
    `am=${amount}`,
    "cu=INR",
  ];
  const trimmedNote = note?.trim();
  if (trimmedNote) {
    params.push(`tn=${encodeURIComponent(trimmedNote)}`);
  }
  return `upi://pay?${params.join("&")}`;
}
