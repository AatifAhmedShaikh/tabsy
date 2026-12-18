"use client";

import { useMemo, useState } from "react";
import { ArrowRight, Check, RotateCcw, Smartphone } from "lucide-react";
import { splitEqual } from "@/lib/money/split";
import { convertMinor } from "@/lib/money/fx";
import { formatMoney } from "@/lib/money/format";
import { indicativeRate } from "@/lib/fx-rates";
import { haptic } from "@/lib/haptics";

function WidgetShell({
  color,
  title,
  blurb,
  children,
}: {
  color: string;
  title: string;
  blurb: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-[24px] border border-line bg-surface">
      <div className="px-5 pb-4 pt-5 text-navy" style={{ background: color }}>
        <h3 className="font-display text-[19px] font-bold leading-tight">{title}</h3>
        <p className="mt-1 text-sm font-medium text-navy/85">{blurb}</p>
      </div>
      <div className="flex flex-1 flex-col px-5 py-4">{children}</div>
    </div>
  );
}

const NAMES = ["You", "Riya", "Kabir", "Meera", "Aman", "Sana", "Dev", "Ira"];

export function SplitWidget() {
  const [amount, setAmount] = useState(2400);
  const [people, setPeople] = useState(4);
  const [payerIndex, setPayerIndex] = useState(0);

  const members = NAMES.slice(0, people);
  const payer = Math.min(payerIndex, people - 1);
  const shares = useMemo(
    () => splitEqual(amount * 100, members.map((_, i) => String(i))),
    [amount, members],
  );
  const perPerson = shares[0]?.shareMinor ?? 0;

  return (
    <WidgetShell
      color="#FFB400"
      title="Split anything, fairly"
      blurb="Drag the amount. Tabsy divides to the last paisa."
    >
      <div className="flex items-baseline justify-between">
        <label htmlFor="split-amount" className="text-sm font-medium text-muted">
          Dinner bill
        </label>
        <span className="amount font-display text-[28px] font-extrabold text-ink">
          {formatMoney(amount * 100, "INR")}
        </span>
      </div>
      <input
        id="split-amount"
        type="range"
        min={200}
        max={10000}
        step={50}
        value={amount}
        onChange={(e) => setAmount(Number(e.target.value))}
        onPointerUp={() => haptic("tap")}
        onKeyUp={() => haptic("tap")}
        className="mt-2 w-full accent-[#14213D]"
        aria-valuetext={formatMoney(amount * 100, "INR")}
      />
      <div className="mt-4 flex items-baseline justify-between">
        <label htmlFor="split-people" className="text-sm font-medium text-muted">
          People at the table
        </label>
        <span className="amount font-display text-[28px] font-extrabold text-ink">{people}</span>
      </div>
      <input
        id="split-people"
        type="range"
        min={2}
        max={8}
        step={1}
        value={people}
        onChange={(e) => setPeople(Number(e.target.value))}
        onPointerUp={() => haptic("tap")}
        onKeyUp={() => haptic("tap")}
        className="mt-2 w-full accent-[#14213D]"
      />
      <p className="mt-4 text-sm font-medium text-muted">Who paid?</p>
      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Who paid">
        {members.map((name, i) => (
          <button
            key={name}
            onClick={() => { haptic("select"); setPayerIndex(i); }}
            aria-pressed={payer === i}
            className={`h-9 rounded-full border px-3.5 text-sm font-medium transition active:translate-y-px ${
              payer === i
                ? "border-navy bg-navy text-white"
                : "border-line bg-surface text-ink"
            }`}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="mt-auto pt-5">
        <div className="card rounded-[16px]2 px-4 py-3.5">
          <p className="text-[15px] text-ink">
            Each share is{" "}
            <span className="amount font-bold">{formatMoney(perPerson, "INR")}</span>.{" "}
            {members
              .filter((_, i) => i !== payer)
              .slice(0, 3)
              .join(", ")}
            {people > 4 ? " and the rest" : ""}{" "}
            {payer === 0 ? "owe you" : `owe ${members[payer]}`} — no rounding
            arguments, the paise add up exactly.
          </p>
        </div>
      </div>
    </WidgetShell>
  );
}

const TRIP_CURRENCIES = [
  { code: "AED", label: "Dirham", place: "Dubai weekend", preset: 240, min: 60, max: 720, step: 10, color: "#B79CFF" },
  { code: "THB", label: "Baht", place: "Bangkok trip", preset: 1800, min: 500, max: 5400, step: 50, color: "#FF7A9E" },
  { code: "USD", label: "Dollars", place: "Work trip", preset: 85, min: 25, max: 255, step: 5, color: "#6EC3FF" },
  { code: "JPY", label: "Yen", place: "Tokyo run", preset: 6400, min: 1600, max: 19200, step: 100, color: "#FF6B57" },
] as const;

export function CurrencyWidget() {
  const [selected, setSelected] = useState<(typeof TRIP_CURRENCIES)[number]>(
    TRIP_CURRENCIES[0],
  );
  const [amount, setAmount] = useState<number>(TRIP_CURRENCIES[0].preset);

  const exponent = selected.code === "JPY" ? 0 : 2;
  const originalMinor = Math.round(amount * 10 ** exponent);
  const rate = indicativeRate(selected.code, "INR");
  const inrMinor = rate ? convertMinor(originalMinor, rate, selected.code, "INR") : 0;
  const shares = splitEqual(inrMinor, ["you", "riya", "kabir", "meera"]);

  function pick(currency: (typeof TRIP_CURRENCIES)[number]) {
    haptic("select");
    setSelected(currency);
    setAmount(currency.preset);
  }

  return (
    <WidgetShell
      color={selected.color}
      title="Spend abroad, settle in rupees"
      blurb={`${selected.place}: enter what you actually paid.`}
    >
      <div className="flex flex-wrap gap-2" role="group" aria-label="Currency">
        {TRIP_CURRENCIES.map((currency) => (
          <button
            key={currency.code}
            onClick={() => pick(currency)}
            aria-pressed={selected.code === currency.code}
            className={`h-9 rounded-full border px-3.5 text-sm font-semibold transition active:translate-y-px ${
              selected.code === currency.code
                ? "border-navy bg-navy text-white"
                : "border-line bg-surface text-ink"
            }`}
          >
            {currency.code}
          </button>
        ))}
      </div>
      <div className="mt-5 flex items-baseline justify-between gap-3">
        <label htmlFor="fx-amount" className="text-sm font-medium text-muted">
          You paid ({selected.label.toLowerCase()})
        </label>
        <span className="amount font-display text-[28px] font-extrabold text-ink" dir="ltr">
          {selected.code} {amount.toLocaleString("en-IN")}
        </span>
      </div>
      <input
        id="fx-amount"
        type="range"
        min={selected.min}
        max={selected.max}
        step={selected.step}
        value={amount}
        onChange={(e) => setAmount(Number(e.target.value))}
        onPointerUp={() => haptic("tap")}
        onKeyUp={() => haptic("tap")}
        className="mt-2 w-full accent-[#14213D]"
      />
      <div className="mt-auto pt-5">
        <div className="card rounded-[16px]2 px-4 py-3.5">
          <p className="flex items-center gap-2 text-[15px] text-ink">
            <span className="amount font-bold">{formatMoney(inrMinor, "INR")}</span>
            <ArrowRight size={16} aria-hidden="true" />
            <span>
              <span className="amount font-bold">
                {formatMoney(shares[0]?.shareMinor ?? 0, "INR")}
              </span>{" "}
              each, split 4 ways
            </span>
          </p>
          <p className="mt-1.5 text-[13px] text-muted">
            Indicative rate 1 {selected.code} ≈ ₹{rate ?? "—"}. In the app the
            rate is shown, editable, and saved with the expense.
          </p>
        </div>
      </div>
    </WidgetShell>
  );
}

export function SettleWidget() {
  const [paid, setPaid] = useState(false);
  const amountMinor = 46500;

  return (
    <WidgetShell
      color="#5FD3B0"
      title="Settling takes one tap"
      blurb="This is a demo card — no real payment opens."
    >
      <div className="relative overflow-hidden rounded-[18px] bg-navy px-5 py-5 text-white">
        <div className="flex items-center justify-between">
          <p className="flex items-center gap-2 text-sm font-medium text-white/70">
            <Smartphone size={16} aria-hidden="true" /> Pay via UPI
          </p>
          <span className="rounded-full bg-white/15 px-2.5 py-1 text-[12px] font-semibold">
            Demo
          </span>
        </div>
        <p className="mt-4 text-sm text-white/70">You pay Riya</p>
        <p className="amount font-display text-[36px] font-extrabold leading-tight">
          {formatMoney(amountMinor, "INR")}
        </p>
        <p className="text-sm text-white/70">Flat 402 · your share of groceries and Wi-Fi</p>
        {paid && (
          <span className="stamp-in absolute right-4 top-14 rounded-[8px] border-[3px] border-[#5FD3B0] px-3 py-1 font-display text-lg font-extrabold tracking-wide text-[#5FD3B0]">
            SETTLED
          </span>
        )}
      </div>

      <div
        className="mt-4 grid grid-cols-2 gap-3 text-center"
        aria-live="polite"
      >
        <div className="card rounded-[16px]2 px-3 py-3">
          <p className="text-[13px] font-medium text-muted">You</p>
          <p className="amount text-[17px] font-bold text-ink">
            {paid ? "All square" : `Owe ${formatMoney(amountMinor, "INR")}`}
          </p>
        </div>
        <div className="card rounded-[16px]2 px-3 py-3">
          <p className="text-[13px] font-medium text-muted">Riya</p>
          <p className="amount text-[17px] font-bold text-ink">
            {paid ? "All square" : `Owed ${formatMoney(amountMinor, "INR")}`}
          </p>
        </div>
      </div>

      <div className="mt-auto pt-5">
        {!paid ? (
          <>
            <p className="text-sm font-medium text-muted">
              In the app, your UPI app opens with this filled in. Then Tabsy asks:
            </p>
            <div className="mt-2.5 flex gap-2">
              <button
                onClick={() => { haptic("settle"); setPaid(true); }}
                className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-[14px] bg-mango font-semibold text-navy transition active:translate-y-px"
              >
                <Check size={18} aria-hidden="true" /> Yes, I paid
              </button>
              <button
                className="h-12 rounded-[14px] border-[1.5px] border-line px-5 font-semibold text-ink transition active:translate-y-px"
                aria-label="Not yet (demo, does nothing)"
              >
                Not yet
              </button>
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <p className="text-[15px] font-medium text-ink">
              Balance cleared. Nobody sends the follow-up message.
            </p>
            <button
              onClick={() => setPaid(false)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-surface2 px-3.5 py-2 text-sm font-semibold text-ink transition active:translate-y-px"
            >
              <RotateCcw size={14} aria-hidden="true" /> Replay
            </button>
          </div>
        )}
      </div>
    </WidgetShell>
  );
}
