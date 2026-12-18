"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, RotateCcw } from "lucide-react";
import { Avatar, BalanceWords } from "./primitives";
import { AnimatedMoney, usePrefersReducedMotion } from "./landing/motion";
import { splitEqual } from "@/lib/money/split";
import { computeBalances, suggestSettlements } from "@/lib/money/balances";
import { formatMoney, } from "@/lib/money/format";
import { parseMoneyInput } from "@/lib/money/parse";
import type { Member } from "@/lib/types";
import { haptic } from "@/lib/haptics";

const MEMBERS: Member[] = [
  { id: "you", name: "You", isYou: true, joinedAt: "" },
  { id: "riya", name: "Riya", joinedAt: "" },
  { id: "kabir", name: "Kabir", joinedAt: "" },
  { id: "meera", name: "Meera", joinedAt: "" },
];

interface DemoExpense {
  id: number;
  label: string;
  emoji: string;
  amountMinor: number;
  paidBy: string;
}

const START: DemoExpense[] = [
  { id: 1, label: "Groceries", emoji: "🛒", amountMinor: 184000, paidBy: "riya" },
  { id: 2, label: "Wi-Fi recharge", emoji: "💡", amountMinor: 99900, paidBy: "kabir" },
];

const PRESETS = [
  { label: "Cab", emoji: "🚕", amountMinor: 62000 },
  { label: "Groceries", emoji: "🛒", amountMinor: 184000 },
  { label: "Chai and snacks", emoji: "☕", amountMinor: 34000 },
  { label: "Pizza night", emoji: "🍕", amountMinor: 119900 },
];

function nameOf(id: string): string {
  return MEMBERS.find((m) => m.id === id)?.name ?? id;
}

const AUTO_SCRIPT: { preset: number; payer: string }[] = [
  { preset: 0, payer: "you" },
  { preset: 3, payer: "riya" },
  { preset: 2, payer: "meera" },
  { preset: 1, payer: "kabir" },
];

