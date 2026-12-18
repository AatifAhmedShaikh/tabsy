"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Mail } from "lucide-react";
import { PrimaryButton, inputClass } from "@/components/primitives";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/client";

/**
 * Sign-in form shared by the /login page and the in-app auth sheet:
 * email with a 6-digit code. Supabase's default email template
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


  return (
    <div className="space-y-4">
      {!isSupabaseConfigured && (
        <p role="alert" className="rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">
          Sign-in is not connected in this build yet. The demo on the home
          page keeps working without an account.
        </p>
      )}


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
