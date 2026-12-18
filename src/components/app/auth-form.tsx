"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Eye, EyeOff } from "lucide-react";
import { PrimaryButton, inputClass } from "@/components/primitives";
import { isSupabaseConfigured } from "@/lib/env";
import { haptic } from "@/lib/haptics";
import { createClient } from "@/lib/supabase/client";
import { normalizeUsername, usernameProblem } from "@/lib/username";

/**
 * Sign-in form shared by the /login page and the in-app auth sheet.
 *
 * Username + email + password, handled by Supabase Auth (passwords are
 * stored server-side as salted bcrypt hashes; the app never stores or
 * hashes a password itself). Email magic links/codes were removed: the
 * free-tier mailer rate limit made them fail in practice.
 *
 * - Create account: username (checked against username_available, then
 *   claimed atomically by the signup trigger), email, password. With
 *   mailer_autoconfirm on, signUp returns a session immediately.
 * - Log in: username OR email + password. A username is resolved to its
 *   email via the email_for_username RPC, then signInWithPassword. Every
 *   credential failure shows the same generic error — the UI never says
 *   which half was wrong.
 * - Forgot password: resetPasswordForEmail; the link returns through
 *   /auth/callback to /login?setpassword=1 (SetNewPassword below).
 *
 * The session lands in the store via onAuthStateChange; `onSignedIn`
 * fires once a session exists so callers can navigate (nextPath/join).
 */

type Mode = "login" | "signup" | "reset";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GENERIC_LOGIN_ERROR = "Wrong username/email or password.";

function isRateLimited(error: { status?: number; message?: string }): boolean {
  return (
    error.status === 429 ||
    /rate limit|too many/i.test(error.message ?? "")
  );
}

function isNetworkError(error: { message?: string }): boolean {
  return /fetch|network|load failed/i.test(error.message ?? "");
}

function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  hint,
  autoFocus = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
  hint?: string;
  autoFocus?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-muted">{label}</span>
      <span className="relative block">
        <input
          type={visible ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="••••••••"
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          autoFocus={autoFocus}
          className={`${inputClass} pr-12`}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-muted transition hover:text-ink"
        >
          {visible ? (
            <EyeOff size={19} strokeWidth={1.75} />
          ) : (
            <Eye size={19} strokeWidth={1.75} />
          )}
        </button>
      </span>
      {hint && <span className="mt-1 block text-[13px] text-muted">{hint}</span>}
    </label>
  );
}

