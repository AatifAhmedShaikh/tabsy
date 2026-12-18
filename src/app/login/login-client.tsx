"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Logo } from "@/components/primitives";
import { ThemeToggle } from "@/components/theme-toggle";
import { AuthForm, SetNewPassword } from "@/components/app/auth-form";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/client";
import { pendingDeviceGroups } from "@/lib/device";
import { haptic } from "@/lib/haptics";

/**
 * Dedicated sign-in page. Already signed in → straight to `nextPath`
 * (validated server-side with safeNextPath). Unconfigured builds explain
 * themselves and point at the landing demo instead of a dead form.
 */
export function LoginClient({
  nextPath,
  authFailed,
  authFailure = "failed",
  accountDeleted = false,
  sessionExpired = false,
  initialMode = "login",
  setPassword = false,
}: {
  nextPath: string;
  authFailed: boolean;
  /** Why the emailed link failed, when /auth/callback could tell. */
  authFailure?: "failed" | "expired" | "unavailable";
  accountDeleted?: boolean;
  sessionExpired?: boolean;
  initialMode?: "login" | "signup";
  /** Arrived from a password-reset link (recovery session exchanged). */
  setPassword?: boolean;
}) {
  const router = useRouter();
  const [checking, setChecking] = useState(isSupabaseConfigured);
  // Persistent login: a returning signed-in user gets "Continue as …"
  // instead of the sign-in form. They stay signed in on this device
  // until they log out (You tab).
  const [signedInAs, setSignedInAs] = useState<string | null>(null);
  // Leftover groups from the removed device-only mode: never deleted,
  // sign-in offers to import them into the account.
  const [deviceGroupCount, setDeviceGroupCount] = useState(0);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDeviceGroupCount(pendingDeviceGroups().length);
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let cancelled = false;
    const supabase = createClient();
    const showSession = async (userId: string, email: string | undefined) => {
      const { data } = await supabase
        .from("profiles")
        .select("display_name, username")
        .eq("id", userId)
        .maybeSingle();
      if (cancelled) return;
      setSignedInAs(
        data?.display_name?.trim() ||
          (data?.username ? `@${data.username}` : null) ||
          email ||
          "your account",
      );
      setChecking(false);
    };
    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      if (data.session) void showSession(data.session.user.id, data.session.user.email);
      else setChecking(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_e, session) => {
      if (session) void showSession(session.user.id, session.user.email);
      else if (!cancelled) {
        setSignedInAs(null);
        setChecking(false);
      }
    });
    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, [nextPath, router]);

  const useDifferentAccount = async () => {
    setChecking(true);
    await createClient().auth.signOut().catch(() => undefined);
    setSignedInAs(null);
    setChecking(false);
  };

  return (
    <main className="relative mx-auto flex min-h-dvh w-full max-w-[1120px] flex-col overflow-hidden px-5 py-8 sm:px-8">
      {/* Group-colour blocks, desktop only, so the page is not a lone
          column floating in empty space. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 hidden lg:block">
        <div className="absolute -left-16 top-24 h-44 w-44 rounded-[36px]" style={{ background: "#5FD3B0" }} />
        <div className="absolute -right-10 top-40 h-36 w-36 rounded-full" style={{ background: "#FF7A9E" }} />
        <div className="absolute bottom-24 left-[12%] h-24 w-24 rounded-full" style={{ background: "#B79CFF" }} />
        <div className="absolute bottom-36 right-[14%] h-28 w-28 rounded-[28px]" style={{ background: "#FFB400" }} />
      </div>
      <div className="relative flex items-center justify-between">
        <Link href="/" aria-label="Tabsy home">
          <Logo size={28} />
        </Link>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <Link
            href="/"
            className="inline-flex h-11 items-center gap-1.5 rounded-full px-3 font-medium text-muted transition hover:text-ink"
          >
            <ArrowLeft size={17} strokeWidth={1.75} /> Back
          </Link>
        </div>
      </div>

      <div className="relative mx-auto my-auto w-full max-w-[520px] py-10 lg:rounded-[28px] lg:border lg:border-line lg:bg-surface lg:p-10 lg:shadow-[var(--shadow-sheet)]">
      <h1 className="font-display text-[36px] font-extrabold leading-tight tracking-tight">
        {setPassword ? "Set a new password" : "Sign in to Tabsy"}
      </h1>
      <p className="mt-3 max-w-[44ch] leading-relaxed text-muted">
        Your groups, balances and settle-ups, synced across phones.
        Username and password. No email codes.
      </p>

      {accountDeleted && (
        <p role="status" className="mt-6 rounded-[12px] bg-owed/10 px-4 py-3 font-medium text-owed">
          Your account has been deleted. Your name and profile are gone;
          past expenses stay in their groups under &ldquo;Deleted
          user&rdquo; so balances remain correct.
        </p>
      )}
      {sessionExpired && !signedInAs && (
        <p role="alert" className="mt-6 rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">
          Your session expired, so you were signed out. Sign in again to
          pick up where you left off — nothing was lost.
        </p>
      )}
      {authFailed && (
        <p role="alert" className="mt-6 rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">
          {authFailure === "expired"
            ? "That link has expired or was already used. Log in below, or use “Forgot password?” for a fresh reset link."
            : authFailure === "unavailable"
              ? "We could not reach Tabsy to check that link. Try the link again in a moment, or log in below."
              : "That link did not work. Log in below, or use “Forgot password?” for a fresh reset link."}
        </p>
      )}

      <div className="mt-8">
        {checking ? (
          <p className="rounded-[16px] bg-surface px-5 py-6 text-muted" aria-busy="true">
            Checking if you are already signed in…
          </p>
        ) : setPassword && signedInAs ? (
          <div>
            <p className="mb-4 text-sm leading-relaxed text-muted">
              You followed a password reset link, {signedInAs}. Set a new
              password to finish.
            </p>
            <SetNewPassword onDone={() => router.replace(nextPath)} />
          </div>
        ) : signedInAs ? (
          <div>
            <button
              type="button"
              onClick={() => { haptic("tap"); router.replace(nextPath); }}
              className="flex h-[52px] w-full items-center justify-center rounded-[14px] bg-mango px-5 font-semibold text-navy transition active:translate-y-px"
            >
              Continue as {signedInAs}
            </button>
            <p className="mt-2.5 text-center text-sm leading-relaxed text-muted">
              You stay signed in on this device until you log out.
            </p>
            <button
              type="button"
              onClick={useDifferentAccount}
              className="mt-2 flex h-11 w-full items-center justify-center font-semibold text-muted"
            >
              Use a different account
            </button>
          </div>
        ) : (
          <>
            <AuthForm
              nextPath={nextPath}
              initialMode={initialMode}
              onSignedIn={() => router.replace(nextPath)}
            />
            <p className="mt-3 text-center text-sm text-muted">
              You stay signed in on this device until you log out.
            </p>
          </>
        )}
      </div>

      {deviceGroupCount > 0 && !signedInAs && (
        <p role="status" className="mt-8 rounded-[12px] bg-surface2 px-4 py-3 text-sm leading-relaxed">
          <span className="font-semibold">
            You have {deviceGroupCount}{" "}
            {deviceGroupCount === 1 ? "group" : "groups"} stored on this
            device
          </span>{" "}
          <span className="text-muted">
            from before. They are untouched — sign in and Tabsy will offer
            to import {deviceGroupCount === 1 ? "it" : "them"} into your
            account so friends can join.
          </span>
        </p>
      )}

      <p className="mt-8 text-center text-sm text-muted">
        Just looking?{" "}
        <Link href="/#demo" className="font-semibold text-ink underline underline-offset-2">
          Try the demo
        </Link>{" "}
        — no account needed.
      </p>
      <p className="mt-8 text-center text-[13px] text-muted">
        By continuing you agree to the{" "}
        <Link href="/terms" className="underline underline-offset-2">Terms</Link> and{" "}
        <Link href="/privacy" className="underline underline-offset-2">Privacy Policy</Link>.
      </p>
      </div>
      <footer className="relative flex items-center justify-between gap-4 pt-6 text-sm text-muted">
        <p>Split the spend. Keep the friendship.</p>
        <div aria-hidden="true" className="flex gap-1.5">
          {["#FFB400", "#FF6B57", "#FF7A9E", "#FF8A3D", "#C6E34B", "#5FD3B0", "#6EC3FF", "#B79CFF"].map(
            (color) => (
              <span key={color} className="h-3 w-3 rounded-full" style={{ background: color }} />
            ),
          )}
        </div>
      </footer>
    </main>
  );
}
