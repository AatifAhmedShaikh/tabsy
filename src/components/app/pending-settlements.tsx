"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Check, Clock, X } from "lucide-react";
import { useTabsy, memberName } from "@/lib/store";
import { haptic } from "@/lib/haptics";
import { formatMoney } from "@/lib/money/format";
import type { Group } from "@/lib/types";

/**
 * Pending settlements: payer claims they paid; balances do not move
 * until the receiver confirms. Receiver gets Confirm / Reject; payer
 * sees "waiting"; everyone else sees it is in flight.
 */
export function PendingSettlements({ group }: { group: Group }) {
  const store = useTabsy();
  const [busyId, setBusyId] = useState<string | null>(null);
  const you = group.members.find((m) => m.isYou);
  const pending = store
    .settlementsFor(group.id)
    .filter((s) => s.status === "pending");
  if (pending.length === 0 || !you) return null;

  async function act(id: string, kind: "confirm" | "reject") {
    setBusyId(id);
    const saved =
      kind === "confirm"
        ? await store.confirmSettlement(id)
        : await store.rejectSettlement(id);
    setBusyId(null);
    if (!saved) return; // store showed the error
    haptic(kind === "confirm" ? "settle" : "error");
    toast.success(
      kind === "confirm" ? "Settlement confirmed" : "Claim rejected",
      {
        description:
          kind === "confirm"
            ? "Balances have been updated."
            : "It never counted in balances, and still doesn't.",
      },
    );
  }

  return (
    <section aria-label="Pending settlements" className="mt-5">
      <h2 className="flex items-center gap-2 font-display text-xl font-bold">
        <Clock size={19} strokeWidth={1.75} /> Waiting to be confirmed
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        These don&rsquo;t count in balances until the person who received
        the money confirms.
      </p>
      <ul className="mt-2 divide-y divide-line">
        {pending.map((s) => {
          const youReceive = s.toMemberId === you.id;
          const youPaid = s.fromMemberId === you.id;
          return (
            <li key={s.id} className="py-3.5">
              <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1 leading-snug">
                  <span className="font-medium">
                    {memberName(group, s.fromMemberId)}{" "}
                    {s.fromMemberId === you.id ? "say you paid" : "says they paid"}{" "}
                    {youReceive ? "you" : memberName(group, s.toMemberId)}
                  </span>{" "}
                  <span className="amount font-bold">
                    {formatMoney(s.amountMinor, group.currency)}
                  </span>
                  <span className="block text-[13px] text-muted">
                    {s.method === "upi"
                      ? "UPI"
                      : s.method === "venmo"
                        ? "Venmo"
                        : s.method === "cashapp"
                          ? "Cash App"
                          : s.method}
                    {s.source === "settle_link" ? " · via settle link" : ""}
                    {" · pending"}
                  </span>
                </span>
                {youReceive && (
                  <span className="flex shrink-0 gap-2">
                    <button
                      disabled={busyId === s.id}
                      onClick={() => void act(s.id, "confirm")}
                      className="inline-flex h-11 items-center gap-1.5 rounded-full bg-mango px-4 font-semibold text-navy transition active:translate-y-px disabled:opacity-40"
                    >
                      <Check size={17} strokeWidth={2} /> Confirm
                    </button>
                    <button
                      disabled={busyId === s.id}
                      onClick={() => void act(s.id, "reject")}
                      aria-label="Reject this settlement claim"
                      className="flex h-11 w-11 items-center justify-center rounded-full border-[1.5px] border-ink font-semibold transition active:translate-y-px disabled:opacity-40"
                    >
                      <X size={17} strokeWidth={2} />
                    </button>
                  </span>
                )}
              </div>
              {youPaid && (
                <p className="mt-1 text-[13px] text-muted">
                  Waiting for {memberName(group, s.toMemberId)} to confirm
                  they received it.
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
