"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowRightLeft, Check } from "lucide-react";
import { useTabsy, todayISO } from "@/lib/store";
import { haptic } from "@/lib/haptics";
import { formatMoney } from "@/lib/money/format";
import { netAcrossCurrencies, type NettedSuggestion } from "@/lib/netting";
import { indicativeRate } from "@/lib/fx-rates";
import { cloudFetchLiveFxRate } from "@/lib/cloud";
import { createClient } from "@/lib/supabase/client";
import type { Person } from "@/lib/people";

/**
 * Cross-currency netting for one person: they owe you in one group,
 * you owe them in another (different currency). Shows the single net
 * payment that settles everything economically, then guided per-group
 * offset records so each group's books still zero exactly. Conversion
 * is indicative — labelled as such — because the cash amount is
 * agreed between the two people, not asserted by Tabsy.
 */
export function NettingView({ person }: { person: Person }) {
  const store = useTabsy();
  const base = store.state.profile.defaultCurrency || "INR";
  const [rates, setRates] = useState<Record<string, string>>({});
  const [rateSource, setRateSource] = useState<"live" | "indicative">("indicative");
  const [busyStep, setBusyStep] = useState<number | null>(null);
  const [recorded, setRecorded] = useState<Set<number>>(new Set());
  // Frozen plan: recording an offset changes the live balances, which
  // would recompute (or vanish) the guidance mid-flow. Snapshot the
  // first computed suggestion and keep showing it, with progress,
  // until every offset is recorded.
  const [frozen, setFrozen] = useState<{
    personKey: string;
    suggestion: NettedSuggestion;
    multiCurrency: boolean;
    rateSource: "live" | "indicative";
    memberIds: Record<string, string>;
  } | null>(null);

  const balances = useMemo(
    () =>
      person.groups
        .filter((g) => g.netVsYouMinor !== 0)
        .map((g) => ({
          groupId: g.group.id,
          groupName: g.group.name,
          currency: g.group.currency,
          amountMinor: g.netVsYouMinor,
        })),
    [person],
  );
  const currencies = useMemo(
    () => [...new Set(balances.map((b) => b.currency))],
    [balances],
  );
  const hasOpposite =
    balances.some((b) => b.amountMinor > 0) &&
    balances.some((b) => b.amountMinor < 0);
  const multiCurrency = currencies.length > 1;

  useEffect(() => {
    if (!hasOpposite) return;
    let cancelled = false;
    (async () => {
      const next: Record<string, string> = {};
      let live = store.mode === "cloud";
      for (const currency of currencies) {
        if (currency === base) continue;
        let rate: string | null = null;
        if (store.mode === "cloud") {
          rate = await cloudFetchLiveFxRate(createClient(), currency, base);
        }
        if (!rate) {
          live = false;
          rate = indicativeRate(currency, base);
        }
        if (rate) next[currency] = rate;
      }
      if (!cancelled) {
        setRates(next);
        setRateSource(live ? "live" : "indicative");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hasOpposite, currencies, base, store.mode]);

  const liveSuggestion: NettedSuggestion | null = useMemo(() => {
    if (!hasOpposite) return null;
    try {
      return netAcrossCurrencies(balances, rates, base);
    } catch {
      return null;
    }
  }, [hasOpposite, balances, rates, base]);

  // Freeze during render (React's adjust-state-on-prop-change pattern):
  // first computed plan for this person wins.
  if (liveSuggestion && frozen?.personKey !== person.key) {
    setFrozen({
      personKey: person.key,
      suggestion: liveSuggestion,
      multiCurrency,
      rateSource,
      memberIds: Object.fromEntries(
        person.groups.map((g) => [g.group.id, g.memberId]),
      ),
    });
    setRecorded(new Set());
  }

  const active = frozen?.personKey === person.key ? frozen : null;
  const suggestion = active?.suggestion ?? liveSuggestion;
  if (!suggestion) return null;
  const shownMultiCurrency = active?.multiCurrency ?? multiCurrency;
  const shownRateSource = active?.rateSource ?? rateSource;

  const firstName = person.name.split(" ")[0];
  const net = suggestion.netBaseMinor;
  const cashStepIndex =
    suggestion.hasOppositeDirections && net !== 0 ? 0 : -1;

  async function recordOffset(stepIndex: number) {
    const step = suggestion!.steps[stepIndex];
    if (!step) return;
    const personGroup = person.groups.find((g) => g.group.id === step.groupId);
    if (!personGroup) return;
    const group = personGroup.group;
    const personMemberId =
      active?.memberIds[step.groupId] ?? personGroup.memberId;
    const you = group.members.find((m) => m.isYou);
    if (!you) return;
    setBusyStep(stepIndex);
    const saved = await store.recordSettlement({
      groupId: group.id,
      fromMemberId:
        step.direction === "person_pays_you" ? personMemberId : you.id,
      toMemberId:
        step.direction === "person_pays_you" ? you.id : personMemberId,
      amountMinor: step.amountMinor,
      originalAmountMinor: step.amountMinor,
      originalCurrency: step.currency,
      fxRate: "1",
      method: "other",
      note: "Settled by offset (cross-currency netting)",
      date: todayISO(),
      recordedByMemberId: you.id,
    });
    setBusyStep(null);
    if (!saved) return;
    haptic("success");
    setRecorded((prev) => new Set(prev).add(stepIndex));
    toast.success(`Recorded in ${group.name}`, {
      description:
        step.direction === "you_pay_person" && !person.placeholder
          ? `${firstName} needs to confirm it there.`
          : "That group's balance between you is now square.",
    });
  }

  return (
    <section
      aria-label="Cross-currency netting"
      className="rounded-[16px] bg-surface2 px-4 py-4"
    >
      <h3 className="flex items-center gap-2 font-semibold">
        <ArrowRightLeft size={18} strokeWidth={1.75} />
        {shownMultiCurrency ? "Settle once, across currencies" : "Settle once, across groups"}
      </h3>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">
        You and {firstName} owe each other in different groups
        {shownMultiCurrency ? " and currencies" : ""}. Netted out,{" "}
        {net === 0 ? (
          <strong className="text-ink">no money needs to move at all</strong>
        ) : (
          <>
            {net > 0 ? `${firstName} pays you` : `you pay ${firstName}`}{" "}
            <strong className="amount text-ink">
              {formatMoney(Math.abs(net), base)}
            </strong>{" "}
            once
          </>
        )}
        {shownMultiCurrency
          ? ` — converted at ${shownRateSource === "live" ? "today's market rate" : "an indicative rate"}, so agree the exact amount between you.`
          : "."}{" "}
        Then record the offset in each group below so every group&rsquo;s
        books zero exactly.
      </p>
      {suggestion.missingRates.length > 0 && (
        <p className="mt-2 text-sm font-medium text-owe">
          No rate for {suggestion.missingRates.join(", ")} — those groups
          settle separately, in full.
        </p>
      )}
      {(() => {
        const offsetIndices = suggestion.steps
          .map((_, i) => i)
          .filter((i) => i !== cashStepIndex);
        const doneCount = offsetIndices.filter((i) => recorded.has(i)).length;
        return offsetIndices.length > 0 ? (
          <p className="mt-2 text-sm font-medium" role="status">
            {doneCount === offsetIndices.length
              ? "All offsets recorded — every group is square between you."
              : `${doneCount} of ${offsetIndices.length} offsets recorded.`}
          </p>
        ) : null;
      })()}
      <ol className="mt-3 space-y-2.5">
        {suggestion.steps.map((step, i) => {
          const isCash = i === cashStepIndex;
          const done = recorded.has(i);
          return (
            <li
              key={`${step.groupId}-${i}`}
              className="flex items-center gap-3 rounded-[12px] bg-surface px-3.5 py-3"
            >
              <span className="min-w-0 flex-1 text-sm leading-snug">
                <span className="font-medium">
                  {isCash
                    ? step.direction === "person_pays_you"
                      ? `${firstName} pays you ${formatMoney(step.amountMinor, step.currency)}`
                      : `You pay ${firstName} ${formatMoney(step.amountMinor, step.currency)}`
                    : `${step.groupName}: record ${formatMoney(step.amountMinor, step.currency)} as settled by offset`}
                </span>
                <span className="block text-[13px] text-muted">
                  {isCash
                    ? "The one real payment. Don't record it separately — the offsets below cover it."
                    : step.note}
                </span>
              </span>
              {!isCash &&
                (done ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-owed">
                    <Check size={16} /> Done
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busyStep === i}
                    onClick={() => void recordOffset(i)}
                    className="h-11 shrink-0 rounded-full bg-mango px-4 text-sm font-semibold text-navy transition active:translate-y-px disabled:opacity-40"
                  >
                    {busyStep === i ? "Saving…" : "Record"}
                  </button>
                ))}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
