"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { haptic } from "@/lib/haptics";
import { Copy, Check, MessageCircle } from "lucide-react";
import { Sheet, PrimaryButton, SecondaryButton, Avatar, Chip, inputClass } from "@/components/primitives";
import { useTabsy, todayISO, memberName } from "@/lib/store";
import { isActiveMember, type Group, type SettlementMethod } from "@/lib/types";
import { parseMoneyInput } from "@/lib/money/parse";
import { formatMoney } from "@/lib/money/format";
import { getCurrency } from "@/lib/money/currencies";
import { buildUpiLink, validateVpa } from "@/lib/upi";
import {
  buildCashAppLink,
  buildVenmoLink,
  validateCashAppTag,
  validateVenmoUsername,
} from "@/lib/payments";

export interface SettleTarget {
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
}

export function SettleSheet(props: {
  group: Group;
  open: boolean;
  onClose: () => void;
  target: SettleTarget | null;
}) {
  if (!props.open) return null;
  const t = props.target;
  return (
    <SettleForm
      key={`${props.group.id}-${t ? `${t.fromMemberId}-${t.toMemberId}-${t.amountMinor}` : "custom"}`}
      group={props.group}
      onClose={props.onClose}
      target={props.target}
    />
  );
}

function SettleForm({
  group,
  onClose,
  target,
}: {
  group: Group;
  onClose: () => void;
  target: SettleTarget | null;
}) {
  const { recordSettlement, mode, balancesFor } = useTabsy();
  const you = group.members.find((m) => m.isYou) ?? group.members[0]!;
  const exponent = getCurrency(group.currency)?.exponent ?? 2;
  // No explicit target (header "Settle up"): default to the payment
  // that actually settles you — if you're owed, the biggest debtor
  // pays you; if you owe, you pay the biggest creditor. Amount is
  // capped at the smaller side so it never overshoots.
  const [fallback] = useState<SettleTarget | null>(() => {
    if (target) return null;
    const balances = balancesFor(group);
    const yourNet = balances.get(you.id) ?? 0;
    if (yourNet === 0) return null;
    const others = group.members.filter((m) => m.id !== you.id);
    if (yourNet > 0) {
      const debtor = others
        .filter((m) => (balances.get(m.id) ?? 0) < 0)
        .sort((a, b) => (balances.get(a.id) ?? 0) - (balances.get(b.id) ?? 0))[0];
      if (!debtor) return null;
      return {
        fromMemberId: debtor.id,
        toMemberId: you.id,
        amountMinor: Math.min(yourNet, -(balances.get(debtor.id) ?? 0)),
      };
    }
    const creditor = others
      .filter((m) => (balances.get(m.id) ?? 0) > 0)
      .sort((a, b) => (balances.get(b.id) ?? 0) - (balances.get(a.id) ?? 0))[0];
    if (!creditor) return null;
    return {
      fromMemberId: you.id,
      toMemberId: creditor.id,
      amountMinor: Math.min(-yourNet, balances.get(creditor.id) ?? 0),
    };
  });
  const effectiveTarget = target ?? fallback;
  const [fromId, setFromId] = useState(effectiveTarget?.fromMemberId ?? you.id);
  const [toId, setToId] = useState(
    effectiveTarget?.toMemberId ?? group.members.find((m) => !m.isYou && isActiveMember(m))?.id ?? "",
  );
  const [amount, setAmount] = useState(
    effectiveTarget ? (effectiveTarget.amountMinor / 10 ** exponent).toString() : "",
  );
  const [method, setMethod] = useState<SettlementMethod>(
    group.currency === "INR" ? "upi" : group.currency === "USD" ? "venmo" : "bank",
  );
  // Which payment app we handed off to, while we wait to ask "did you pay?"
  const [awaitingConfirm, setAwaitingConfirm] = useState<SettlementMethod | null>(null);
  const [qrState, setQrState] = useState<{ link: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);


  const amountMinor = useMemo(() => {
    try {
      return amount ? parseMoneyInput(amount, group.currency) : null;
    } catch {
      return null;
    }
  }, [amount, group.currency]);

  const receiver = group.members.find((m) => m.id === toId);
  const payer = group.members.find((m) => m.id === fromId);
  const receiverIsYou = Boolean(receiver?.isYou);
  // Real payment links only for the user's own data (cloud) and only to
  // a valid handle the receiver entered — demo seed handles are fake.
  // UPI settles INR groups; Venmo and Cash App settle USD groups. Every
  // applicable option is shown; Tabsy never claims any of them worked.
  const canPay =
    mode !== "demo" &&
    !receiverIsYou &&
    receiver !== undefined &&
    amountMinor !== null &&
    amountMinor > 0;
  const payOptions: { method: SettlementMethod; label: string; href: string }[] = [];
  if (canPay && group.currency === "INR" && receiver.upiId && validateVpa(receiver.upiId)) {
    payOptions.push({
      method: "upi",
      label: `Pay ${formatMoney(amountMinor, group.currency)} via UPI`,
      href: buildUpiLink({
        vpa: receiver.upiId,
        name: receiver.name,
        amountMinor,
        note: `${group.name} on Tabsy`,
      }),
    });
  }
  if (canPay && group.currency === "USD" && receiver.venmoUsername && validateVenmoUsername(receiver.venmoUsername)) {
    payOptions.push({
      method: "venmo",
      label: `Pay ${formatMoney(amountMinor, group.currency)} via Venmo`,
      href: buildVenmoLink({
        username: receiver.venmoUsername,
        amountMinor,
        note: `${group.name} on Tabsy`,
      }),
    });
  }
  if (canPay && group.currency === "USD" && receiver.cashAppTag && validateCashAppTag(receiver.cashAppTag)) {
    payOptions.push({
      method: "cashapp",
      label: `Pay ${formatMoney(amountMinor, group.currency)} via Cash App`,
      href: buildCashAppLink({ cashtag: receiver.cashAppTag, amountMinor }),
    });
  }
  const upiLink = payOptions.find((o) => o.method === "upi")?.href ?? null;

  const qr = qrState && qrState.link === upiLink ? qrState.url : null;
  useEffect(() => {
    if (!upiLink) return;
    let cancelled = false;
    import("qrcode")
      .then((QR) => QR.toDataURL(upiLink, { width: 220, margin: 1 }))
      .then((url) => {
        if (!cancelled) setQrState({ link: upiLink, url });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [upiLink]);

  async function record(paidMethod: SettlementMethod) {
    if (saving) return;
    if (!amountMinor || amountMinor <= 0) {
      setError("Enter an amount above zero.");
      return;
    }
    if (fromId === toId) {
      setError("Pick two different people.");
      return;
    }
    setSaving(true);
    try {
      const saved = await recordSettlement({
        groupId: group.id,
        fromMemberId: fromId,
        toMemberId: toId,
        amountMinor,
        originalAmountMinor: amountMinor,
        originalCurrency: group.currency,
        fxRate: "1",
        method: paidMethod,
        date: todayISO(),
        recordedByMemberId: you.id,
      });
      if (!saved) return; // store showed the error; keep the sheet open
      haptic("success");
      const receiverMember = group.members.find((m) => m.id === toId);
      const pendingConfirm =
        mode === "cloud" &&
        receiverMember &&
        !receiverMember.placeholder &&
        !receiverMember.isYou;
      toast.success(
        pendingConfirm ? "Marked as paid" : "Settlement recorded",
        {
          description: pendingConfirm
            ? `${receiverMember.name} needs to confirm before balances update.`
            : `${memberName(group, fromId)} paid ${memberName(group, toId)} ${formatMoney(amountMinor, group.currency)}`,
        },
      );
      onClose();
    } finally {
      setSaving(false);
    }
  }

  const nudgeText = payer
    ? `Hey ${payer.name}, you owe ${amountMinor ? formatMoney(amountMinor, group.currency) : ""} for ${group.name}. You can pay and mark it here: ${typeof window !== "undefined" ? window.location.origin : ""}/app`
    : "";

  return (
    <Sheet open onClose={onClose} title="Settle up">
      <div className="space-y-5">
        <div className="flex items-center justify-center gap-4 py-1">
          <span className="flex flex-col items-center gap-1.5">
            {payer && <Avatar member={payer} size={52} />}
            <span className="text-sm font-medium">{payer?.isYou ? "You" : payer?.name}</span>
          </span>
          <span className="pb-6 text-muted" aria-hidden="true">pays</span>
          <span className="flex flex-col items-center gap-1.5">
            {receiver && <Avatar member={receiver} size={52} />}
            <span className="text-sm font-medium">{receiver?.isYou ? "You" : receiver?.name}</span>
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-muted">From</span>
            <select value={fromId} onChange={(e) => setFromId(e.target.value)} className={inputClass}>
              {group.members.map((m) => (
                <option key={m.id} value={m.id}>{m.isYou ? "You" : m.name}{isActiveMember(m) ? "" : ` (${m.status})`}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-muted">To</span>
            <select value={toId} onChange={(e) => setToId(e.target.value)} className={inputClass}>
              {group.members.map((m) => (
                <option key={m.id} value={m.id}>{m.isYou ? "You" : m.name}{isActiveMember(m) ? "" : ` (${m.status})`}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="relative">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-xl font-semibold text-muted">
            {getCurrency(group.currency)?.symbol ?? group.currency}
          </span>
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
            inputMode="decimal"
            placeholder="0"
            aria-label="Settlement amount"
            className="amount h-[64px] w-full rounded-[14px] border border-linestrong bg-input pl-11 pr-4 text-[30px] font-extrabold text-ink placeholder:text-muted focus:border-ink focus:outline-none focus:ring-2 focus:ring-mango/60"
          />
        </div>

        {awaitingConfirm ? (
          <div className="rounded-[16px] bg-surface2 px-4 py-4">
            <p className="font-semibold">
              Did you pay {receiver?.isYou ? "yourself" : receiver?.name}{" "}
              {amountMinor ? formatMoney(amountMinor, group.currency) : ""}?
            </p>
            <p className="mt-1 text-sm text-muted">
              Tabsy can&rsquo;t see your payment app, so only record it once the payment has gone through.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <PrimaryButton onClick={() => record(awaitingConfirm)} disabled={saving}>
                {saving ? "Saving…" : "Yes, record it"}
              </PrimaryButton>
              <SecondaryButton onClick={() => setAwaitingConfirm(null)}>Not yet</SecondaryButton>
            </div>
          </div>
        ) : (
          <>
            {payOptions.length > 0 && (
              <div className="space-y-3">
                {payOptions.map((option, index) => (
                  <a
                    key={option.method}
                    href={option.href}
                    {...(option.method === "upi"
                      ? {}
                      : { target: "_blank", rel: "noreferrer" })}
                    onClick={() =>
                      setTimeout(() => setAwaitingConfirm(option.method), 400)
                    }
                    className={
                      index === 0
                        ? "flex h-[52px] w-full items-center justify-center rounded-[14px] bg-mango px-6 font-semibold text-navy transition active:translate-y-px"
                        : "flex h-[52px] w-full items-center justify-center rounded-[14px] border-[1.5px] border-ink px-6 font-semibold text-ink transition active:translate-y-px"
                    }
                  >
                    {option.label}
                  </a>
                ))}
                {upiLink && (
                <div className="hidden items-center gap-4 rounded-[16px] bg-surface2 px-4 py-3 sm:flex">
                  {qr && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={qr} alt="UPI QR code" width={92} height={92} className="rounded-[8px] bg-white p-1" />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-medium">On a computer? Scan with any UPI app.</p>
                    <button
                      type="button"
                      className="mt-1.5 inline-flex items-center gap-1.5 text-sm font-semibold underline underline-offset-2"
                      onClick={async () => {
                        await navigator.clipboard.writeText(receiver!.upiId!);
                        setCopied(true);
                      }}
                    >
                      {copied ? <Check size={15} /> : <Copy size={15} />}
                      {copied ? "Copied" : `Copy ${receiver!.upiId}`}
                    </button>
                  </div>
                </div>
                )}
              </div>
            )}

            {mode === "demo" && (group.currency === "INR" || group.currency === "USD") && (
              <p className="text-sm text-muted">
                Demo data uses fake payment handles, so no real payment can
                be opened here. Record the settlement below to see how it
                works.
              </p>
            )}
            {mode !== "demo" && receiverIsYou && (
              <p className="text-sm text-muted">
                This payment is coming to you, so there is nothing to pay here.
                Once {payer?.name ?? "they"} has paid you, record it below.
              </p>
            )}
            {mode === "cloud" && group.currency === "INR" && receiver && !receiverIsYou && !receiver.upiId && (
              <p className="text-sm text-muted">
                {receiver.name} has no UPI ID saved, so pay another way and record it below.
              </p>
            )}
            {mode === "cloud" && group.currency === "USD" && receiver && !receiverIsYou && !receiver.venmoUsername && !receiver.cashAppTag && (
              <p className="text-sm text-muted">
                {receiver.name} has no Venmo username or $cashtag saved, so
                pay another way and record it below.
              </p>
            )}

            <div>
              <p className="mb-2 text-sm font-medium text-muted">Paid another way?</p>
              <div className="flex flex-wrap gap-2">
                {(
                  group.currency === "INR"
                    ? (["upi", "cash", "bank", "other"] as SettlementMethod[])
                    : group.currency === "USD"
                      ? (["venmo", "cashapp", "cash", "bank", "other"] as SettlementMethod[])
                      : (["cash", "bank", "other"] as SettlementMethod[])
                ).map((m) => (
                  <Chip key={m} active={method === m} onClick={() => setMethod(m)}>
                    {m === "upi"
                      ? "UPI"
                      : m === "venmo"
                        ? "Venmo"
                        : m === "cashapp"
                          ? "Cash App"
                          : m === "cash"
                            ? "Cash"
                            : m === "bank"
                              ? "Bank transfer"
                              : "Other"}
                  </Chip>
                ))}
              </div>
            </div>

            {error && (
              <p role="alert" className="rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">{error}</p>
            )}

            <PrimaryButton onClick={() => record(method)} className="w-full" disabled={saving}>
              {saving ? "Saving…" : "Record payment"}
            </PrimaryButton>

            {payer && !payer.isYou && (
              <a
                href={`https://wa.me/?text=${encodeURIComponent(nudgeText)}`}
                target="_blank"
                rel="noreferrer"
                className="flex h-12 w-full items-center justify-center gap-2 rounded-[14px] border-[1.5px] border-ink font-semibold text-ink"
              >
                <MessageCircle size={19} strokeWidth={1.75} />
                Nudge {payer.name} on WhatsApp
              </a>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
