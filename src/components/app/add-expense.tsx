"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { haptic } from "@/lib/haptics";
import { ChevronDown, Check } from "lucide-react";
import { Sheet, PrimaryButton, Avatar, Chip, inputClass } from "@/components/primitives";
import { useTabsy, todayISO, memberName } from "@/lib/store";
import {
  CATEGORIES,
  suggestCategory,
  type Expense,
  type Group,
  type SplitMethod,
} from "@/lib/types";
import { parseMoneyInput } from "@/lib/money/parse";
import { formatMoney } from "@/lib/money/format";
import { getCurrency, POPULAR_FOR_INDIA } from "@/lib/money/currencies";
import { splitEqual, splitPercentage, splitShares } from "@/lib/money/split";
import { convertMinor } from "@/lib/money/fx";
import { indicativeRate } from "@/lib/fx-rates";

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

export function AddExpenseSheet(props: {
  group: Group;
  open: boolean;
  onClose: () => void;
  editing?: Expense | null;
}) {
  if (!props.open) return null;
  return (
    <AddExpenseForm
      key={`${props.group.id}-${props.editing?.id ?? "new"}`}
      group={props.group}
      onClose={props.onClose}
      editing={props.editing}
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
}: {
  group: Group;
  onClose: () => void;
  editing?: Expense | null;
}) {
  const { addExpense, updateExpense, expensesFor } = useTabsy();
  const you = group.members.find((m) => m.isYou) ?? group.members[0]!;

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
    remembered.payerId && group.members.some((m) => m.id === remembered.payerId)
      ? remembered.payerId
      : null;
  const rememberedParticipants = remembered.participantIds?.filter((id) =>
    group.members.some((m) => m.id === id),
  );
  const editingExponent = editing
    ? (getCurrency(editing.originalCurrency)?.exponent ?? 2)
    : 2;
  const [amount, setAmount] = useState(
    editing
      ? (editing.originalAmountMinor / 10 ** editingExponent).toString()
      : (draft?.amount ?? ""),
  );
  const [currency, setCurrency] = useState(
    editing?.originalCurrency ?? draft?.currency ?? group.lastCurrencyUsed ?? group.currency,
  );
  const [manualRate, setManualRate] = useState<string | null>(
    editing && editing.originalCurrency !== group.currency ? editing.fxRate : null,
  );
  const [rateEditing, setRateEditing] = useState(false);
  const [description, setDescription] = useState(editing?.description ?? draft?.description ?? "");
  const [pickedCategory, setPickedCategory] = useState<string | null>(editing?.category ?? null);
  const category = pickedCategory ?? suggestCategory(description) ?? "Other";
  const [payerId, setPayerId] = useState(editing?.paidByMemberId ?? rememberedPayer ?? you.id);
  const [participantIds, setParticipantIds] = useState<string[]>(
    editing
      ? editing.splits.map((s) => s.memberId)
      : rememberedParticipants && rememberedParticipants.length > 0
        ? rememberedParticipants
        : group.members.map((m) => m.id),
  );
  const [date, setDate] = useState(editing?.date ?? todayISO());
  const [note, setNote] = useState(editing?.note ?? "");
  const [method, setMethod] = useState<SplitMethod>(editing?.splitMethod ?? remembered.method ?? "equal");
  const [perPerson, setPerPerson] = useState<Record<string, string>>(() => {
    if (!editing) return {};
    const seeded: Record<string, string> = {};
    for (const split of editing.splits) {
      if (editing.splitMethod === "percentage") {
        // weight is basis points; fall back to share proportion
        const bps =
          split.weight ??
          (editing.amountMinor > 0
            ? Math.round((split.shareMinor / editing.amountMinor) * 10000)
            : 0);
        seeded[split.memberId] = String(bps / 100);
      } else if (editing.splitMethod === "shares") {
        seeded[split.memberId] = String(split.weight ?? 1);
      } else if (editing.splitMethod === "exact") {
        // weight is the entered amount in the expense currency (minor units)
        const minor = split.weight ?? split.shareMinor;
        seeded[split.memberId] = String(minor / 10 ** editingExponent);
      }
    }
    return seeded;
  });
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


  const lockedRate = group.lockedRates?.[currency];
  const marketRate = indicativeRate(currency, group.currency);
  const effectiveRate =
    currency === group.currency ? "1" : (manualRate ?? lockedRate ?? marketRate);
  const rateSource: Expense["fxRateSource"] = manualRate
    ? "manual"
    : lockedRate
      ? "group_locked"
      : "auto";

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

  const splitPreview = useMemo(() => {
    if (!convertedMinor || participants.length === 0) return null;
    try {
      if (method === "equal") return splitEqual(convertedMinor, participantIds);
      if (method === "shares") {
        return splitShares(
          convertedMinor,
          participantIds.map((id) => ({
            memberId: id,
            weight: Math.max(0, parseInt(perPerson[id] ?? "1", 10) || 0),
          })),
        );
      }
      if (method === "percentage") {
        return splitPercentage(
          convertedMinor,
          participantIds.map((id) => ({
            memberId: id,
            bps: Math.round((parseFloat(perPerson[id] ?? "0") || 0) * 100),
          })),
        );
      }
      // exact: entered in the expense currency, allocated over converted total
      const weights = participantIds.map((id) => {
        let minor = 0;
        try {
          minor = perPerson[id] ? (parseMoneyInput(perPerson[id]!, currency) ?? 0) : 0;
        } catch {
          minor = 0;
        }
        return { memberId: id, weight: minor };
      });
      return allocateByWeights(convertedMinor, weights);
    } catch {
      return null;
    }
  }, [convertedMinor, method, participantIds, perPerson, currency, participants.length]);

  const exactEnteredMinor = useMemo(() => {
    if (method !== "exact") return 0;
    return participantIds.reduce((sum, id) => {
      try {
        return sum + (perPerson[id] ? (parseMoneyInput(perPerson[id]!, currency) ?? 0) : 0);
      } catch {
        return sum;
      }
    }, 0);
  }, [method, participantIds, perPerson, currency]);

  const percentTotal = useMemo(
    () =>
      method === "percentage"
        ? participantIds.reduce((sum, id) => sum + (parseFloat(perPerson[id] ?? "0") || 0), 0)
        : 0,
    [method, participantIds, perPerson],
  );

  function validate(): string | null {
    if (!originalMinor || originalMinor <= 0) return "Enter an amount above zero.";
    if (convertedMinor === null) return "Enter a rate to save this expense.";
    if (convertedMinor <= 0)
      return `That converts to less than the smallest ${group.currency} amount. Increase the amount or check the rate.`;
    if (manualRate && marketRate) {
      const deviation = Math.abs(Number(manualRate) / Number(marketRate) - 1);
      if (!Number.isFinite(deviation) || deviation > 0.25)
        return "That rate is more than 25% away from the market rate, so it cannot be saved. Check the rate and try again.";
    }
    if (convertedMinor > 10_000_000 * 10 ** (getCurrency(group.currency)?.exponent ?? 2))
      return "That amount is above the limit for one expense.";
    if (!description.trim()) return "Add a short description, like “Groceries”.";
    if (participantIds.length === 0) return "Pick at least one person to split with.";
    if (participantIds.length === 1 && participantIds[0] === payerId)
      return "Only the payer is in this split, so nobody owes anything. Add someone else.";
    if (method === "exact" && exactEnteredMinor !== originalMinor)
      return `The shares add up to ${formatMoney(exactEnteredMinor, currency, { showCode: currency !== group.currency })}, but the expense is ${formatMoney(originalMinor, currency, { showCode: currency !== group.currency })}.`;
    if (method === "percentage" && Math.round(percentTotal * 100) !== 10000)
      return `Percentages add up to ${percentTotal.toFixed(2)}%. They need to make 100%.`;
    if (method === "shares" && participantIds.some((id) => (parseInt(perPerson[id] ?? "1", 10) || 0) <= 0))
      return "Everyone in a shares split needs at least 1 share.";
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
        weight:
          method === "percentage"
            ? Math.round((parseFloat(perPerson[s.memberId] ?? "0") || 0) * 100)
            : method === "shares"
              ? parseInt(perPerson[s.memberId] ?? "1", 10) || 1
              : method === "exact"
                ? (() => {
                    try {
                      return perPerson[s.memberId]
                        ? parseMoneyInput(perPerson[s.memberId]!, currency)
                        : 0;
                    } catch {
                      return 0;
                    }
                  })()
                : null,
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

  const currencyOptions = useMemo(() => {
    const recent = group.lastCurrencyUsed ? [group.lastCurrencyUsed] : [];
    const list = [group.currency, ...recent, ...POPULAR_FOR_INDIA];
    return [...new Set(list)];
  }, [group.currency, group.lastCurrencyUsed]);

  const rateDeviation =
    manualRate && marketRate
      ? Math.abs(Number(manualRate) / Number(marketRate) - 1)
      : 0;

  return (
    <Sheet open onClose={onClose} title={editing ? "Edit expense" : "Add expense"}>
      <div className="space-y-4">
        <div>
          <div className="flex items-stretch gap-2">
            <label className="sr-only" htmlFor="exp-currency">Currency</label>
            <select
              id="exp-currency"
              value={currency}
              onChange={(e) => {
                setCurrency(e.target.value);
                setManualRate(null);
              }}
              className="h-[64px] shrink-0 rounded-[14px] border border-linestrong bg-surface2 px-3 font-semibold text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-mango/60"
            >
              {currencyOptions.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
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

          {currency !== group.currency && (
            <div className="mt-2 text-sm text-muted">
              {convertedMinor !== null && effectiveRate ? (
                <>
                  ≈{" "}
                  <span className="amount font-semibold text-ink">
                    {formatMoney(convertedMinor, group.currency)}
                  </span>{" "}
                  at 1 {currency} = {effectiveRate} {group.currency}
                  {rateSource === "group_locked"
                    ? ", this group's locked rate"
                    : rateSource === "manual"
                      ? ", your rate"
                      : ", indicative rate"}
                  .{" "}
                  <button
                    type="button"
                    className="font-medium text-ink underline underline-offset-2"
                    onClick={() => setRateEditing((v) => !v)}
                  >
                    {rateEditing ? "Hide rate" : "Use a different rate"}
                  </button>
                </>
              ) : (
                "No rate available for this currency. Enter a rate to save."
              )}
              {rateEditing && (
                <div className="mt-2 flex items-center gap-2">
                  <span>1 {currency} =</span>
                  <input
                    value={manualRate ?? effectiveRate ?? ""}
                    onChange={(e) => setManualRate(e.target.value.replace(/[^0-9.]/g, ""))}
                    inputMode="decimal"
                    aria-label={`Rate from ${currency} to ${group.currency}`}
                    className="h-11 w-32 rounded-[10px] border border-linestrong bg-input px-3 text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-mango/60"
                  />
                  <span>{group.currency}</span>
                  {manualRate && (
                    <button
                      type="button"
                      className="font-medium text-ink underline underline-offset-2"
                      onClick={() => setManualRate(null)}
                    >
                      Reset
                    </button>
                  )}
                </div>
              )}
              {rateDeviation > 0.25 ? (
                <p className="mt-1.5 font-medium text-owe">
                  That rate is more than 25% away from the market rate, so this expense cannot be saved with it.
                </p>
              ) : rateDeviation > 0.2 ? (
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
              const exp = getCurrency(lastExpense.originalCurrency)?.exponent ?? 2;
              setAmount((lastExpense.originalAmountMinor / 10 ** exp).toString());
              setCurrency(lastExpense.originalCurrency);
              setDescription(lastExpense.description);
              setPickedCategory(lastExpense.category);
              setPayerId(lastExpense.paidByMemberId);
              setParticipantIds(lastExpense.splits.map((s) => s.memberId));
              setMethod(lastExpense.splitMethod);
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
                {group.members.map((m) => (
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
                  <button type="button" className="inline-flex h-11 items-center px-1 font-semibold underline underline-offset-2" onClick={() => setParticipantIds(group.members.map((m) => m.id))}>
                    Select all
                  </button>
                  <button type="button" className="inline-flex h-11 items-center px-1 font-semibold underline underline-offset-2" onClick={() => setParticipantIds([])}>
                    None
                  </button>
                </span>
              </div>
              <ul className="divide-y divide-line">
                {group.members.map((m) => {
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
                              setPerPerson((prev) => ({
                                ...prev,
                                [m.id]: e.target.value.replace(/[^0-9.]/g, ""),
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
              {method === "percentage" && (
                <p className="mt-2 text-sm text-muted">
                  Total so far: {percentTotal.toFixed(2)}% of 100%.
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
          disabled={saving || !originalMinor || originalMinor <= 0 || !description.trim()}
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
