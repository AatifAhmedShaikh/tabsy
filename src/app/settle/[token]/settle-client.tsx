"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Check, Copy } from "lucide-react";
import { haptic } from "@/lib/haptics";
import { Logo, PrimaryButton, SecondaryButton } from "@/components/primitives";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/client";
import { hexFromColorKey } from "@/lib/cloud";
import { formatMoney } from "@/lib/money/format";
import { buildUpiLink, validateVpa } from "@/lib/upi";
import {
  buildCashAppLink,
  buildVenmoLink,
  validateCashAppTag,
  validateVenmoUsername,
} from "@/lib/payments";
import type { SettlementMethod } from "@/lib/types";

interface Preview {
  group_name: string;
  group_emoji: string;
  group_color: string;
  currency: string;
  member_name: string;
  payee_name: string;
  amount_minor: number;
  payee_upi_id: string | null;
  payee_venmo_username: string | null;
  payee_cash_app_tag: string | null;
  claim_status: "open" | "pending" | "square";
  expires_at: string;
}

/**
 * No-account settle page. The token holder sees exactly one person's
 * amount owed to one named payee, that payee's payment handles, and an
 * "I've paid" button. The amount is computed server-side; claiming
 * creates a pending settlement the payee confirms in the app — this
 * page can never move a balance on its own.
 */
