"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { haptic } from "@/lib/haptics";
import { Copy, Check, MessageCircle } from "lucide-react";
import { Sheet, PrimaryButton, SecondaryButton, Avatar, Chip, inputClass } from "@/components/primitives";
import { useTabsy, todayISO, memberName } from "@/lib/store";
import type { Group, SettlementMethod } from "@/lib/types";
import { parseMoneyInput } from "@/lib/money/parse";
import { formatMoney } from "@/lib/money/format";
import { getCurrency } from "@/lib/money/currencies";
import { buildUpiLink, validateVpa } from "@/lib/upi";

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
  const { recordSettlement, mode, updateMemberUpi } = useTabsy();
  const you = group.members.find((m) => m.isYou) ?? group.members[0]!;
  const exponent = getCurrency(group.currency)?.exponent ?? 2;
  const [fromId, setFromId] = useState(target?.fromMemberId ?? you.id);
  const [toId, setToId] = useState(
    target?.toMemberId ?? group.members.find((m) => !m.isYou)?.id ?? "",
  );
  const [amount, setAmount] = useState(
    target ? (target.amountMinor / 10 ** exponent).toString() : "",
  );
  const [method, setMethod] = useState<SettlementMethod>(
    group.currency === "INR" ? "upi" : "bank",
  );
  const [awaitingConfirm, setAwaitingConfirm] = useState(false);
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
  // Real UPI links only for the user's own data (cloud or device) and
  // only to a valid VPA the user entered — demo seed VPAs are fake.
  const canUpi =
    mode !== "demo" &&
    !receiverIsYou &&
    group.currency === "INR" &&
    receiver?.upiId &&
    validateVpa(receiver.upiId) &&
    amountMinor !== null &&
    amountMinor > 0;

  const upiLink = canUpi
    ? buildUpiLink({
        vpa: receiver!.upiId!,
        name: receiver!.isYou ? "Tabsy settlement" : receiver!.name,
        amountMinor: amountMinor!,
        note: `${group.name} on Tabsy`,
      })
    : null;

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
      toast.success("Settlement recorded", {
        description: `${memberName(group, fromId)} paid ${memberName(group, toId)} ${formatMoney(amountMinor, group.currency)}`,
      });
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
                <option key={m.id} value={m.id}>{m.isYou ? "You" : m.name}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-muted">To</span>
            <select value={toId} onChange={(e) => setToId(e.target.value)} className={inputClass}>
              {group.members.map((m) => (
                <option key={m.id} value={m.id}>{m.isYou ? "You" : m.name}</option>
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
              Tabsy can&rsquo;t see your UPI app, so only record it once the payment has gone through.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <PrimaryButton onClick={() => record("upi")} disabled={saving}>
                {saving ? "Saving…" : "Yes, record it"}
              </PrimaryButton>
              <SecondaryButton onClick={() => setAwaitingConfirm(false)}>Not yet</SecondaryButton>
            </div>
          </div>
        ) : (
          <>
            {canUpi && upiLink && (
              <div className="space-y-3">
                <a
                  href={upiLink}
                  onClick={() => setTimeout(() => setAwaitingConfirm(true), 400)}
                  className="flex h-[52px] w-full items-center justify-center rounded-[14px] bg-mango px-6 font-semibold text-navy transition active:translate-y-px"
                >
                  Pay {formatMoney(amountMinor!, group.currency)} via UPI
                </a>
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
              </div>
            )}

            {mode === "demo" && group.currency === "INR" && (
              <p className="text-sm text-muted">
                Demo data uses fake UPI IDs, so no real payment can be opened
                here. Record the settlement below to see how it works.
              </p>
            )}
            {mode !== "demo" && receiverIsYou && group.currency === "INR" && (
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
            {mode === "device" && group.currency === "INR" && receiver && !receiverIsYou && !validateVpa(receiver.upiId ?? "") && (
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-muted">
                  {receiver.name}&rsquo;s UPI ID (optional)
                </span>
                <input
                  defaultValue={receiver.upiId ?? ""}
                  key={receiver.id}
                  onChange={(e) => updateMemberUpi(group.id, receiver.id, e.target.value.trim())}
                  placeholder="theirname@okhdfcbank"
                  autoCapitalize="none"
                  autoCorrect="off"
                  aria-label={`${receiver.name}'s UPI ID`}
                  className={inputClass}
                />
                <span className="mt-1 block text-[13px] text-muted">
                  Saved on this device only. Add it and the Pay via UPI
                  button appears with the exact amount.
                </span>
              </label>
            )}

            <div>
              <p className="mb-2 text-sm font-medium text-muted">Paid another way?</p>
              <div className="flex flex-wrap gap-2">
                {(["upi", "cash", "bank", "other"] as SettlementMethod[]).map((m) => (
                  <Chip key={m} active={method === m} onClick={() => setMethod(m)}>
                    {m === "upi" ? "UPI" : m === "cash" ? "Cash" : m === "bank" ? "Bank transfer" : "Other"}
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