export function AuthForm({
  nextPath = "/app",
  onSignedIn,
  initialMode = "login",
}: {
  nextPath?: string;
  onSignedIn?: () => void;
  initialMode?: "login" | "signup";
}) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function switchMode(next: Mode) {
    haptic("tap");
    setMode(next);
    setError(null);
    setNotice(null);
  }

  /** Resolve a username-or-email identifier to an email, or null. */
  async function resolveEmail(raw: string): Promise<string | null> {
    const trimmed = raw.trim();
    if (trimmed.includes("@")) {
      const lowered = trimmed.toLowerCase();
      return EMAIL_PATTERN.test(lowered) ? lowered : null;
    }
    const handle = normalizeUsername(trimmed);
    if (!handle) return null;
    const { data, error: rpcError } = await createClient().rpc(
      "email_for_username",
      { p_username: handle },
    );
    if (rpcError || typeof data !== "string" || !data) return null;
    return data;
  }

  async function logIn() {
    if (!identifier.trim() || !password) {
      setError("Enter your username or email, and your password.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const resolved = await resolveEmail(identifier);
      if (!resolved) {
        haptic("error");
        setError(GENERIC_LOGIN_ERROR);
        return;
      }
      const { error: signInError } = await createClient().auth.signInWithPassword({
        email: resolved,
        password,
      });
      if (signInError) {
        haptic("error");
        setError(
          isRateLimited(signInError)
            ? "Too many attempts. Wait a minute and try again."
            : isNetworkError(signInError)
              ? "Could not reach Tabsy. Check your connection and try again."
              : GENERIC_LOGIN_ERROR,
        );
        return;
      }
      haptic("success");
      toast.success("You're signed in", {
        description: "Your groups now sync across devices.",
      });
      onSignedIn?.();
    } catch {
      haptic("error");
      setError("Could not reach Tabsy. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function createAccount() {
    const handle = normalizeUsername(username);
    const problem = usernameProblem(handle);
    if (problem) {
      setError(problem);
      return;
    }
    const trimmedEmail = email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setError("Enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      // Friendly pre-check; the unique index is the real guard, so a race
      // between this check and signUp still cannot double-claim a handle.
      const { data: available, error: checkError } = await supabase.rpc(
        "username_available",
        { p_username: handle },
      );
      if (checkError) {
        setError("Could not check that username. Try again in a moment.");
        return;
      }
      if (available !== true) {
        haptic("error");
        setError(`@${handle} is taken. Pick another username.`);
        return;
      }

      const { data, error: signUpError } = await supabase.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          data: { username: handle, display_name: handle },
        },
      });

      const alreadyRegistered =
        (signUpError &&
          /already registered|already exists|user already/i.test(
            signUpError.message,
          )) ||
        // With email confirmation on, Supabase obfuscates duplicates as a
        // user with no identities instead of an error.
        (data.user && (data.user.identities?.length ?? 0) === 0);

      if (alreadyRegistered) {
        haptic("error");
        setIdentifier(trimmedEmail);
        setMode("login");
        setError(
          "That email already has an account. Log in with your password instead.",
        );
        return;
      }
      if (signUpError) {
        haptic("error");
        if (isRateLimited(signUpError)) {
          setError("Too many attempts. Wait a minute and try again.");
          return;
        }
        if (isNetworkError(signUpError)) {
          setError("Could not reach Tabsy. Check your connection and try again.");
          return;
        }
        // Likely the username race: someone claimed it between the check
        // and signUp, so the profile insert hit the unique index.
        const { data: stillAvailable } = await supabase.rpc(
          "username_available",
          { p_username: handle },
        );
        setError(
          stillAvailable === false
            ? `@${handle} was just taken. Pick another username.`
            : "Could not create your account. Check your details and try again.",
        );
        return;
      }
      if (!data.session) {
        // Fallback if email confirmation is ever switched back on.
        setIdentifier(trimmedEmail);
        setMode("login");
        setNotice(
          "Account created. Check your email to confirm it, then log in here.",
        );
        return;
      }
      haptic("success");
      toast.success(`Welcome to Tabsy, @${handle}`, {
        description: "Your groups now sync across devices.",
      });
      onSignedIn?.();
    } catch {
      haptic("error");
      setError("Could not reach Tabsy. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function sendReset() {
    if (!identifier.trim()) {
      setError("Enter your username or email first.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const resolved = await resolveEmail(identifier);
      if (resolved) {
        const { error: resetError } =
          await createClient().auth.resetPasswordForEmail(resolved, {
            redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(
              `/login?setpassword=1&next=${encodeURIComponent(nextPath)}`,
            )}`,
          });
        if (resetError && isRateLimited(resetError)) {
          setError(
            "Reset emails are rate-limited right now. Wait a while, then try again.",
          );
          return;
        }
      }
      // Same message whether or not an account matched.
      setNotice(
        "If an account matches, a password reset link is on its way. " +
          "Reset emails are limited to a few per hour, so give it a " +
          "little time before asking for another.",
      );
    } catch {
      setError("Could not reach Tabsy. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const submit =
    mode === "login" ? logIn : mode === "signup" ? createAccount : sendReset;

  return (
    <div className="space-y-4">
      {!isSupabaseConfigured && (
        <p role="alert" className="rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">
          Sign-in is not connected in this build yet. The demo on the home
          page keeps working without an account.
        </p>
      )}

      {mode !== "reset" && (
        <div
          role="group"
          aria-label="Log in or create account"
          className="grid grid-cols-2 gap-1 rounded-full bg-surface2 p-1"
        >
          {(
            [
              { value: "login", label: "Log in" },
              { value: "signup", label: "Create account" },
            ] as const
          ).map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={mode === option.value}
              onClick={() => switchMode(option.value)}
              className={`h-11 rounded-full font-semibold transition ${
                mode === option.value
                  ? "bg-surface text-ink shadow-[var(--shadow-card)] ring-1 ring-line"
                  : "text-muted hover:text-ink"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}

      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {mode === "signup" ? (
          <>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-muted">
                Username
              </span>
              <span className="relative block">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-semibold text-muted"
                >
                  @
                </span>
                <input
                  type="text"
                  value={username}
                  onChange={(e) =>
                    setUsername(e.target.value.replace(/^@+/, "").toLowerCase())
                  }
                  placeholder="yourname"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={20}
                  className={`${inputClass} pl-9`}
                />
              </span>
              <span className="mt-1 block text-[13px] text-muted">
                3-20 characters: lowercase letters, numbers, underscores.
                Friends will see this handle.
              </span>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-muted">
                Email
              </span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                className={inputClass}
              />
            </label>
            <PasswordField
              label="Password"
              value={password}
              onChange={setPassword}
              autoComplete="new-password"
              hint="At least 8 characters."
            />
            <PrimaryButton
              type="submit"
              className="w-full"
              disabled={busy || !isSupabaseConfigured}
            >
              {busy ? "Creating your account…" : "Create account"}
            </PrimaryButton>
            <p className="text-[13px] leading-relaxed text-muted">
              Username and password. No email codes, nothing to wait for in
              your inbox.
            </p>
          </>
        ) : mode === "login" ? (
          <>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-muted">
                Username or email
              </span>
              <input
                type="text"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="@yourname or you@example.com"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className={inputClass}
              />
            </label>
            <PasswordField
              label="Password"
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
            />
            <PrimaryButton
              type="submit"
              className="w-full"
              disabled={busy || !isSupabaseConfigured}
            >
              {busy ? "Logging in…" : "Log in"}
            </PrimaryButton>
            <button
              type="button"
              onClick={() => switchMode("reset")}
              className="flex h-11 w-full items-center justify-center text-sm font-semibold text-muted transition hover:text-ink"
            >
              Forgot password?
            </button>
          </>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-muted">
              Tell us your username or email and we will email a link to
              set a new password.
            </p>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-muted">
                Username or email
              </span>
              <input
                type="text"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="@yourname or you@example.com"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                className={inputClass}
              />
            </label>
            <PrimaryButton
              type="submit"
              className="w-full"
              disabled={busy || !isSupabaseConfigured}
            >
              {busy ? "Sending…" : "Email me a reset link"}
            </PrimaryButton>
            <p className="text-[13px] leading-relaxed text-muted">
              Reset emails go through a rate-limited sender (a few per
              hour), so the link can take a little while.
            </p>
            <button
              type="button"
              onClick={() => switchMode("login")}
              className="flex h-11 w-full items-center justify-center text-sm font-semibold text-muted transition hover:text-ink"
            >
              Back to log in
            </button>
          </>
        )}
      </form>

      {notice && (
        <p role="status" className="rounded-[12px] bg-owed/10 px-4 py-3 font-medium text-owed">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Landing form for password-reset links: /auth/callback exchanges the
 * recovery code for a session and redirects to /login?setpassword=1,
 * where this sets the new password on that session.
 */
export function SetNewPassword({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { error: updateError } = await createClient().auth.updateUser({
        password,
      });
      if (updateError) {
        haptic("error");
        setError(
          isRateLimited(updateError)
            ? "Too many attempts. Wait a minute and try again."
            : "That reset link may have expired. Request a fresh one from the log in form.",
        );
        return;
      }
      haptic("success");
      toast.success("Password updated", {
        description: "Use it next time you log in.",
      });
      onDone();
    } catch {
      haptic("error");
      setError("Could not reach Tabsy. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <PasswordField
        label="New password"
        value={password}
        onChange={setPassword}
        autoComplete="new-password"
        hint="At least 8 characters."
        autoFocus
      />
      <PrimaryButton type="submit" className="w-full" disabled={busy}>
        {busy ? "Saving…" : "Set new password"}
      </PrimaryButton>
      {error && (
        <p role="alert" className="rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">
          {error}
        </p>
      )}
    </form>
  );
}
