"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { haptic } from "@/lib/haptics";
import { ChevronDown, Check } from "lucide-react";
import { Sheet, PrimaryButton, Avatar, Chip, inputClass } from "@/components/primitives";
import { useTabsy, todayISO, memberName } from "@/lib/store";
import {
  CATEGORIES,
  isActiveMember,
  suggestCategory,
  type Expense,
  type Group,
  type SplitMethod,
} from "@/lib/types";
import { formatMinorForInput, parseMoneyInput } from "@/lib/money/parse";
import { formatMoney } from "@/lib/money/format";
import { getCurrency } from "@/lib/money/currencies";
import { CurrencyPicker } from "@/components/currency-picker";
import {
  formatPercentageBps,
  formatShareWeight,
  parsePercentageBps,
  parseShareWeight,
  reduceShareWeights,
  splitEqual,
  splitPercentage,
  splitShares,
} from "@/lib/money/split";
import { convertMinor, parseRate, rateDiffersFromMarket } from "@/lib/money/fx";
import { formatRateForDisplay, indicativeRate } from "@/lib/fx-rates";
import { cloudFetchLiveFxRate } from "@/lib/cloud";
import { createClient } from "@/lib/supabase/client";

interface Draft {
  amount: string;
  description: string;
  currency: string;
}

function allocateByWeights(totalMinor: number, weights: { memberId: string; weight: number }[]) {
  const totalWeight = weights.reduce((sum, w) => sum + BigInt(w.weight), 0n);
  if (totalWeight === 0n) return weights.map((w) => ({ memberId: w.memberId, shareMinor: 0 }));
  const total = BigInt(totalMinor);
  const rows = weights.map((w, index) => {
    const numerator = total * BigInt(w.weight);
    return {
      memberId: w.memberId,
      index,
      floor: numerator / totalWeight,
      remainder: numerator % totalWeight,
    };
  });
  let leftover = total - rows.reduce((sum, r) => sum + r.floor, 0n);
  const order = [...rows].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  const extra = new Set<string>();
  for (const row of order) {
    if (leftover <= 0n) break;
    extra.add(row.memberId);
    leftover -= 1n;
  }
  return rows.map((r) => ({
    memberId: r.memberId,
    shareMinor: Number(r.floor) + (extra.has(r.memberId) ? 1 : 0),
  }));
}

/** Per-person split inputs seeded from an existing expense (edit + repeat). */
function seedPerPerson(expense: Expense): Record<string, string> {
  const seeded: Record<string, string> = {};
  for (const split of expense.splits) {
    if (expense.splitMethod === "percentage") {
      const bps =
        split.weight ??
        (expense.amountMinor > 0
          ? Math.round((split.shareMinor / expense.amountMinor) * 10000)
          : 0);
      seeded[split.memberId] = formatPercentageBps(bps);
    } else if (expense.splitMethod === "shares") {
      const weight = split.weight ?? 1;
      seeded[split.memberId] =
        weight > 1000 ? formatShareWeight(weight) : String(weight);
    } else if (expense.splitMethod === "exact") {
      const minor = split.weight ?? split.shareMinor;
      seeded[split.memberId] = formatMinorForInput(minor, expense.originalCurrency);
    }
  }
  return seeded;
}

export function AddExpenseSheet(props: {
  group: Group;
  open: boolean;
  onClose: () => void;
  editing?: Expense | null;
  /** Other groups the FAB sheet can switch to (quick-add only). */
  switchableGroups?: Group[];
  onSwitchGroup?: (group: Group) => void;
}) {
  if (!props.open) return null;
  return (
    <AddExpenseForm
      key={`${props.group.id}-${props.editing?.id ?? "new"}`}
      group={props.group}
      onClose={props.onClose}
      editing={props.editing}
      switchableGroups={props.switchableGroups}
      onSwitchGroup={props.onSwitchGroup}
    />
  );
}

