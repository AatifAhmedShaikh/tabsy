"use client";

import {
  CURRENCIES,
  CURRENCY_CODES,
  POPULAR_FOR_INDIA,
} from "@/lib/money/currencies";

/**
 * Currency select offering every supported currency (all 38 the
 * database accepts), popular-for-India first. Native <select> so it
 * stays keyboard/screen-reader friendly and type-to-search works;
 * options carry code + name so typing "sar" or "riyal" finds it.
 */
export function CurrencyPicker({
  value,
  onChange,
  ariaLabel,
  id,
  className,
  preferred = [],
}: {
  value: string;
  onChange: (code: string) => void;
  ariaLabel: string;
  id?: string;
  className?: string;
  /** Codes pinned to the top (group currency, recently used). */
  preferred?: string[];
}) {
  const pinned = [...new Set([...preferred, ...POPULAR_FOR_INDIA])].filter(
    (code) => CURRENCIES[code],
  );
  const rest = CURRENCY_CODES.filter((code) => !pinned.includes(code));
  const option = (code: string) => (
    <option key={code} value={code}>
      {code} — {CURRENCIES[code]!.name}
    </option>
  );
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={ariaLabel}
      className={className}
    >
      <optgroup label="Popular">{pinned.map(option)}</optgroup>
      <optgroup label="All currencies">{rest.map(option)}</optgroup>
    </select>
  );
}
