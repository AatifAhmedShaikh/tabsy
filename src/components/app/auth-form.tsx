"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Mail } from "lucide-react";
import { PrimaryButton, inputClass } from "@/components/primitives";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/client";

/**
 * Sign-in form shared by the /login page and the in-app auth sheet:
 * Google, or email with a 6-digit code. Supabase's default email template
 * may send a sign-in link instead of (or as well as) the code, so the copy
 * covers both and the link returns through /auth/callback to `nextPath`.
 * The session lands in the store via onAuthStateChange; `onSignedIn`
 * fires after a code is verified so callers can navigate.
 */
export function AuthForm({
  nextPath = "/app",
  onSignedIn,
}: {
  nextPath?: string;
  onSignedIn?: () => void;
}) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendCode() {
    const trimmed = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError("Enter a valid email address.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { error: otpError } = await createClient().auth.signInWithOtp({
        email: trimmed,
        options: {
          shouldCreateUser: true,
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
        },
      });
      if (otpError) throw otpError;
      setStep("code");
      toast.success("Check your email", {
        description: `We sent a sign-in link and a 6-digit code to ${trimmed}.`,
      });
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not send the email. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode() {
    const token = code.replace(/\D/g, "");
    if (token.length !== 6) {
      setError("Enter the 6-digit code from your email.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { error: verifyError } = await createClient().auth.verifyOtp({
        email: email.trim().toLowerCase(),
        token,
        type: "email",
      });
      if (verifyError) throw verifyError;
      toast.success("You're signed in", {
        description: "Your groups now sync across devices.",
      });
      onSignedIn?.();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "That code did not work. Request a fresh one and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    setBusy(true);
    setError(null);
    try {
      const { error: oauthError } = await createClient().auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
        },
      });
      if (oauthError) throw oauthError;
      // On success the browser leaves for Google; nothing more to do here.
    } catch (e) {
      setBusy(false);
      setError(
        e instanceof Error
          ? `Google sign-in is not available yet (${e.message}). Use the email code instead.`
          : "Google sign-in is not available yet. Use the email code instead.",
      );
    }
  }

  return (
    <div className="space-y-4">
      {!isSupabaseConfigured && (
        <p role="alert" className="rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">
          Sign-in is not connected in this build yet. The demo on the home
          page keeps working without an account.
        </p>
      )}

      <button
        type="button"
        disabled={busy || !isSupabaseConfigured}
        onClick={() => void google()}
        className="flex h-[52px] w-full items-center justify-center gap-2.5 rounded-[14px] border-[1.5px] border-ink font-semibold transition active:translate-y-px disabled:opacity-50"
      >
        <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.1 3.7-8.8z" />
          <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5L1.3 17.3C3.3 21.3 7.3 24 12 24z" />
          <path fill="#FBBC05" d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4L1.3 6.7C.5 8.3 0 10.1 0 12s.5 3.7 1.3 5.3l3.9-2.9z" />
          <path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.7l3.9 2.9c.9-2.8 3.6-4.9 6.8-4.9z" />
        </svg>
        Continue with Google
      </button>

      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-line" />
        <span className="text-[13px] font-medium text-muted">or with email</span>
        <span className="h-px flex-1 bg-line" />
      </div>

      {step === "email" ? (
        <>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-muted">Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void sendCode();
              }}
              placeholder="you@example.com"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              className={inputClass}
            />
          </label>
          <PrimaryButton
            className="w-full"
            disabled={busy || !isSupabaseConfigured}
            onClick={() => void sendCode()}
          >
            <Mail size={18} strokeWidth={1.75} />
            {busy ? "Sending…" : "Email me a sign-in link and code"}
          </PrimaryButton>
          <p className="text-[13px] leading-relaxed text-muted">
            No password. We email you a sign-in link and a 6-digit code —
            use whichever your inbox shows you.
          </p>
        </>
      ) : (
        <>
          <p className="rounded-[12px] bg-surface px-4 py-3 text-sm leading-relaxed">
            Check <span className="font-semibold">{email.trim().toLowerCase()}</span> for
            a sign-in link or a 6-digit code. Tap the link, or type the code
            here.
          </p>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-muted">
              6-digit code
            </span>
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              onKeyDown={(e) => {
                if (e.key === "Enter") void verifyCode();
              }}
              placeholder="123456"
              autoFocus
              className={`${inputClass} text-center text-[22px] font-bold tracking-[0.35em]`}
            />
          </label>
          <PrimaryButton className="w-full" disabled={busy} onClick={() => void verifyCode()}>
            {busy ? "Checking…" : "Sign in"}
          </PrimaryButton>
          <button
            type="button"
            className="w-full py-1 text-sm font-semibold text-muted"
            onClick={() => {
              setStep("email");
              setCode("");
              setError(null);
            }}
          >
            Use a different email or resend
          </button>
        </>
      )}

      {error && (
        <p role="alert" className="rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">
          {error}
        </p>
      )}

      <p className="text-center text-[13px] text-muted">
        New here? Signing in creates your account.
      </p>
    </div>
  );
}
