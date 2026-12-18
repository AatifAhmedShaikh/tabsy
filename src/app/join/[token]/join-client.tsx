"use client";

import { useCallback, useEffect, useState } from "react";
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

interface Claimable {
  member_id: string;
  display_name: string;
}

export interface DemoPreview {
  groupName: string;
  emoji: string;
  color: string;
  memberCount: number;
  inviter?: string;
}

function errorMessage(e: unknown, fallback: string): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e) {
    const message = String((e as { message: unknown }).message);
    if (message) return message;
  }
  return fallback;
}

/**
 * Invite landing. In cloud mode the preview comes from the
 * get_invitation_preview RPC (callable before sign-in; it returns no row
 * for an invalid/expired link).
 *
 * Placeholder claiming: get_invitation_claimables(p_token) — proposed for
 * migration 0007 — returns the group's claimable placeholder members
 * (added by name, no account yet) to whoever holds a valid invite link,
 * names only, no balances. That is a deliberate, documented disclosure:
 * the link holder already sees the group name and inviter, and seeing
 * "Sana" is what lets the real Sana claim her row (and its history)
 * instead of joining as a duplicate. accept_invitation already accepts
 * p_claim_member_id (0001, hardened in 0002) and locks the placeholder
 * row, so two people cannot claim the same name.
 *
 * Until 0007 lands the claimables call fails (PGRST202); that is treated
 * as "no claimable names" and joining works exactly as before, as a new
 * member. The owner can then merge duplicates from the invite sheet.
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
  const [claimables, setClaimables] = useState<Claimable[]>([]);
  // undefined = not chosen yet (choice required when claimables exist),
  // null = join as a new member, string = claim that placeholder.
  const [claimChoice, setClaimChoice] = useState<string | null | undefined>(
    undefined,
  );
  const [alreadyMember, setAlreadyMember] = useState(false);

  const loadClaimables = useCallback(async () => {
    try {
      const { data, error } = await createClient().rpc(
        "get_invitation_claimables",
        { p_token: token },
      );
      if (error) throw error;
      const rows = (data as Claimable[] | null) ?? [];
      setClaimables(
        rows.filter(
          (row) =>
            typeof row?.member_id === "string" &&
            typeof row?.display_name === "string" &&
            row.display_name.trim().length > 0,
        ),
      );
    } catch {
      // RPC not deployed yet (pre-0007) or link no longer valid: no claim
      // options, join-as-new still works.
      setClaimables([]);
    }
  }, [token]);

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
          void loadClaimables();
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
  }, [token, loadClaimables]);

  // Already in the group? accept_invitation is idempotent, but saying so
  // beats offering a claim choice that the server would ignore.
  useEffect(() => {
    if (!isSupabaseConfigured || !signedIn || !preview) return;
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session) return;
        const { data } = await supabase
          .from("group_members")
          .select("id, status")
          .eq("group_id", preview.group_id)
          .eq("user_id", session.user.id)
          .maybeSingle();
        if (!cancelled) setAlreadyMember(data?.status === "active");
      } catch {
        if (!cancelled) setAlreadyMember(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedIn, preview]);

  async function join() {
    if (claimables.length > 0 && claimChoice === undefined && !alreadyMember) {
      return;
    }
    setJoining(true);
    try {
      const { data, error } = await createClient().rpc("accept_invitation", {
        p_token: token,
        p_claim_member_id:
          alreadyMember || claimChoice === undefined ? null : claimChoice,
      });
      if (error) throw error;
      haptic("success");
      toast.success("You're in", {
        description:
          typeof claimChoice === "string"
            ? "Your spot and its history are yours now."
            : "Welcome to the group.",
      });
      router.push(`/app?group=${data as string}`);
    } catch (e) {
      haptic("error");
      const message = errorMessage(
        e,
        "The link may have expired. Ask for a fresh one.",
      );
      toast.error("Could not join", { description: message });
      if (/already been claimed/i.test(message)) {
        // Someone else claimed that name first; refresh the choices so
        // the stale option disappears instead of failing again.
        setClaimChoice(undefined);
        void loadClaimables();
      }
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
  const needsClaimChoice =
    status === "ready" &&
    signedIn &&
    !alreadyMember &&
    claimables.length > 0 &&
    claimChoice === undefined;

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

          {alreadyMember ? (
            <p className="mt-6 leading-relaxed text-muted">
              You are already in {groupName}. Nothing to join — open the
              group and carry on.
            </p>
          ) : claimables.length > 0 && signedIn ? (
            <fieldset className="mt-6">
              <legend className="font-display text-[20px] font-bold tracking-tight">
                Were you already added by name?
              </legend>
              <p className="mt-1.5 leading-relaxed text-muted">
                Claim your name and the expenses already recorded for you
                become yours. If none of these is you, join as someone new.
              </p>
              <div className="mt-4 space-y-2.5">
                {claimables.map((claimable) => (
                  <label
                    key={claimable.member_id}
                    className={`flex min-h-[52px] cursor-pointer items-center gap-3 rounded-[14px] border-[1.5px] px-4 py-3 transition ${
                      claimChoice === claimable.member_id
                        ? "border-ink bg-surface2"
                        : "border-line bg-surface hover:border-linestrong"
                    }`}
                  >
                    <input
                      type="radio"
                      name="claim"
                      value={claimable.member_id}
                      checked={claimChoice === claimable.member_id}
                      onChange={() => setClaimChoice(claimable.member_id)}
                      className="h-5 w-5 shrink-0 accent-[#14213D]"
                    />
                    <span className="flex-1 font-medium">
                      I&rsquo;m {claimable.display_name}
                    </span>
                    <span className="text-[13px] text-muted">
                      Claim my history
                    </span>
                  </label>
                ))}
                <label
                  className={`flex min-h-[52px] cursor-pointer items-center gap-3 rounded-[14px] border-[1.5px] px-4 py-3 transition ${
                    claimChoice === null
                      ? "border-ink bg-surface2"
                      : "border-line bg-surface hover:border-linestrong"
                  }`}
                >
                  <input
                    type="radio"
                    name="claim"
                    value="new"
                    checked={claimChoice === null}
                    onChange={() => setClaimChoice(null)}
                    className="h-5 w-5 shrink-0 accent-[#14213D]"
                  />
                  <span className="flex-1 font-medium">
                    None of these — I&rsquo;m new here
                  </span>
                </label>
              </div>
            </fieldset>
          ) : (
            <p className="mt-6 leading-relaxed text-muted">
              Join to see what you owe, add expenses, and settle over UPI.
              {claimables.length > 0
                ? ` ${claimables.map((c) => c.display_name).join(", ")} ${
                    claimables.length === 1 ? "was" : "were"
                  } already added by name — if that is you, sign in and claim your spot so your history stays yours.`
                : " If the group already added you by name, tell them once you are in so they can merge your history."}
            </p>
          )}

          {status === "demo" ? (
            <Link
              href="/app"
              className="mt-6 flex h-[52px] items-center justify-center rounded-[14px] bg-mango font-semibold text-navy transition active:translate-y-px"
            >
              Join {groupName}
            </Link>
          ) : alreadyMember && preview ? (
            <Link
              href={`/app?group=${preview.group_id}`}
              className="mt-6 flex h-[52px] items-center justify-center rounded-[14px] bg-mango font-semibold text-navy transition active:translate-y-px"
            >
              Open {groupName}
            </Link>
          ) : signedIn ? (
            <button
              type="button"
              disabled={joining || needsClaimChoice}
              onClick={() => void join()}
              className="mt-6 flex h-[52px] items-center justify-center rounded-[14px] bg-mango font-semibold text-navy transition active:translate-y-px disabled:opacity-60"
            >
              {joining
                ? "Joining…"
                : needsClaimChoice
                  ? "Choose how to join above"
                  : typeof claimChoice === "string"
                    ? `Claim my spot in ${groupName}`
                    : `Join ${groupName}`}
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