function readDraft(groupId: string): Draft | null {
  try {
    const raw = localStorage.getItem(`tabsy-draft-${groupId}`);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}

function AddExpenseForm({
  group,
  onClose,
  editing,
  switchableGroups,
  onSwitchGroup,
}: {
  group: Group;
  onClose: () => void;
  editing?: Expense | null;
  switchableGroups?: Group[];
  onSwitchGroup?: (group: Group) => void;
}) {
  const { addExpense, updateExpense, expensesFor, mode } = useTabsy();
  const you = group.members.find((m) => m.isYou) ?? group.members[0]!;
  // Removed/left members keep their history but can't join new expenses
  // (server requires active participants). Editing keeps existing splits.
  const activeMembers = group.members.filter(isActiveMember);
  const pickerMembers = editing
    ? group.members.filter((m) => isActiveMember(m) || editing.splits.some((sp) => sp.memberId === m.id) || m.id === editing.paidByMemberId)
    : activeMembers;

  const [draft] = useState<Draft | null>(() => (editing ? null : readDraft(group.id)));
  // Frictionless defaults: last payer/split for this group, recent
  // descriptions, and one-tap repeat of the last expense.
  const groupExpenses = expensesFor(group.id);
  const lastExpense = groupExpenses[0] ?? null;
  const recentDescriptions = [
    ...new Set(groupExpenses.map((e) => e.description)),
  ].slice(0, 5);
  const [remembered] = useState<{ payerId?: string; method?: SplitMethod; participantIds?: string[] }>(() => {
    try {
      const raw = localStorage.getItem(`tabsy-group-prefs-${group.id}`);
      return raw ? (JSON.parse(raw) as { payerId?: string; method?: SplitMethod; participantIds?: string[] }) : {};
    } catch {
      return {};
    }
  });
  const rememberedPayer =
    remembered.payerId && activeMembers.some((m) => m.id === remembered.payerId)
      ? remembered.payerId
      : null;
  const rememberedParticipants = remembered.participantIds?.filter((id) =>
    activeMembers.some((m) => m.id === id),
  );
  const [amount, setAmount] = useState(
    editing
      ? formatMinorForInput(editing.originalAmountMinor, editing.originalCurrency)
      : (draft?.amount ?? ""),
  );
  const [currency, setCurrency] = useState(
    editing?.originalCurrency ?? draft?.currency ?? group.lastCurrencyUsed ?? group.currency,
  );
  // Rate state. Editing a foreign-currency expense preserves its
  // original rate AND source (see preservedRate below) until the user
  // explicitly changes the currency, types their own rate, or asks for
  // today's live rate — a description-only edit must never reclassify
  // the rate (auto → manual) or block on how far it has drifted from
  // today's market. manualRate is only ever a rate the user typed.
  const [manualRate, setManualRate] = useState<string | null>(null);
  const [rateTouched, setRateTouched] = useState(false);
  const [rateEditing, setRateEditing] = useState(false);
  const [liveRate, setLiveRate] = useState<{
    pair: string;
    rate: string | null;
    status: "live" | "unavailable";
  } | null>(null);
  const [description, setDescription] = useState(editing?.description ?? draft?.description ?? "");
  const [pickedCategory, setPickedCategory] = useState<string | null>(editing?.category ?? null);
  const category = pickedCategory ?? suggestCategory(description) ?? "Other";
  const [payerId, setPayerId] = useState(editing?.paidByMemberId ?? rememberedPayer ?? you.id);
  const [participantIds, setParticipantIds] = useState<string[]>(
    editing
      ? editing.splits.map((s) => s.memberId)
      : rememberedParticipants && rememberedParticipants.length > 0
        ? rememberedParticipants
        : activeMembers.map((m) => m.id),
  );
  const [date, setDate] = useState(editing?.date ?? todayISO());
  const [note, setNote] = useState(editing?.note ?? "");
  const [method, setMethod] = useState<SplitMethod>(editing?.splitMethod ?? remembered.method ?? "equal");
  const [perPerson, setPerPerson] = useState<Record<string, string>>(() =>
    editing ? seedPerPerson(editing) : {},
  );
  const [expanded, setExpanded] = useState(Boolean(editing));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => amountRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, []);


  // Persist draft while typing.
  useEffect(() => {
    if (editing) return;
    try {
      if (amount || description) {
        localStorage.setItem(
          `tabsy-draft-${group.id}`,
          JSON.stringify({ amount, description, currency } satisfies Draft),
        );
      }
    } catch {
      // ignore
    }
  }, [amount, description, currency, group.id, editing]);


  // --- exchange rate -----------------------------------------------------
  // Priority: preserved original (editing, untouched) → typed manual →
  // group locked → live market rate from fx_rates ("auto") → indicative
  // table ("manual", labelled for checking). The indicative rate must
  // never go out as "auto": the server rejects auto rates more than 2%
  // from the stored market rate, and the table drifts further than that.
  const foreign = currency !== group.currency;
  const ratePair = `${currency}->${group.currency}`;

  // Fetch the live rate for this pair (session-cached in cloud.ts).
  // Also fetched while editing with a preserved rate, so "use today's
  // live rate" and the manual-deviation check have a reference.
  useEffect(() => {
    if (!foreign || mode !== "cloud") return;
    let cancelled = false;
    (async () => {
      let rate: string | null = null;
      try {
        rate = await cloudFetchLiveFxRate(createClient(), currency, group.currency);
      } catch {
        rate = null;
      }
      if (!cancelled) {
        setLiveRate({ pair: ratePair, rate, status: rate ? "live" : "unavailable" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [foreign, mode, currency, group.currency, ratePair]);

  const liveStatus: "live" | "unavailable" | "loading" =
    !foreign || mode !== "cloud"
      ? "unavailable"
      : liveRate?.pair === ratePair
        ? liveRate.status
        : "loading";
  const liveMarketRate =
    liveRate?.pair === ratePair && liveRate.status === "live" ? liveRate.rate : null;
  const indicative = foreign ? indicativeRate(currency, group.currency) : null;
  // Best market reference for deviation checks: live if we have it,
  // otherwise the indicative table.
  const marketRate = liveMarketRate ?? indicative;
  const lockedRate = foreign ? group.lockedRates?.[currency] : undefined;
  const preservedRate =
    editing && foreign && !rateTouched && currency === editing.originalCurrency
      ? editing.fxRate
      : null;
  const usingIndicativeFallback =
    foreign &&
    !preservedRate &&
    !manualRate &&
    !lockedRate &&
    !liveMarketRate &&
    indicative !== null;
  const effectiveRate = !foreign
    ? "1"
    : (preservedRate ?? manualRate ?? lockedRate ?? liveMarketRate ?? indicative);
  const rateSource: Expense["fxRateSource"] = !foreign
    ? "auto"
    : preservedRate
      ? (editing?.fxRateSource ?? "auto")
      : manualRate
        ? "manual"
        : lockedRate
          ? "group_locked"
          : liveMarketRate
            ? "auto"
            : "manual";
  // While the live fetch is in flight and nothing else pins the rate,
  // saving would send the indicative fallback as manual; wait the
  // moment it takes instead (typing a manual rate unblocks instantly).
  const rateLoadingBlocking =
    foreign &&
    liveStatus === "loading" &&
    !preservedRate &&
    !manualRate &&
    !lockedRate;
  const manualRateProblem = useMemo(() => {
    if (!manualRate) return null;
    try {
      if (parseRate(manualRate) === 0n) return "Enter an exchange rate above zero.";
      return null;
    } catch {
      return `That rate doesn't look right. Enter a number like ${marketRate ? formatRateForDisplay(marketRate) : "88.40"} — 1 ${currency} in ${group.currency}.`;
    }
  }, [manualRate, marketRate, currency, group.currency]);
  const manualDeviationExceeds = (percent: number) => {
    if (!manualRate || !marketRate || manualRateProblem) return false;
    try {
      return rateDiffersFromMarket(manualRate, marketRate, percent);
    } catch {
      return false;
    }
  };

  const originalMinor = useMemo(() => {
    try {
      return amount ? parseMoneyInput(amount, currency) : null;
    } catch {
      return null;
    }
  }, [amount, currency]);

  const convertedMinor = useMemo(() => {
    if (!originalMinor || !effectiveRate) return null;
    try {
      return convertMinor(originalMinor, effectiveRate, currency, group.currency);
    } catch {
      return null;
    }
  }, [originalMinor, effectiveRate, currency, group.currency]);

  const participants = group.members.filter((m) => participantIds.includes(m.id));

  // --- split inputs, parsed exactly --------------------------------------
  // Shares accept decimals (1.5) scaled ×1000 to integer weights, then
  // GCD-reduced for storage (1.5:1 → 3:2). Percentages accept decimals
  // to exact basis points (33.33% → 3333). Nothing is rounded, floored
  // or defaulted silently: a bad entry produces a specific error naming
  // the person, and blocks saving until fixed.
  const splitInputs = useMemo(() => {
    const weights = new Map<string, number>();
    let problem: string | null = null;
    for (const id of participantIds) {
      const raw = perPerson[id];
      const name = memberName(group, id);
      try {
        if (method === "shares") {
          // Untouched fields show "1"; a cleared field is an error,
          // not a silent 1.
          weights.set(id, parseShareWeight(raw ?? "1"));
        } else if (method === "percentage") {
          // Blank means 0% (the placeholder says so); anything typed
          // must parse exactly.
          weights.set(id, raw === undefined || raw.trim() === "" ? 0 : parsePercentageBps(raw));
        } else if (method === "exact") {
          weights.set(
            id,
            raw === undefined || raw.trim() === "" ? 0 : parseMoneyInput(raw, currency),
          );
        }
      } catch (e) {
        if (!problem) {
          problem = `${name}: ${e instanceof Error ? e.message : "check this entry."}`;
        }
        weights.set(id, 0);
      }
    }
    // Stored weights: shares are sent GCD-reduced so they stay within
    // the server's per-weight cap while preserving ratios exactly.
    const storedWeights = new Map(weights);
    if (method === "shares" && !problem && participantIds.length > 0) {
      const reduced = reduceShareWeights(participantIds.map((id) => weights.get(id) ?? 0));
      participantIds.forEach((id, i) => storedWeights.set(id, reduced[i]!));
    }
    return { weights, storedWeights, problem };
  }, [method, participantIds, perPerson, currency, group]);

  const splitPreview = useMemo(() => {
    if (!convertedMinor || participants.length === 0 || splitInputs.problem) return null;
    try {
      if (method === "equal") return splitEqual(convertedMinor, participantIds);
      if (method === "shares") {
        return splitShares(
          convertedMinor,
          participantIds.map((id) => ({
            memberId: id,
            weight: splitInputs.storedWeights.get(id) ?? 0,
          })),
        );
      }
      if (method === "percentage") {
        return splitPercentage(
          convertedMinor,
          participantIds.map((id) => ({
            memberId: id,
            bps: splitInputs.weights.get(id) ?? 0,
          })),
        );
      }
      // exact: entered in the expense currency, allocated over converted total
      return allocateByWeights(
        convertedMinor,
        participantIds.map((id) => ({
          memberId: id,
          weight: splitInputs.weights.get(id) ?? 0,
        })),
      );
    } catch {
      return null;
    }
  }, [convertedMinor, method, participantIds, splitInputs, participants.length]);

  const exactEnteredMinor = useMemo(
    () =>
      method === "exact"
        ? participantIds.reduce((sum, id) => sum + (splitInputs.weights.get(id) ?? 0), 0)
        : 0,
    [method, participantIds, splitInputs],
  );

  const percentTotalBps = useMemo(
    () =>
      method === "percentage"
        ? participantIds.reduce((sum, id) => sum + (splitInputs.weights.get(id) ?? 0), 0)
        : 0,
    [method, participantIds, splitInputs],
  );

  function validate(): string | null {
    if (!originalMinor || originalMinor <= 0) return "Enter an amount above zero.";
    if (manualRateProblem) return manualRateProblem;
    if (rateLoadingBlocking)
      return "Still fetching the live exchange rate — give it a moment, or enter your own rate.";
    if (convertedMinor === null)
      return `Enter a rate to save this expense: how many ${group.currency} is 1 ${currency} worth?`;
    if (convertedMinor <= 0)
      return `That converts to less than the smallest ${group.currency} amount. Increase the amount or check the rate.`;
    // A typed manual rate more than 25% from the market reference is
    // rejected by the server too; say so here first. A preserved
    // original rate is never deviation-checked: editing a description
    // must not block because the market moved since the expense.
    if (manualDeviationExceeds(25))
      return "That rate is more than 25% away from the market rate, so it cannot be saved. Check the rate and try again.";
    if (convertedMinor > 10_000_000 * 10 ** (getCurrency(group.currency)?.exponent ?? 2))
      return "That amount is above the limit for one expense.";
    if (!description.trim()) return "Add a short description, like “Groceries”.";
    if (participantIds.length === 0) return "Pick at least one person to split with.";
    if (participantIds.length === 1 && participantIds[0] === payerId)
      return "Only the payer is in this split, so nobody owes anything. Add someone else.";
    if (splitInputs.problem) return splitInputs.problem;
    if (method === "exact" && exactEnteredMinor !== originalMinor)
      return `The shares add up to ${formatMoney(exactEnteredMinor, currency, { showCode: currency !== group.currency })}, but the expense is ${formatMoney(originalMinor, currency, { showCode: currency !== group.currency })}.`;
    if (method === "percentage" && percentTotalBps !== 10000) {
      const diffBps = Math.abs(10000 - percentTotalBps);
      return percentTotalBps < 10000
        ? `Percentages add up to ${formatPercentageBps(percentTotalBps)}%. Add ${formatPercentageBps(diffBps)}% more to reach 100%.`
        : `Percentages add up to ${formatPercentageBps(percentTotalBps)}%. Remove ${formatPercentageBps(diffBps)}% to reach 100%.`;
    }
    if (!splitPreview) return "Check the split amounts and try again.";
    return null;
  }

  async function save() {
    if (saving) return;
    const problem = validate();
    if (problem) {
      setError(problem);
      setExpanded(true);
      return;
    }
    const payload: Omit<Expense, "id" | "createdAt"> = {
      groupId: group.id,
      description: description.trim(),
      category,
      amountMinor: convertedMinor!,
      originalAmountMinor: originalMinor!,
      originalCurrency: currency,
      fxRate: effectiveRate ?? "1",
      fxRateSource: rateSource,
      paidByMemberId: payerId,
      splits: splitPreview!.map((s) => ({
        memberId: s.memberId,
        shareMinor: s.shareMinor,
        // Exact parsed weights: basis points (percentage), GCD-reduced
        // scaled shares (shares), entered minor units (exact).
        weight:
          method === "equal" ? null : (splitInputs.storedWeights.get(s.memberId) ?? 0),
      })),
      splitMethod: method,
      date,
      note: note.trim() || undefined,
      createdByMemberId: editing?.createdByMemberId ?? you.id,
    };
    setSaving(true);
    try {
      const saved = editing
        ? await updateExpense({ ...editing, ...payload })
        : await addExpense(payload);
      if (!saved) return; // store already showed the error; keep the sheet open
      if (!editing) {
        try {
          localStorage.removeItem(`tabsy-draft-${group.id}`);
          localStorage.setItem(
            `tabsy-group-prefs-${group.id}`,
            JSON.stringify({ payerId, method, participantIds }),
          );
        } catch {
          // ignore
        }
      }
      haptic("success");
      toast.success(editing ? "Expense updated" : "Expense added", {
        description: `${payload.description} · ${formatMoney(payload.amountMinor, group.currency)}`,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  }


  const rateLabel = preservedRate
    ? rateSource === "group_locked"
      ? "the original rate (this group's locked rate)"
      : rateSource === "manual"
        ? "the original rate (your rate)"
        : "the original rate (market rate when added)"
    : manualRate
      ? "your rate"
      : lockedRate
        ? "this group's locked rate"
        : liveMarketRate
          ? "live market rate"
          : "indicative rate — check it";
  // The rate editor is always reachable when currencies differ, even
  // when no live or indicative rate exists for the pair.
  const showRateEditor = rateEditing || !effectiveRate;

  return (
    <Sheet
      open
      onClose={onClose}
      title={
        editing
          ? `Edit expense · ${group.name}`
          : `Add expense · ${group.emoji} ${group.name}`
      }
    >
      <div className="space-y-4">
        {!editing && switchableGroups && switchableGroups.length > 1 && onSwitchGroup && (
          <label className="flex items-center justify-between gap-3 rounded-[14px] bg-surface2 px-4 py-2.5">
            <span className="text-sm font-medium text-muted">Group</span>
            <select
              value={group.id}
              aria-label="Group for this expense"
              onChange={(e) => {
                const next = switchableGroups.find((g) => g.id === e.target.value);
                if (next) onSwitchGroup(next);
              }}
              className="h-11 min-w-0 max-w-[240px] rounded-[10px] border border-linestrong bg-input px-3 font-semibold text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-mango/60"
            >
              {switchableGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.emoji} {g.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div>
          <div className="flex items-stretch gap-2">
            <label className="sr-only" htmlFor="exp-currency">Currency</label>
            <CurrencyPicker
              id="exp-currency"
              value={currency}
              ariaLabel="Currency"
              preferred={[group.currency, ...(group.lastCurrencyUsed ? [group.lastCurrencyUsed] : [])]}
              onChange={(code) => {
                // Changing currency explicitly re-sources the rate for
                // the new pair (live/locked/indicative/manual).
                setCurrency(code);
                setManualRate(null);
                setRateTouched(true);
                setRateEditing(false);
              }}
              className="h-[64px] w-[132px] shrink-0 rounded-[14px] border border-linestrong bg-surface2 px-3 font-semibold text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-mango/60"
            />
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-xl font-semibold text-muted">
                {getCurrency(currency)?.symbol ?? currency}
              </span>
              <input
                ref={amountRef}
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                inputMode="decimal"
                placeholder="0"
                aria-label="Amount"
                className="amount h-[64px] w-full rounded-[14px] border border-linestrong bg-input pl-11 pr-4 text-[30px] font-extrabold text-ink placeholder:text-muted focus:border-ink focus:outline-none focus:ring-2 focus:ring-mango/60"
              />
            </div>
          </div>

          {foreign && (
            <div className="mt-2 text-sm text-muted">
              {effectiveRate ? (
                <>
                  {convertedMinor !== null && (
                    <>
                      ≈{" "}
                      <span className="amount font-semibold text-ink">
                        {formatMoney(convertedMinor, group.currency)}
                      </span>{" "}
                    </>
                  )}
                  at 1 {currency} = {formatRateForDisplay(effectiveRate)} {group.currency},{" "}
                  {rateLabel}.{" "}
                  <button
                    type="button"
                    className="font-medium text-ink underline underline-offset-2"
                    onClick={() => setRateEditing((v) => !v)}
                  >
                    {showRateEditor ? "Hide rate" : "Use a different rate"}
                  </button>
                </>
              ) : (
                <>
                  No rate available for {currency} yet. Enter a rate below to save this
                  expense.
                </>
              )}
              {liveStatus === "loading" && !preservedRate && !manualRate && !lockedRate && (
                <p className="mt-1.5">Fetching the live exchange rate…</p>
              )}
              {usingIndicativeFallback && liveStatus !== "loading" && (
                <p className="mt-1.5 font-medium text-owe">
                  No live rate is available right now, so this is an indicative rate — check
                  it against what you actually paid before saving. It will be saved as your
                  rate, and it can&apos;t be more than 25% away from the market rate.
                </p>
              )}
              {showRateEditor && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span>1 {currency} =</span>
                  <input
                    value={manualRate ?? effectiveRate ?? ""}
                    onChange={(e) => {
                      setManualRate(e.target.value);
                      setRateTouched(true);
                    }}
                    inputMode="decimal"
                    placeholder={marketRate ? formatRateForDisplay(marketRate) : "0.00"}
                    aria-label={`Rate from ${currency} to ${group.currency}`}
                    className="h-11 w-36 rounded-[10px] border border-linestrong bg-input px-3 text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-mango/60"
                  />
                  <span>{group.currency}</span>
                  {manualRate !== null && (
                    <button
                      type="button"
                      className="font-medium text-ink underline underline-offset-2"
                      onClick={() => {
                        setManualRate(null);
                        // Reset returns to the default for this expense:
                        // the preserved original when editing, otherwise
                        // locked/live/indicative.
                        setRateTouched(
                          !(editing && currency === editing.originalCurrency),
                        );
                      }}
                    >
                      Reset
                    </button>
                  )}
                  {preservedRate && (
                    <button
                      type="button"
                      className="font-medium text-ink underline underline-offset-2"
                      onClick={() => {
                        setManualRate(null);
                        setRateTouched(true);
                      }}
                    >
                      Use today&apos;s live rate instead
                    </button>
                  )}
                </div>
              )}
              {manualRateProblem ? (
                <p className="mt-1.5 font-medium text-owe">{manualRateProblem}</p>
              ) : manualDeviationExceeds(25) ? (
                <p className="mt-1.5 font-medium text-owe">
                  That rate is more than 25% away from the market rate, so this expense cannot be saved with it.
                </p>
              ) : manualDeviationExceeds(20) ? (
                <p className="mt-1.5 font-medium text-owe">
                  That rate is more than 20% away from the market rate. Double-check it before saving.
                </p>
              ) : null}
            </div>
          )}
        </div>

        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What was it for? Groceries, cab, rent…"
          aria-label="Description"
          maxLength={80}
          className={inputClass}
        />

        {!editing && lastExpense && !amount && !description && (
          <button
            type="button"
            onClick={() => {
              haptic("select");
              setAmount(
                formatMinorForInput(
                  lastExpense.originalAmountMinor,
                  lastExpense.originalCurrency,
                ),
              );
              setCurrency(lastExpense.originalCurrency);
              setManualRate(null);
              setRateTouched(false);
              setDescription(lastExpense.description);
              setPickedCategory(lastExpense.category);
              setPayerId(lastExpense.paidByMemberId);
              setParticipantIds(lastExpense.splits.map((s) => s.memberId));
              setMethod(lastExpense.splitMethod);
              // Preserve the split itself, not just its method:
              // shares/percentage/exact weights carry over.
              setPerPerson(seedPerPerson(lastExpense));
              setExpanded(lastExpense.splitMethod !== "equal");
            }}
            className="flex w-full items-center justify-between rounded-[14px] bg-surface2 px-4 py-3 text-left"
          >
            <span className="font-medium">
              Repeat last: {lastExpense.description}
            </span>
            <span className="amount font-bold">
              {formatMoney(lastExpense.amountMinor, group.currency)}
            </span>
          </button>
        )}

        {!editing && recentDescriptions.length > 0 && description.trim().length <= 2 && (
          <div className="flex flex-wrap gap-2" aria-label="Recent descriptions">
            {recentDescriptions
              .filter((d) => d.toLowerCase() !== description.trim().toLowerCase())
              .map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    haptic("tap");
                    setDescription(d);
                  }}
                  className="inline-flex h-11 items-center rounded-full bg-surface2 px-4 text-sm font-medium transition active:translate-y-px"
                >
                  {d}
                </button>
              ))}
          </div>
        )}

        {description.trim().length > 2 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Category">
            {CATEGORIES.map((c) => (
              <Chip
                key={c.name}
                active={category === c.name}
                onClick={() => setPickedCategory(c.name)}
              >
                {c.emoji} {c.name}
              </Chip>
            ))}
          </div>
        )}

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex w-full items-center justify-between rounded-[14px] bg-surface2 px-4 py-3.5 text-left"
        >
          <span className="font-medium">
            Paid by {memberName(group, payerId).toLowerCase() === "you" ? "you" : memberName(group, payerId)},
            split {method === "equal" ? "equally" : method} among {participantIds.length}
          </span>
          <ChevronDown
            size={20}
            strokeWidth={1.75}
            className={`shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}
          />
        </button>

        {expanded && (
          <div className="space-y-5">
            <div>
              <p className="mb-2 text-sm font-medium text-muted">Paid by</p>
              <div className="flex flex-wrap gap-2">
                {pickerMembers.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => { haptic("select"); setPayerId(m.id); }}
                    aria-pressed={payerId === m.id}
                    className={`inline-flex h-11 items-center gap-2 rounded-full border py-1 pl-1 pr-4 font-medium transition ${
                      payerId === m.id
                        ? "border-ink bg-ink text-page"
                        : "border-linestrong bg-surface text-ink hover:border-ink"
                    }`}
                  >
                    <Avatar member={m} size={32} />
                    {m.isYou ? "You" : m.name}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-medium text-muted">Split among</p>
                <span className="flex gap-3 text-sm font-medium">
                  <button type="button" className="inline-flex h-11 items-center px-1 font-semibold underline underline-offset-2" onClick={() => setParticipantIds(activeMembers.map((m) => m.id))}>
                    Select all
                  </button>
                  <button type="button" className="inline-flex h-11 items-center px-1 font-semibold underline underline-offset-2" onClick={() => setParticipantIds([])}>
                    None
                  </button>
                </span>
              </div>
              <ul className="divide-y divide-line">
                {pickerMembers.map((m) => {
                  const included = participantIds.includes(m.id);
                  const share = splitPreview?.find((s) => s.memberId === m.id)?.shareMinor;
                  return (
                    <li key={m.id} className="flex items-center gap-3 py-2.5">
                      <button
                        type="button"
                        aria-pressed={included}
                        aria-label={`${included ? "Remove" : "Add"} ${m.isYou ? "you" : m.name}`}
                        onClick={() => {
                          haptic("select");
                          setParticipantIds((prev) =>
                            included ? prev.filter((id) => id !== m.id) : [...prev, m.id],
                          );
                        }}
                        className={`-m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition`}
                      >
                        <span className={`flex h-7 w-7 items-center justify-center rounded-full border-[1.5px] transition ${included ? "border-ink bg-ink text-page" : "border-linestrong text-transparent"}`}>
                          <Check size={16} strokeWidth={2.5} />
                        </span>
                      </button>
                      <Avatar member={m} size={34} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{m.isYou ? "You" : m.name}</span>
                        {m.placeholder && (
                          <span className="block text-[13px] text-muted">Not on Tabsy yet</span>
                        )}
                      </span>
                      {included && method !== "equal" && (
                        <span className="flex items-center gap-1">
                          <input
                            value={perPerson[m.id] ?? (method === "shares" ? "1" : "")}
                            onChange={(e) =>
                              // Keep exactly what was typed; parsing is
                              // exact and errors are specific, so nothing
                              // is silently stripped or rounded.
                              setPerPerson((prev) => ({
                                ...prev,
                                [m.id]: e.target.value,
                              }))
                            }
                            inputMode="decimal"
                            aria-label={`${m.name} ${method === "exact" ? "amount" : method === "percentage" ? "percent" : "shares"}`}
                            placeholder={method === "percentage" ? "0" : method === "exact" ? "0" : "1"}
                            className="h-11 w-24 rounded-[10px] border border-linestrong bg-input px-3 text-right text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-mango/60"
                          />
                          <span className="w-6 text-sm text-muted">
                            {method === "percentage" ? "%" : method === "shares" ? "×" : currency}
                          </span>
                        </span>
                      )}
                      {included && share !== undefined && (
                        <span className="amount w-24 text-right font-semibold">
                          {formatMoney(share, group.currency)}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
              {method === "exact" && originalMinor !== null && (
                <p className="mt-2 text-sm text-muted">
                  {exactEnteredMinor === originalMinor
                    ? "Shares add up exactly."
                    : `${formatMoney(Math.abs(originalMinor - exactEnteredMinor), currency, { showCode: true })} ${exactEnteredMinor < originalMinor ? "left to assign" : "over the total"}.`}
                </p>
              )}
              {method === "percentage" && !splitInputs.problem && (
                <p className="mt-2 text-sm text-muted">
                  Total so far: {formatPercentageBps(percentTotalBps)}% of 100%.
                  {percentTotalBps < 10000 &&
                    ` Add ${formatPercentageBps(10000 - percentTotalBps)}% more.`}
                  {percentTotalBps > 10000 &&
                    ` Remove ${formatPercentageBps(percentTotalBps - 10000)}%.`}
                </p>
              )}
              {method === "shares" && !splitInputs.problem && (
                <p className="mt-2 text-sm text-muted">
                  Shares can be decimals — 1.5 for a couple plus a child, 0.5 for a
                  half share.
                </p>
              )}
              {splitInputs.problem && (
                <p role="alert" className="mt-2 text-sm font-medium text-owe">
                  {splitInputs.problem}
                </p>
              )}
            </div>

            <div>
              <p className="mb-2 text-sm font-medium text-muted">Split method</p>
              <div className="grid grid-cols-4 gap-1 rounded-[14px] bg-surface2 p-1" role="group" aria-label="Split method">
                {(["equal", "exact", "percentage", "shares"] as SplitMethod[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={method === m}
                    onClick={() => { haptic("select"); setMethod(m); }}
                    className={`h-11 rounded-[10px] text-sm font-semibold capitalize transition ${
                      method === m ? "bg-surface text-ink shadow-[var(--shadow-card)] ring-1 ring-line" : "text-muted hover:text-ink"
                    }`}
                  >
                    {m === "percentage" ? "Percent" : m}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-muted">Date</span>
                <input
                  type="date"
                  value={date}
                  max={todayISO()}
                  onChange={(e) => setDate(e.target.value)}
                  className={inputClass}
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-muted">Note (optional)</span>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Anything to remember"
                  maxLength={140}
                  className={inputClass}
                />
              </label>
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">
            {error}
          </p>
        )}

        <PrimaryButton
          onClick={save}
          className="w-full"
          disabled={
            saving ||
            rateLoadingBlocking ||
            !originalMinor ||
            originalMinor <= 0 ||
            !description.trim()
          }
        >
          {saving ? "Saving…" : editing ? "Save changes" : "Add expense"}
          {convertedMinor !== null && convertedMinor > 0
            ? ` · ${formatMoney(convertedMinor, group.currency)}`
            : ""}
        </PrimaryButton>
      </div>
    </Sheet>
  );
}
