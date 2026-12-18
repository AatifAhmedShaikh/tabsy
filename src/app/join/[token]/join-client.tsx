"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { haptic } from "@/lib/haptics";
import { Logo, ReceiptIllustration } from "@/components/primitives";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/client";
import { hexFromColorKey } from "@/lib/cloud";

interface Preview {
  group_id: string;
  group_name: string;
  group_emoji: string;
  group_color: string;
  inviter_name: string;
  member_count: number;
}

export interface DemoPreview {
  groupName: string;
  emoji: string;
  color: string;
  memberCount: number;
  inviter?: string;
}

/**
 * Invite landing. In cloud mode the preview comes from the
 * get_invitation_preview RPC (callable before sign-in; it returns no row
 * for an invalid/expired link). Note the RPC deliberately does not expose
 * member names or claimable placeholders to anonymous callers, so joining
 * here creates a fresh membership; claiming a placeholder needs the
 * member list, which only members can read.
 */
export function JoinClient({
  token,
  demo,
}: {
  token: string;
  /** Query-string preview, unconfigured dev builds only; null in production. */
  demo: DemoPreview | null;
}) {
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "invalid" | "demo">(
    isSupabaseConfigured ? "loading" : demo ? "demo" : "invalid",
  );
  const [signedIn, setSignedIn] = useState(false);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const supabase = createClient();
    let cancelled = false;
    supabase
      .rpc("get_invitation_preview", { p_token: token })
      .then(({ data, error }) => {
        if (cancelled) return;
        const row = (data as Preview[] | null)?.[0];
        if (error || !row) {
          setStatus("invalid");
        } else {
          setPreview(row);
          setStatus("ready");
        }
      });
    supabase.auth.getSession().then(({ data }) => {
      if (!cancelled) setSignedIn(Boolean(data.session));
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_e, session) => {
      setSignedIn(Boolean(session));
    });
    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, [token]);

  async function join() {
    setJoining(true);
    try {
      const { data, error } = await createClient().rpc("accept_invitation", {
        p_token: token,
        p_claim_member_id: null,
      });
      if (error) throw error;
      haptic("success");
      toast.success("You're in", { description: "Welcome to the group." });
      router.push(`/app?group=${data as string}`);
    } catch (e) {
      haptic("error");
      toast.error("Could not join", {
        description:
          e instanceof Error
            ? e.message
            : "The link may have expired. Ask for a fresh one.",
      });
      setJoining(false);
    }
  }

  const shown =
    status === "ready" && preview
      ? {
          groupName: preview.group_name,
          emoji: preview.group_emoji,
          color: hexFromColorKey(preview.group_color),
          memberCount: preview.member_count,
          inviter: preview.inviter_name as string | undefined,
        }
      : status === "demo" && demo
        ? demo
        : null;
  const groupName = shown?.groupName ?? "";
  const emoji = shown?.emoji ?? "";
  const color = shown?.color ?? "#FFB400";
  const memberCount = shown?.memberCount ?? 0;
  const inviter = shown?.inviter;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[520px] flex-col px-5 py-8">
      <Link href="/" aria-label="Tabsy home">
        <Logo size={28} />
      </Link>

      {status === "loading" ? (
        <div className="mt-10 rounded-[28px] bg-surface px-6 py-8" aria-busy="true">
          <p className="font-display text-[24px] font-extrabold">Opening your invite…</p>
          <p className="mt-2 text-muted">One moment.</p>
        </div>
      ) : status === "invalid" ? (
        <div className="mt-10 rounded-[28px] bg-surface px-6 py-8">
          <ReceiptIllustration size={56} />
          <h1 className="mt-4 font-display text-[28px] font-extrabold leading-tight tracking-tight">
            This invite link is no longer valid
          </h1>
          <p className="mt-2 leading-relaxed text-muted">
            It may have expired, been revoked, or already been used up. Ask
            whoever invited you for a fresh link.
          </p>
          <Link
            href="/app"
            className="mt-6 flex h-[52px] items-center justify-center rounded-[14px] bg-mango font-semibold text-navy transition active:translate-y-px"
          >
            Open Tabsy
          </Link>
        </div>
      ) : (
        <>
          <div
            className="mt-10 rounded-[28px] px-6 py-8 text-navy"
            style={{ background: color }}
          >
            <p className="text-[44px] leading-none" aria-hidden="true">{emoji}</p>
            <h1 className="mt-4 font-display text-[32px] font-extrabold leading-tight tracking-tight">
              {inviter
                ? `${inviter} invited you to ${groupName}`
                : `You're invited to ${groupName}`}
            </h1>
            <p className="mt-2 font-medium text-navy/85">
              {memberCount} {memberCount === 1 ? "member" : "members"} splitting
              expenses together
            </p>
          </div>

          <p className="mt-6 leading-relaxed text-muted">
            Join to see what you owe, add expenses, and settle over UPI. If
            the group already added you by name, tell them once you are in so
            they can merge your history.
          </p>

          {status === "demo" ? (
            <Link
              href="/app"
              className="mt-6 flex h-[52px] items-center justify-center rounded-[14px] bg-mango font-semibold text-navy transition active:translate-y-px"
            >
              Join {groupName}
            </Link>
          ) : signedIn ? (
            <button
              type="button"
              disabled={joining}
              onClick={() => void join()}
              className="mt-6 flex h-[52px] items-center justify-center rounded-[14px] bg-mango font-semibold text-navy transition active:translate-y-px disabled:opacity-60"
            >
              {joining ? "Joining…" : `Join ${groupName}`}
            </button>
          ) : (
            <Link
              href={`/login?next=${encodeURIComponent(`/join/${token}`)}`}
              className="mt-6 flex h-[52px] items-center justify-center rounded-[14px] bg-mango font-semibold text-navy transition active:translate-y-px"
            >
              Sign in to join {groupName}
            </Link>
          )}
          {status === "ready" && (
            <p className="mt-3 text-center text-sm text-muted">
              Invite links expire 7 days after they are created.
            </p>
          )}
          <p className="mt-3 text-center text-sm text-muted">
            By continuing you agree to the{" "}
            <Link href="/terms" className="underline underline-offset-2">Terms</Link> and{" "}
            <Link href="/privacy" className="underline underline-offset-2">Privacy Policy</Link>.
          </p>
        </>
      )}

      <p className="mt-auto pt-10 text-center text-sm text-muted">
        Link expired or already used? Ask whoever invited you for a fresh one.
      </p>

    </main>
  );
}
