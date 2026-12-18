"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowLeft,
  Plus,
  UserPlus,
  MoreHorizontal,
  ChevronDown,
  MessageCircle,
  Trash2,
  Pencil,
  Archive,
  Share2,
} from "lucide-react";
import {
  Avatar,
  AvatarStack,
  BalanceWords,
  PrimaryButton,
  SecondaryButton,
  Sheet,
  EmptyState,
  inputClass,
} from "@/components/primitives";
import { useTabsy, memberName } from "@/lib/store";
import { haptic } from "@/lib/haptics";
import { categoryEmoji, type Expense, type Group } from "@/lib/types";
import { formatMoney } from "@/lib/money/format";
import { suggestSettlements, pairwiseDebts } from "@/lib/money/balances";
import { AddExpenseSheet } from "./add-expense";
import { SettleSheet, type SettleTarget } from "./settle";
import { InviteSheet } from "./create-group";
import { ContactSuggestions } from "./contacts-ui";
import { markContactUsed } from "@/lib/contacts";

function dayLabel(isoDate: string): string {
  const today = new Date();
  const date = new Date(`${isoDate}T00:00:00`);
  const diff = Math.round(
    (new Date(today.toDateString()).getTime() - new Date(date.toDateString()).getTime()) / 86400000,
  );
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", weekday: "short" });
}