export function SettleLinkClient({ token }: { token: string }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "invalid">(
    isSupabaseConfigured ? "loading" : "invalid",
  );
  const [claiming, setClaiming] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [awaitingConfirm, setAwaitingConfirm] = useState<SettlementMethod | null>(
    null,
  );

  const load = useCallback(async () => {
    const { data, error } = await createClient().rpc(
      "get_settle_link_preview",
      { p_token: token },
    );
    const row = (data as Preview[] | null)?.[0];
    if (error || !row) {
      setStatus("invalid");
      return;
    }
    setPreview({ ...row, amount_minor: Number(row.amount_minor) });
    setStatus("ready");
  }, [token]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load().catch(() => {
      if (!cancelled) setStatus("invalid");
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function claim(method: SettlementMethod) {
    if (claiming) return;
    setClaiming(true);
    try {
      const { data, error } = await createClient().rpc("claim_settlement", {
        p_token: token,
        p_method: method,
      });
      if (error) throw error;
      const row = (
        data as { settlement_id: string; status: string }[] | null
      )?.[0];
      if (!row) throw new Error("Could not record that. Try again.");
      haptic("success");
      setClaimed(true);
      setAwaitingConfirm(null);
      toast.success("Marked as paid", {
        description: preview
          ? `${preview.payee_name} just needs to confirm it in Tabsy.`
          : "The receiver just needs to confirm it in Tabsy.",
      });
      void load();
    } catch (e) {
      haptic("error");
      toast.error("Could not mark it paid", {
        description:
          e instanceof Error
            ? e.message
            : "Check your connection and try again.",
      });
    } finally {
      setClaiming(false);
    }
  }

  const payOptions: { method: SettlementMethod; label: string; href: string }[] =
    [];
  if (preview && preview.amount_minor > 0 && preview.claim_status === "open") {
    const note = `${preview.group_name} on Tabsy`;
    if (
      preview.currency === "INR" &&
      preview.payee_upi_id &&
      validateVpa(preview.payee_upi_id)
    ) {
      payOptions.push({
        method: "upi",
        label: `Pay ${formatMoney(preview.amount_minor, preview.currency)} via UPI`,
        href: buildUpiLink({
          vpa: preview.payee_upi_id,
          name: preview.payee_name,
          amountMinor: preview.amount_minor,
          note,
        }),
      });
    }
    if (
      preview.currency === "USD" &&
      preview.payee_venmo_username &&
      validateVenmoUsername(preview.payee_venmo_username)
    ) {
      payOptions.push({
        method: "venmo",
        label: `Pay ${formatMoney(preview.amount_minor, preview.currency)} via Venmo`,
        href: buildVenmoLink({
          username: preview.payee_venmo_username,
          amountMinor: preview.amount_minor,
          note,
        }),
      });
    }
    if (
      preview.currency === "USD" &&
      preview.payee_cash_app_tag &&
      validateCashAppTag(preview.payee_cash_app_tag)
    ) {
      payOptions.push({
        method: "cashapp",
        label: `Pay ${formatMoney(preview.amount_minor, preview.currency)} via Cash App`,
        href: buildCashAppLink({
          cashtag: preview.payee_cash_app_tag,
          amountMinor: preview.amount_minor,
        }),
      });
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[520px] flex-col px-5 pb-10 pt-[max(1.25rem,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between">
        <Link href="/" aria-label="Tabsy home">
          <Logo size={26} />
        </Link>
        <span className="text-sm font-medium text-muted">No account needed</span>
      </header>

      {status === "loading" && (
        <div className="mt-16 space-y-3" aria-busy="true">
          <div className="h-8 w-2/3 animate-pulse rounded-[10px] bg-surface2" />
          <div className="h-40 animate-pulse rounded-[24px] bg-surface2" />
          <p className="text-sm text-muted">Loading your settle link…</p>
        </div>
      )}

      {status === "invalid" && (
        <section className="mt-16">
          <h1 className="font-display text-[30px] font-extrabold leading-tight">
            This settle link is no longer valid
          </h1>
          <p className="mt-3 leading-relaxed text-muted">
            It may have expired (links last 7 days), been revoked, or
            already been settled. Ask whoever sent it for a fresh one.
          </p>
          <div className="mt-6">
            <Link
              href="/"
              className="inline-flex h-[52px] items-center justify-center rounded-[14px] bg-mango px-6 font-semibold text-navy"
            >
              What is Tabsy?
            </Link>
          </div>
        </section>
      )}

      {status === "ready" && preview && (
        <section className="mt-10">
          <div
            className="rounded-[28px] px-6 py-7 text-navy"
            style={{ background: hexFromColorKey(preview.group_color) }}
          >
            <p className="font-display text-[22px] font-extrabold">
              {preview.group_emoji} {preview.group_name}
            </p>
            {preview.claim_status === "square" || preview.amount_minor <= 0 ? (
              <>
                <p className="amount mt-5 text-[44px] font-extrabold leading-none">
                  All square
                </p>
                <p className="mt-2 font-medium text-navy/85">
                  {preview.member_name} doesn&rsquo;t owe {preview.payee_name}{" "}
                  anything in this group right now.
                </p>
              </>
            ) : (
              <>
                <p className="mt-5 text-sm font-medium text-navy/85">
                  {preview.member_name} owes {preview.payee_name}
                </p>
                <p className="amount text-[52px] font-extrabold leading-[1.02]">
                  {formatMoney(preview.amount_minor, preview.currency)}
                </p>
                <p className="mt-2 text-sm font-medium text-navy/85">
                  That&rsquo;s the whole balance between them in this
                  group — nothing else is shown on this page.
                </p>
              </>
            )}
          </div>

          {(claimed || preview.claim_status === "pending") &&
            preview.amount_minor > 0 && (
              <div className="mt-5 rounded-[16px] bg-surface2 px-4 py-4">
                <p className="flex items-center gap-2 font-semibold">
                  <Check size={18} strokeWidth={2} /> Marked as paid
                </p>
                <p className="mt-1 text-sm leading-relaxed text-muted">
                  {preview.payee_name} needs to confirm it in Tabsy before
                  the balance clears. If they say it never arrived, they can
                  reject it and this link works again.
                </p>
              </div>
            )}

          {preview.claim_status === "open" && preview.amount_minor > 0 && (
            <div className="mt-6 space-y-3">
              {awaitingConfirm ? (
                <div className="rounded-[16px] bg-surface2 px-4 py-4">
                  <p className="font-semibold">
                    Did you pay {preview.payee_name}{" "}
                    {formatMoney(preview.amount_minor, preview.currency)}?
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    Tabsy can&rsquo;t see your payment app. Marking it paid
                    asks {preview.payee_name} to confirm — the balance only
                    clears once they do.
                  </p>
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <PrimaryButton
                      onClick={() => void claim(awaitingConfirm)}
                      disabled={claiming}
                    >
                      {claiming ? "Saving…" : "Yes, I've paid"}
                    </PrimaryButton>
                    <SecondaryButton onClick={() => setAwaitingConfirm(null)}>
                      Not yet
                    </SecondaryButton>
                  </div>
                </div>
              ) : (
                <>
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
                  {payOptions.length === 0 && (
                    <p className="text-sm leading-relaxed text-muted">
                      {preview.payee_name} hasn&rsquo;t saved a payment
                      handle for {preview.currency}, so pay them however
                      you normally would, then mark it below.
                    </p>
                  )}
                  {preview.payee_upi_id && preview.currency === "INR" && (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 text-sm font-semibold underline underline-offset-2"
                      onClick={async () => {
                        await navigator.clipboard.writeText(preview.payee_upi_id!);
                        setCopied(true);
                      }}
                    >
                      {copied ? <Check size={15} /> : <Copy size={15} />}
                      {copied ? "Copied" : `Copy ${preview.payee_upi_id}`}
                    </button>
                  )}
                  <SecondaryButton
                    className="w-full"
                    disabled={claiming}
                    onClick={() => setAwaitingConfirm("other")}
                  >
                    I&rsquo;ve already paid another way
                  </SecondaryButton>
                </>
              )}
            </div>
          )}

          <p className="mt-8 text-sm leading-relaxed text-muted">
            Tabsy never moves money — payment happens in your own app, and{" "}
            {preview.payee_name} confirms receipt before anything clears.
            This link expires{" "}
            {new Date(preview.expires_at).toLocaleDateString("en-IN", {
              day: "numeric",
              month: "short",
            })}
            .
          </p>
        </section>
      )}
    </main>
  );
}
