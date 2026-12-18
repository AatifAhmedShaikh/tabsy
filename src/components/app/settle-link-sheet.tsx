"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, Copy, Link2, MessageCircle, Trash2 } from "lucide-react";
import { Sheet, PrimaryButton } from "@/components/primitives";
import { useTabsy } from "@/lib/store";
import { haptic } from "@/lib/haptics";
import { createClient } from "@/lib/supabase/client";
import { cloudRevokeSettleLink, friendlyErrorMessage } from "@/lib/cloud";
import { formatMoney } from "@/lib/money/format";
import type { Group, Member } from "@/lib/types";

interface LinkRow {
  id: string;
  expires_at: string;
  claim_count: number;
  created_at: string;
}

/**
 * Generate a no-account settle link for a placeholder member. They open
 * it, see only what they owe you in this group and your payment
 * handles, pay in their own app, and tap "I've paid" — which lands
 * here as a pending settlement for you to confirm.
 */
export function SettleLinkSheet({
  group,
  member,
  amountMinor,
  open,
  onClose,
}: {
  group: Group;
  member: Member | null;
  /** What they owe you (plan amount), for the explainer copy. */
  amountMinor: number;
  open: boolean;
  onClose: () => void;
}) {
  const store = useTabsy();
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [links, setLinks] = useState<LinkRow[]>([]);

  const loadLinks = useCallback(async () => {
    if (store.mode !== "cloud" || !member) return;
    const { data } = await createClient()
      .from("settle_links")
      .select("id, expires_at, claim_count, created_at")
      .eq("group_id", group.id)
      .eq("member_id", member.id)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false });
    setLinks((data as LinkRow[] | null) ?? []);
  }, [store.mode, group.id, member]);

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLink(null);
      setCopied(false);
      void loadLinks();
    }
  }, [open, loadLinks]);

  if (!member) return null;

  async function generate() {
    if (!member) return;
    setBusy(true);
    try {
      const url = await store.createSettleLink(group.id, member.id);
      if (!url) {
        toast("Settle links need your real account", {
          description: "In demo data there is nobody real to send one to.",
        });
        return;
      }
      haptic("success");
      setLink(url);
      void loadLinks();
    } catch (e) {
      haptic("error");
      toast.error("Could not create the link", {
        description: friendlyErrorMessage(e, "Check your connection and try again."),
      });
    } finally {
      setBusy(false);
    }
  }

  const shareText = link
    ? `Hey ${member.name}, you owe ${formatMoney(amountMinor, group.currency)} for ${group.name}. You can pay and mark it here, no account needed: ${link}`
    : "";

  return (
    <Sheet open={open} onClose={onClose} title={`Settle link for ${member.name}`}>
      <div className="space-y-4">
        <p className="leading-relaxed text-muted">
          {member.name} doesn&rsquo;t need a Tabsy account. This link shows
          only what they owe you in {group.name} (
          {formatMoney(amountMinor, group.currency)}) and your payment
          handles. When they tap &ldquo;I&rsquo;ve paid&rdquo;, it lands
          here for you to confirm — balances don&rsquo;t move until you do.
          Links last 7 days.
        </p>

        {link ? (
          <>
            <div className="flex items-center gap-2 rounded-[14px] bg-surface2 px-4 py-3">
              <Link2 size={17} className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {link}
              </span>
              <button
                type="button"
                aria-label="Copy settle link"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface"
                onClick={async () => {
                  await navigator.clipboard.writeText(link);
                  setCopied(true);
                  haptic("tap");
                }}
              >
                {copied ? <Check size={17} /> : <Copy size={17} />}
              </button>
            </div>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
              target="_blank"
              rel="noreferrer"
              className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-mango font-semibold text-navy"
            >
              <MessageCircle size={19} strokeWidth={1.75} /> Send on WhatsApp
            </a>
          </>
        ) : (
          <PrimaryButton className="w-full" disabled={busy} onClick={() => void generate()}>
            {busy ? "Creating…" : "Create settle link"}
          </PrimaryButton>
        )}

        {links.length > 0 && (
          <div>
            <p className="text-sm font-semibold">Active links for {member.name}</p>
            <ul className="mt-1 divide-y divide-line">
              {links.map((row) => (
                <li key={row.id} className="flex items-center gap-3 py-3">
                  <span className="min-w-0 flex-1 text-sm text-muted">
                    Expires{" "}
                    {new Date(row.expires_at).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                    })}
                    {row.claim_count > 0
                      ? ` · claimed ${row.claim_count}×`
                      : " · not claimed yet"}
                  </span>
                  <button
                    type="button"
                    aria-label="Revoke this settle link"
                    className="inline-flex h-11 items-center gap-1.5 rounded-full px-3 font-semibold text-owe"
                    onClick={async () => {
                      try {
                        await cloudRevokeSettleLink(createClient(), row.id);
                        haptic("toggle");
                        toast("Link revoked", {
                          description: "Anyone holding it now sees it is no longer valid.",
                        });
                        if (link) setLink(null);
                        void loadLinks();
                      } catch (e) {
                        toast.error("Could not revoke", {
                          description: friendlyErrorMessage(e, "Try again."),
                        });
                      }
                    }}
                  >
                    <Trash2 size={16} /> Revoke
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Sheet>
  );
}