export function LandingDemo() {
  const [expenses, setExpenses] = useState<DemoExpense[]>(START);
  const [payer, setPayer] = useState("you");
  const [custom, setCustom] = useState("");
  const [nextId, setNextId] = useState(3);
  const [interacted, setInteracted] = useState(false);
  const [inView, setInView] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => setInView(entries.some((entry) => entry.isIntersecting)),
      { threshold: 0.25 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Gentle auto-play until the visitor touches anything.
  useEffect(() => {
    if (interacted || reducedMotion || !inView) return;
    let step = 0;
    const timer = setInterval(() => {
      if (step >= AUTO_SCRIPT.length) {
        setExpenses(START);
        setPayer("you");
        step = 0;
        return;
      }
      const move = AUTO_SCRIPT[step];
      step += 1;
      if (!move) return;
      const preset = PRESETS[move.preset];
      if (!preset) return;
      setPayer(move.payer);
      setExpenses((prev) => [
        {
          id: 1000 + step + prev.length,
          label: preset.label,
          emoji: preset.emoji,
          amountMinor: preset.amountMinor,
          paidBy: move.payer,
        },
        ...prev,
      ]);
    }, 2400);
    return () => clearInterval(timer);
  }, [interacted, reducedMotion, inView]);

  const balances = useMemo(
    () =>
      computeBalances(
        MEMBERS.map((m) => m.id),
        expenses.map((e) => ({
          paidBy: e.paidBy,
          splits: splitEqual(e.amountMinor, MEMBERS.map((m) => m.id)),
        })),
        [],
      ),
    [expenses],
  );
  const plan = useMemo(() => suggestSettlements(balances), [balances]);
  const yourNet = balances.get("you") ?? 0;

  function add(label: string, emoji: string, amountMinor: number) {
    setInteracted(true);
    if (amountMinor <= 0) return;
    setExpenses((prev) => [{ id: nextId, label, emoji, amountMinor, paidBy: payer }, ...prev]);
    setNextId((n) => n + 1);
  }

  function addCustom() {
    try {
      const minor = parseMoneyInput(custom, "INR");
      if (minor && minor > 0) {
        add("Shared expense", "🧾", minor);
        setCustom("");
      }
    } catch {
      // ignore invalid input in the demo
    }
  }

  return (
    <div ref={rootRef} className="overflow-hidden rounded-[24px] border border-line bg-surface text-left">
      <div className="rounded-b-[28px] px-5 pb-5 pt-5 text-navy" style={{ background: "#5FD3B0" }}>
        <div className="flex items-center justify-between">
          <p className="font-display text-lg font-bold">🏠 Flat 402</p>
          <button
            onClick={() => { setInteracted(true); setExpenses(START); }}
            className="inline-flex items-center gap-1 rounded-full bg-navy/10 px-3 py-1.5 text-[13px] font-semibold"
          >
            <RotateCcw size={14} strokeWidth={2} /> Reset demo
          </button>
        </div>
        <p className="mt-4 text-sm font-medium text-navy/85">
          {yourNet === 0 ? "Your position" : yourNet > 0 ? "You're owed" : "You owe"}
        </p>
        <p className="amount text-[44px] font-extrabold leading-none">
          {yourNet === 0 ? (
            "All square"
          ) : (
            <AnimatedMoney minor={Math.abs(yourNet)} currency="INR" />
          )}
        </p>
        <div className="mt-4 flex -space-x-2">
          {MEMBERS.map((m) => (
            <Avatar key={m.id} member={m} size={32} ring />
          ))}
        </div>
      </div>

      <div className="px-5 py-4">
        <p className="text-sm font-medium text-muted">Try it. Who paid?</p>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Who paid">
          {MEMBERS.map((m) => (
            <button
              key={m.id}
              onClick={() => { haptic("select"); setInteracted(true); setPayer(m.id); }}
              aria-pressed={payer === m.id}
              className={`h-10 rounded-full border px-4 text-sm font-medium transition ${
                payer === m.id
                  ? "border-navy bg-navy text-white"
                  : "border-line bg-surface text-ink"
              }`}
            >
              {m.name}
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              onClick={() => { haptic("tap"); add(p.label, p.emoji, p.amountMinor); }}
              className="inline-flex h-10 w-auto shrink-0 items-center gap-1.5 self-start rounded-full bg-surface2 px-3.5 text-sm font-medium text-ink transition active:translate-y-px"
            >
              <Plus size={15} strokeWidth={2} />
              {p.emoji} {p.label} · {formatMoney(p.amountMinor, "INR")}
            </button>
          ))}
        </div>

        <div className="mt-3 flex gap-2">
          <div className="relative flex-1">
            <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-semibold text-muted">₹</span>
            <input
              value={custom}
              onChange={(e) => { setInteracted(true); setCustom(e.target.value.replace(/[^0-9.]/g, "")); }}
              onKeyDown={(e) => e.key === "Enter" && addCustom()}
              inputMode="decimal"
              placeholder="Type an amount"
              aria-label="Custom amount in rupees"
              className="h-12 w-full rounded-[12px] border border-line bg-surface pl-9 pr-4 text-ink placeholder:text-muted focus:border-ink focus:outline-none"
            />
          </div>
          <button
            onClick={addCustom}
            className="h-12 rounded-[12px] bg-mango px-5 font-semibold text-navy transition active:translate-y-px"
          >
            Add
          </button>
        </div>

        <ul className="mt-4 divide-y divide-line">
          {expenses.slice(0, 4).map((e) => (
            <li key={e.id} className="row-in flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0">
                <span className="block truncate font-medium">
                  {e.emoji} {e.label}
                </span>
                <span className="block text-[13px] text-muted">
                  {nameOf(e.paidBy)} paid, split among 4
                </span>
              </span>
              <span className="amount font-bold">{formatMoney(e.amountMinor, "INR")}</span>
            </li>
          ))}
        </ul>

        <div className="mt-4 rounded-[16px] bg-surface2 px-4 py-3.5">
          <p className="text-sm font-semibold">Simplest way to settle</p>
          {plan.length === 0 ? (
            <p className="mt-1 text-sm text-muted">Everyone is square. Nothing to pay.</p>
          ) : (
            <ul className="mt-1.5 space-y-1">
              {plan.map((t, i) => (
                <li key={i} className="flex items-center justify-between text-[15px]">
                  <span>
                    {nameOf(t.from)} {t.from === "you" ? "pay" : "pays"} {nameOf(t.to).toLowerCase() === "you" ? "you" : nameOf(t.to)}
                  </span>
                  <AnimatedMoney minor={t.amountMinor} currency="INR" className="amount font-bold" />
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2.5 text-[13px] text-muted">
            <BalanceWords netMinor={yourNet} currency="INR" /> in this demo. Nothing here is saved.
          </p>
        </div>
      </div>
    </div>
  );
}