function timeAgo(iso: string): string {
  const mins = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

type Tab = "expenses" | "balances" | "activity";

export function GroupView({ group, onBack }: { group: Group; onBack: () => void }) {
  const store = useTabsy();
  const [tab, setTab] = useState<Tab>("expenses");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [detail, setDetail] = useState<Expense | null>(null);
  const [settleTarget, setSettleTarget] = useState<SettleTarget | null>(null);
  const [settleOpen, setSettleOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [addPersonOpen, setAddPersonOpen] = useState(false);
  const [personName, setPersonName] = useState("");
  const [wrapupOpen, setWrapupOpen] = useState(false);
  const [showPairs, setShowPairs] = useState(false);

  const balances = store.balancesFor(group);
  const you = group.members.find((m) => m.isYou) ?? group.members[0]!;
  const yourNet = balances.get(you.id) ?? 0;
  const expenses = store.expensesFor(group.id);
  const settlements = store.settlementsFor(group.id);
  const activity = store.activityFor(group.id);
  let plan: ReturnType<typeof suggestSettlements> = [];
  try {
    plan = suggestSettlements(balances);
  } catch {
    plan = [];
  }
  const pairs = pairwiseDebts(
    expenses.map((e) => ({ paidBy: e.paidByMemberId, splits: e.splits })),
    settlements
      .filter((s) => !s.voidedAt)
      .map((s) => ({ from: s.fromMemberId, to: s.toMemberId, amountMinor: s.amountMinor })),
  );
  const allSquare = [...balances.values()].every((v) => v === 0) && expenses.length > 0;

  // ALL SQUARE celebration: buzz only on the transition into square
  // (a settlement landing), not when opening an already-square group.
  const wasSquare = useRef<boolean | null>(null);
  useEffect(() => {
    if (wasSquare.current === false && allSquare) haptic("settle");
    wasSquare.current = allSquare;
  }, [allSquare]);
  const totalSpent = expenses.reduce((sum, e) => sum + e.amountMinor, 0);

  type LedgerEntry =
    | { kind: "expense"; date: string; expense: Expense }
    | { kind: "settlement"; date: string; settlement: (typeof settlements)[number] };
  const ledger: LedgerEntry[] = [
    ...expenses.map((expense) => ({ kind: "expense" as const, date: expense.date, expense })),
    ...settlements.map((settlement) => ({
      kind: "settlement" as const,
      date: settlement.date,
      settlement,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const groupedMap = new Map<string, LedgerEntry[]>();
  for (const entry of ledger) {
    const list = groupedMap.get(entry.date) ?? [];
    list.push(entry);
    groupedMap.set(entry.date, list);
  }
  const grouped = [...groupedMap.entries()];

  function openSettle(target: SettleTarget | null) {
    setSettleTarget(target);
    setSettleOpen(true);
  }

  async function deleteWithUndo(expense: Expense) {
    setDetail(null);
    const saved = await store.deleteExpense(expense.id);
    if (!saved) return; // store showed the error
    haptic("error");
    toast("Expense deleted", {
      description: expense.description,
      duration: 8000,
      action: {
        label: "Undo",
        onClick: () => {
          void store.restoreExpense(expense.id).then((restored) => {
            if (restored) toast("Expense restored");
          });
        },
      },
    });
  }

  const suggestions =
    group.type === "flat"
      ? ["Rent", "Wi-Fi", "Groceries"]
      : group.type === "trip"
        ? ["Stay", "Travel", "Food"]
        : ["Dinner", "Cab", "Drinks"];

  return (
    <div className="mx-auto w-full max-w-[760px]">
      <div
        className="relative overflow-hidden rounded-b-[32px] px-5 pb-6 pt-[max(1rem,env(safe-area-inset-top))] text-navy sm:px-7"
        style={{ background: group.color }}
      >
        <div className="flex items-center justify-between">
          <button
            onClick={onBack}
            aria-label="Back to groups"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-navy/15 hover:bg-navy/25 lg:invisible"
          >
            <ArrowLeft size={21} strokeWidth={1.75} />
          </button>
          <div className="flex gap-2">
            <button
              onClick={() => setInviteOpen(true)}
              className="inline-flex h-11 items-center gap-1.5 rounded-full bg-navy/15 hover:bg-navy/25 px-4 font-semibold"
            >
              <UserPlus size={18} strokeWidth={1.75} /> Invite
            </button>
            <button
              onClick={() => setMenuOpen(true)}
              aria-label="Group options"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-navy/15 hover:bg-navy/25"
            >
              <MoreHorizontal size={21} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <h1 className="mt-3 font-display text-[30px] font-extrabold leading-tight tracking-tight">
          {group.emoji} {group.name}
        </h1>
        <p className="mt-4 text-sm font-medium text-navy/85">
          {yourNet === 0 ? "Your position" : yourNet > 0 ? "You're owed" : "You owe"}
        </p>
        <p className="amount text-[52px] font-extrabold leading-[1.02]">
          {yourNet === 0 ? "All square" : formatMoney(Math.abs(yourNet), group.currency)}
        </p>

        {allSquare && (
          <span className="stamp-in pointer-events-none absolute right-6 top-24 rounded-[8px] border-[3px] border-navy/85 px-3 py-1 font-display text-lg font-extrabold lowercase tracking-wide text-navy/80">
            all square · sab barabar
          </span>
        )}

        <div className="mt-4 flex items-center justify-between gap-3">
          <AvatarStack members={group.members} max={5} />
          <span className="text-sm font-medium text-navy/85">
            {group.members.length} {group.members.length === 1 ? "member" : "members"} · {group.currency}
          </span>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <button
            onClick={() => {
              setEditing(null);
              setAddOpen(true);
            }}
            className="flex h-[52px] items-center justify-center gap-2 rounded-[14px] bg-navy font-semibold text-white transition active:translate-y-px"
          >
            <Plus size={20} strokeWidth={2} /> Add expense
          </button>
          <button
            onClick={() => openSettle(null)}
            className="flex h-[52px] items-center justify-center rounded-[14px] border-[1.5px] border-navy font-semibold text-navy transition active:translate-y-px"
          >
            Settle up
          </button>
        </div>
      </div>

      <div className="px-5 sm:px-7">
        <div className="flex gap-7 border-b border-line" role="tablist" aria-label="Group sections">
          {(["expenses", "balances", "activity"] as Tab[]).map((t) => (
            <button
              key={t}
              id={`group-tab-${t}`}
              role="tab"
              aria-selected={tab === t}
              aria-controls={`group-panel-${t}`}
              onClick={() => { haptic("tap"); setTab(t); }}
              className={`-mb-px min-h-11 border-b-2 px-1 py-3.5 font-semibold capitalize transition ${
                tab === t ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {tab === "expenses" && (
          <div className="pb-28" role="tabpanel" id="group-panel-expenses" aria-labelledby="group-tab-expenses">
            {group.members.length === 1 && (
              <div className="mt-5 card rounded-[16px] px-4 py-4">
                <p className="font-semibold">It&rsquo;s just you in here so far.</p>
                <p className="mt-1 text-sm leading-relaxed text-muted">
                  Share the invite link, or add friends by name and start recording expenses right away.
                </p>
                <div className="mt-3 flex gap-2">
                  <button onClick={() => setInviteOpen(true)} className="h-11 rounded-full bg-mango px-5 font-semibold text-navy">
                    Invite friends
                  </button>
                  <button onClick={() => setAddPersonOpen(true)} className="h-11 rounded-full border-[1.5px] border-ink px-5 font-semibold">
                    Add by name
                  </button>
                </div>
              </div>
            )}

            {expenses.length === 0 ? (
              <div className="mt-4 space-y-3">
                <div className="rounded-[20px] border border-dashed border-line px-5 py-6">
                  <p className="font-display text-[20px] font-bold">Expenses will stack up here</p>
                  <p className="mt-1.5 max-w-[52ch] leading-relaxed text-muted">
                    Every bill this group splits lands in this list, newest
                    first, with who paid and how it was divided.{" "}
                    {suggestions.join(", ")} are the usual starts for a{" "}
                    {group.type === "other" ? "group" : group.type}.
                  </p>
                  <div className="mt-4">
                    <PrimaryButton onClick={() => setAddOpen(true)}>Add the first expense</PrimaryButton>
                  </div>
                </div>
                {["Who paid · split equally · amount", "Settlements show here too, once someone pays up"].map(
                  (row) => (
                    <div
                      key={row}
                      className="flex items-center gap-3.5 rounded-[16px] border border-dashed border-line px-4 py-3.5 text-sm text-muted"
                      aria-hidden="true"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface">🧾</span>
                      {row}
                    </div>
                  ),
                )}
              </div>
            ) : (
              grouped.map(([date, dayEntries]) => (
                <section key={date} className="mt-6">
                  <h2 className="text-sm font-semibold text-muted">{dayLabel(date)}</h2>
                  <ul className="mt-1 divide-y divide-line">
                    {dayEntries.map((entry) => {
                      if (entry.kind === "settlement") {
                        const s = entry.settlement;
                        return (
                          <li key={s.id} className="flex items-center gap-3.5 py-3.5">
                            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface text-[17px]">🤝</span>
                            <span className="min-w-0 flex-1">
                              <span className={`block font-medium ${s.voidedAt ? "text-muted line-through" : ""}`}>
                                {memberName(group, s.fromMemberId)} paid {s.toMemberId === you.id ? "you" : memberName(group, s.toMemberId)}
                              </span>
                              <span className="block text-[13px] text-muted">
                                Settlement · {s.method === "upi" ? "UPI" : s.method}
                                {s.voidedAt ? ` · voided${s.voidReason ? `: ${s.voidReason}` : ""}` : ""}
                              </span>
                            </span>
                            <span className="amount shrink-0 font-bold">{formatMoney(s.amountMinor, group.currency)}</span>
                            {!s.voidedAt && (
                              <button
                                onClick={async () => {
                                  const saved = await store.voidSettlement(s.id, "marked void from the group");
                                  if (saved) {
                                    haptic("error");
                                    toast("Settlement voided", { description: "Balances have been updated." });
                                  }
                                }}
                                className="shrink-0 text-sm font-semibold text-owe"
                              >
                                Void
                              </button>
                            )}
                          </li>
                        );
                      }
                      const expense = entry.expense;
                      const yourShare =
                        expense.splits.find((s) => s.memberId === you.id)?.shareMinor ?? 0;
                      const payer = memberName(group, expense.paidByMemberId);
                      const relation =
                        expense.paidByMemberId === you.id
                          ? yourShare > 0
                            ? `You paid, you're owed ${formatMoney(expense.amountMinor - yourShare, group.currency)}`
                            : "You paid"
                          : yourShare > 0
                            ? `${payer} paid, you owe ${formatMoney(yourShare, group.currency)}`
                            : `${payer} paid`;
                      return (
                        <li key={expense.id}>
                          <button
                            onClick={() => setDetail(expense)}
                            className="flex w-full items-center gap-3.5 py-3.5 text-left"
                          >
                            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface text-[19px]">
                              {categoryEmoji(expense.category)}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{expense.description}</span>
                              <span className="block truncate text-[13px] text-muted">{relation}</span>
                              {expense.originalCurrency !== group.currency && (
                                <span className="block text-[13px] text-muted">
                                  {formatMoney(expense.originalAmountMinor, expense.originalCurrency, { showCode: true })} at {expense.fxRate}
                                </span>
                              )}
                            </span>
                            <span className="amount shrink-0 text-[17px] font-bold">
                              {formatMoney(expense.amountMinor, group.currency)}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))
            )}

          </div>
        )}

        {tab === "balances" && (
          <div className="pb-28 pt-2" role="tabpanel" id="group-panel-balances" aria-labelledby="group-tab-balances">
            <ul className="divide-y divide-line">
              {group.members.map((m) => {
                const net = balances.get(m.id) ?? 0;
                return (
                  <li key={m.id} className="flex items-center gap-3 py-3.5">
                    <Avatar member={m} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{m.isYou ? "You" : m.name}</span>
                      {m.placeholder && <span className="block text-[13px] text-muted">Not on Tabsy yet</span>}
                    </span>
                    <BalanceWords
                      netMinor={net}
                      currency={group.currency}
                      perspective={m.isYou ? "you" : "them"}
                      name={m.name}
                      className="text-right"
                    />
                  </li>
                );
              })}
            </ul>

            <h2 className="mt-8 font-display text-xl font-bold">Simplest way to settle</h2>
            {plan.length === 0 ? (
              <p className="mt-2 leading-relaxed text-muted">
                Everyone is square. Nothing needs to move.
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-line">
                {plan.map((t, i) => {
                  const involved = t.from === you.id || t.to === you.id;
                  const debtor = group.members.find((m) => m.id === t.from);
                  const nudge = `Hey ${debtor?.name}, you owe ${formatMoney(t.amountMinor, group.currency)} for ${group.name}. You can pay and mark it here: ${typeof window !== "undefined" ? window.location.origin : ""}/app`;
                  return (
                    <li key={i} className="flex items-center gap-3 py-3.5">
                      <span className="min-w-0 flex-1 leading-snug">
                        <span className="font-medium">
                          {memberName(group, t.from)} {t.from === you.id ? "pay" : "pays"} {t.to === you.id ? "you" : memberName(group, t.to)}
                        </span>{" "}
                        <span className="amount font-bold">{formatMoney(t.amountMinor, group.currency)}</span>
                      </span>
                      {t.to === you.id && debtor && !debtor.isYou && (
                        <a
                          href={`https://wa.me/?text=${encodeURIComponent(nudge)}`}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Nudge ${debtor.name} on WhatsApp`}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface"
                        >
                          <MessageCircle size={19} strokeWidth={1.75} />
                        </a>
                      )}
                      {involved && (
                        <button
                          onClick={() =>
                            openSettle({ fromMemberId: t.from, toMemberId: t.to, amountMinor: t.amountMinor })
                          }
                          className="h-11 shrink-0 rounded-full bg-mango px-5 font-semibold text-navy transition active:translate-y-px"
                        >
                          Settle
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            <button
              onClick={() => setShowPairs((v) => !v)}
              aria-expanded={showPairs}
              className="mt-6 flex items-center gap-1.5 font-semibold"
            >
              Who owes whom, before simplifying
              <ChevronDown size={18} className={`transition-transform ${showPairs ? "rotate-180" : ""}`} />
            </button>
            {showPairs && (
              pairs.length === 0 ? (
                <p className="mt-2 text-muted">No open debts between anyone.</p>
              ) : (
                <ul className="mt-2 divide-y divide-line">
                  {pairs.map((p, i) => (
                    <li key={i} className="flex items-center justify-between py-3">
                      <span>
                        {memberName(group, p.from)} owes {memberName(group, p.to)}
                      </span>
                      <span className="amount font-bold">{formatMoney(p.amountMinor, group.currency)}</span>
                    </li>
                  ))}
                </ul>
              )
            )}
          </div>
        )}

        {tab === "activity" && (
          <div className="pb-28 pt-2" role="tabpanel" id="group-panel-activity" aria-labelledby="group-tab-activity">
            {activity.length === 0 ? (
              <EmptyState line="Nothing has happened in this group yet. The first expense will show up here." />
            ) : (
              <ul className="divide-y divide-line">
                {activity.map((item) => (
                  <li key={item.id} className="py-3.5">
                    <p className="leading-snug">{item.text}</p>
                    <p className="mt-0.5 text-[13px] text-muted">
                      {item.detail ? `${item.detail} · ` : ""}
                      {timeAgo(item.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>


      <AddExpenseSheet
        group={group}
        open={addOpen || editing !== null}
        editing={editing}
        onClose={() => {
          setAddOpen(false);
          setEditing(null);
        }}
      />
      <SettleSheet group={group} open={settleOpen} target={settleTarget} onClose={() => setSettleOpen(false)} />
      <InviteSheet group={group} open={inviteOpen} onClose={() => setInviteOpen(false)} />

      <Sheet open={detail !== null} onClose={() => setDetail(null)} title="Expense">
        {detail && (
          <div className="space-y-4">
            <div>
              <p className="text-[17px] font-medium">
                {categoryEmoji(detail.category)} {detail.description}
              </p>
              <p className="amount mt-1 text-[40px] font-extrabold leading-none">
                {formatMoney(detail.amountMinor, group.currency)}
              </p>
              {detail.originalCurrency !== group.currency && (
                <p className="mt-1.5 text-sm text-muted">
                  {formatMoney(detail.originalAmountMinor, detail.originalCurrency, { showCode: true })} at {detail.fxRate}
                  {detail.fxRateSource === "manual" ? ", entered by hand" : detail.fxRateSource === "group_locked" ? ", group locked rate" : ""}
                </p>
              )}
              <p className="mt-2 text-sm text-muted">
                {memberName(group, detail.paidByMemberId)} paid · {dayLabel(detail.date)} · {detail.category}
                {detail.note ? ` · ${detail.note}` : ""}
              </p>
            </div>
            <ul className="divide-y divide-line">
              {detail.splits.map((split) => {
                const member = group.members.find((m) => m.id === split.memberId);
                if (!member) return null;
                return (
                  <li key={split.memberId} className="flex items-center gap-3 py-2.5">
                    <Avatar member={member} size={34} />
                    <span className="flex-1 font-medium">{member.isYou ? "You" : member.name}</span>
                    <span className="amount font-semibold">{formatMoney(split.shareMinor, group.currency)}</span>
                  </li>
                );
              })}
            </ul>
            <div className="grid grid-cols-2 gap-3">
              <SecondaryButton
                onClick={() => {
                  setEditing(detail);
                  setDetail(null);
                }}
              >
                <Pencil size={18} strokeWidth={1.75} /> Edit
              </SecondaryButton>
              <button
                onClick={() => deleteWithUndo(detail)}
                className="inline-flex h-[52px] items-center justify-center gap-2 rounded-[14px] font-semibold text-owe"
              >
                <Trash2 size={18} strokeWidth={1.75} /> Delete
              </button>
            </div>
          </div>
        )}
      </Sheet>

      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title={group.name}>
        <div className="space-y-1">
          {[
            { label: "Invite friends", icon: UserPlus, action: () => { setMenuOpen(false); setInviteOpen(true); } },
            { label: "Add someone by name", icon: Plus, action: () => { setMenuOpen(false); setAddPersonOpen(true); } },
            { label: "Wrap-up card", icon: Share2, action: () => { setMenuOpen(false); setWrapupOpen(true); } },
            {
              label: "Archive group",
              icon: Archive,
              action: async () => {
                setMenuOpen(false);
                const saved = await store.archiveGroup(group.id);
                if (!saved) return;
                haptic("toggle");
                toast("Group archived", { description: "It stays viewable from your groups." });
                onBack();
              },
            },
          ].map((item) => (
            <button
              key={item.label}
              onClick={item.action}
              className="flex w-full items-center gap-3 rounded-[14px] px-3 py-3.5 text-left font-medium hover:bg-surface2"
            >
              <item.icon size={20} strokeWidth={1.75} />
              {item.label}
            </button>
          ))}
          <p className="px-3 pt-3 text-sm leading-relaxed text-muted">
            Total spent in this group:{" "}
            <span className="amount font-semibold text-ink">{formatMoney(totalSpent, group.currency)}</span>{" "}
            across {expenses.length} {expenses.length === 1 ? "expense" : "expenses"}.
          </p>
        </div>
      </Sheet>

      <Sheet open={addPersonOpen} onClose={() => setAddPersonOpen(false)} title="Add someone by name">
        <div className="space-y-4">
          <p className="leading-relaxed text-muted">
            They don&rsquo;t need an account. Add them by name — or one
            tap from your synced contacts — and record expenses with them
            now; they can join the group later with your invite link.
          </p>
          <input
            value={personName}
            onChange={(e) => setPersonName(e.target.value)}
            placeholder="Their name"
            aria-label="Their name"
            maxLength={40}
            autoFocus
            className={inputClass}
          />
          <ContactSuggestions
            query={personName}
            excludeNames={group.members.map((m) => m.name)}
            groupPeopleNames={[...new Set(store.state.groups.flatMap((g) => g.members.filter((m) => !m.isYou).map((m) => m.name)))]}
            onPick={(picked) => setPersonName(picked)}
          />
          <PrimaryButton
            className="w-full"
            disabled={!personName.trim()}
            onClick={async () => {
              try {
                const member = await store.addPlaceholder(group.id, personName.trim());
                markContactUsed(member.name);
                setPersonName("");
                setAddPersonOpen(false);
                haptic("success");
                toast.success(`${member.name} added`, {
                  description: "Not on Tabsy yet. Nudge them with an invite link.",
                });
              } catch (e) {
                haptic("error");
                toast.error("Could not add them", {
                  description: e instanceof Error ? e.message : "Check your connection and try again.",
                });
              }
            }}
          >
            Add to {group.name}
          </PrimaryButton>
        </div>
      </Sheet>

      <Sheet open={wrapupOpen} onClose={() => setWrapupOpen(false)} title="Wrap-up">
        <div className="space-y-4">
          <div className="rounded-[24px] px-6 py-7 text-navy" style={{ background: group.color }}>
            <p className="font-display text-[26px] font-extrabold">
              {group.emoji} {group.name}
            </p>
            <p className="amount mt-4 text-[44px] font-extrabold leading-none">
              {formatMoney(totalSpent, group.currency)}
            </p>
            <p className="mt-1.5 font-medium text-navy/85">
              across {group.members.length} people · {expenses.length} expenses
            </p>
            <div className="mt-6 space-y-3">
              {group.members.map((m) => {
                const paid = expenses
                  .filter((e) => e.paidByMemberId === m.id)
                  .reduce((sum, e) => sum + e.amountMinor, 0);
                const share = expenses.reduce(
                  (sum, e) => sum + (e.splits.find((s) => s.memberId === m.id)?.shareMinor ?? 0),
                  0,
                );
                const pct = totalSpent > 0 ? Math.max(4, Math.round((paid / totalSpent) * 100)) : 4;
                return (
                  <div key={m.id}>
                    <div className="flex items-baseline justify-between text-sm font-medium">
                      <span>{m.isYou ? "You" : m.name}</span>
                      <span>
                        paid {formatMoney(paid, group.currency)} · share {formatMoney(share, group.currency)}
                      </span>
                    </div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-navy/15">
                      <div className="h-full rounded-full bg-navy" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-6 font-semibold">
              {plan.length === 0
                ? "All settled. Sab barabar."
                : `${plan.length} ${plan.length === 1 ? "payment settles" : "payments settle"} everything.`}
            </p>
          </div>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(
              `${group.name}: ${formatMoney(totalSpent, group.currency)} across ${group.members.length} people. ${plan.length === 0 ? "All settled." : `${plan.length} payments settle everything.`} Tracked on Tabsy: ${typeof window !== "undefined" ? window.location.origin : ""}`,
            )}`}
            target="_blank"
            rel="noreferrer"
            className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-mango font-semibold text-navy"
          >
            <Share2 size={19} strokeWidth={1.75} /> Share wrap-up
          </a>
        </div>
      </Sheet>
    </div>
  );
}
