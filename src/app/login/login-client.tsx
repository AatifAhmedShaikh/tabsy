"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Smartphone } from "lucide-react";
import { Logo } from "@/components/primitives";
import { AuthForm } from "@/components/app/auth-form";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/client";
import { enterDeviceMode } from "@/lib/device";

/**
 * Dedicated sign-in page. Already signed in → straight to `nextPath`
 * (validated server-side with safeNextPath). Unconfigured builds explain
 * themselves and point at the landing demo instead of a dead form.
 */
export function LoginClient({
  nextPath,
  authFailed,
}: {
  nextPath: string;
  authFailed: boolean;
}) {
  const router = useRouter();
  const [checking, setChecking] = useState(isSupabaseConfigured);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let cancelled = false;
    const supabase = createClient();
    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      if (data.session) router.replace(nextPath);
      else setChecking(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_e, session) => {
      if (session) router.replace(nextPath);
    });
    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, [nextPath, router]);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[520px] flex-col px-5 py-8">
      <div className="flex items-center justify-between">
        <Link href="/" aria-label="Tabsy home">
          <Logo size={28} />
        </Link>
        <Link
          href="/"
          className="inline-flex h-11 items-center gap-1.5 rounded-full px-3 font-medium text-muted"
        >
          <ArrowLeft size={17} strokeWidth={1.75} /> Back
        </Link>
      </div>

      <h1 className="mt-12 font-display text-[36px] font-extrabold leading-tight tracking-tight">
        Sign in to Tabsy
      </h1>
      <p className="mt-3 max-w-[44ch] leading-relaxed text-muted">
        Your groups, balances and settle-ups, synced across phones. Google
        or email — no password to remember.
      </p>

      {authFailed && (
        <p role="alert" className="mt-6 rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">
          That sign-in link did not work — it may have expired. Request a
          fresh one below.
        </p>
      )}

      <div className="mt-8">
        {checking ? (
          <p className="rounded-[16px] bg-surface px-5 py-6 text-muted" aria-busy="true">
            Checking if you are already signed in…
          </p>
        ) : (
          <AuthForm nextPath={nextPath} onSignedIn={() => router.replace(nextPath)} />
        )}
      </div>

      <div className="mt-8 border-t border-line pt-6">
        <button
          type="button"
          onClick={() => {
            enterDeviceMode();
            router.replace("/app");
          }}
          className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] border-[1.5px] border-ink font-semibold transition active:translate-y-px"
        >
          <Smartphone size={19} strokeWidth={1.75} />
          Continue on this device
        </button>
        <p className="mt-2.5 text-center text-sm leading-relaxed text-muted">
          No account. Your groups stay only in this browser — not backed
          up, and friends can&rsquo;t see them. Sign in later to sync and
          invite people.
        </p>
      </div>

      <p className="mt-8 text-center text-sm text-muted">
        Just looking?{" "}
        <Link href="/#demo" className="font-semibold text-ink underline underline-offset-2">
          Try the demo
        </Link>{" "}
        — no account needed.
      </p>
      <p className="mt-auto pt-10 text-center text-[13px] text-muted">
        By continuing you agree to the{" "}
        <Link href="/terms" className="underline underline-offset-2">Terms</Link> and{" "}
        <Link href="/privacy" className="underline underline-offset-2">Privacy Policy</Link>.
      </p>
    </main>
  );
}
