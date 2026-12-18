"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Eye, EyeOff } from "lucide-react";
import { PrimaryButton, inputClass } from "@/components/primitives";
import { isSupabaseConfigured } from "@/lib/env";
import { haptic } from "@/lib/haptics";
import { createClient } from "@/lib/supabase/client";
import {
  normalizeEmail,
  normalizeUsername,
  parseLoginIdentifier,
  usernameProblem,
} from "@/lib/username";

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
 * - Log in: username OR email + password ("@name" counts as a username;
 *   see parseLoginIdentifier). A username is resolved to its email via
 *   the email_for_username RPC, then signInWithPassword. Credential
 *   failures show the same generic error — the UI never says which half
 *   was wrong — but backend failures (network, 5xx, rate limit, RPC
 *   errors) get their own honest message instead of blaming the password.
 * - Forgot password: resetPasswordForEmail; the link returns through
 *   /auth/callback (PKCE code or token_hash, so it works cross-device)
 *   to /login?setpassword=1 (SetNewPassword below).
 *
 * The session lands in the store via onAuthStateChange; `onSignedIn`
 * fires once a session exists so callers can navigate (nextPath/join).
 */

type Mode = "login" | "signup" | "reset";

const GENERIC_LOGIN_ERROR = "Wrong username/email or password.";
const NETWORK_ERROR =
  "Could not reach Tabsy. Check your connection and try again.";
const SERVER_ERROR =
  "Tabsy hit a server problem. Wait a moment and try again.";
const RATE_LIMIT_ERROR = "Too many attempts. Wait a minute and try again.";

export interface AuthErrorLike {
  status?: number;
  code?: string;
  message?: string;
  name?: string;
}

export type AuthFailureKind =
  | "rate_limited"
  | "network"
  | "server"
  | "invalid_credentials"
  | "email_not_confirmed"
  | "weak_password"
  | "same_password"
  | "expired_link"
  | "unknown";

/**
 * Bucket a Supabase auth (or RPC) error so each failure gets an honest
 * message: a dead network or a 5xx is not a wrong password, and a weak
 * new password is not an expired reset link. Prefers the stable error
 * `code`, falls back to status, then message text (older responses and
 * PostgREST errors may only carry a message).
 */
export function classifyAuthError(
  error: AuthErrorLike | null | undefined,
): AuthFailureKind {
  if (!error) return "unknown";
  const code = error.code ?? "";
  const message = error.message ?? "";
  if (
    error.status === 429 ||
    code === "over_request_rate_limit" ||
    code === "over_email_send_rate_limit" ||
    code === "over_sms_send_rate_limit" ||
    /rate limit|too many/i.test(message)
  ) {
    return "rate_limited";
  }
  // auth-js wraps fetch failures as AuthRetryableFetchError with status 0;
  // its 502/503/504 variants carry that status and count as server errors.
  if (
    error.status === 0 ||
    /failed to fetch|fetch failed|network|load failed/i.test(message)
  ) {
    return "network";
  }
  if ((error.status ?? 0) >= 500) return "server";
  if (
    code === "weak_password" ||
    /password.*(weak|too short|at least|should be)/i.test(message)
  ) {
    return "weak_password";
  }
  if (
    code === "same_password" ||
    /same as (the |your )?old|different from (the |your )?old/i.test(message)
  ) {
    return "same_password";
  }
  if (
    code === "otp_expired" ||
    code === "session_not_found" ||
    code === "session_expired" ||
    code === "user_not_found" ||
    /auth session missing|session.*(missing|expired|not found)|token.*(expired|invalid)|link.*expired|otp.*expired/i.test(
      message,
    )
  ) {
    return "expired_link";
  }
  if (code === "email_not_confirmed" || /email not confirmed/i.test(message)) {
    return "email_not_confirmed";
  }
  if (
    code === "invalid_credentials" ||
    /invalid (login )?credentials/i.test(message)
  ) {
    return "invalid_credentials";
  }
  return "unknown";
}

/** Message for failures that are the backend's fault, else null. */
function backendErrorMessage(kind: AuthFailureKind): string | null {
  if (kind === "rate_limited") return RATE_LIMIT_ERROR;
  if (kind === "network") return NETWORK_ERROR;
  if (kind === "server") return SERVER_ERROR;
  return null;
}

function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  hint,
  autoFocus = false,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
  hint?: string;
  autoFocus?: boolean;
  disabled?: boolean;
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
          disabled={disabled}
          className={`${inputClass} pr-12 disabled:opacity-60`}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          disabled={disabled}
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
  // Synchronous twin of `busy`: state updates land after render, so a
  // double Enter (or Enter + tap) in the same tick would slip past a
  // state-only guard. Handlers check/set this ref before any await.
  const busyRef = useRef(false);

  function beginSubmit() {
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
  }

  function endSubmit() {
    busyRef.current = false;
    setBusy(false);
  }

  function switchMode(next: Mode) {
    if (busyRef.current) return;
    haptic("tap");
    setMode(next);
    setError(null);
    setNotice(null);
  }

  /**
   * Resolve a username-or-email identifier to an email. "not_found"
   * covers unknown usernames and malformed input (callers answer with
   * the generic credential error / anti-enumeration notice); "backend"
   * means the lookup itself failed and must not be reported as a wrong
   * password or a missing account.
   */
  async function resolveEmail(
    raw: string,
  ): Promise<
    | { email: string; failure: null }
    | { email: null; failure: "not_found" }
    | { email: null; failure: "backend"; message: string }
  > {
    const parsed = parseLoginIdentifier(raw);
    if (!parsed) return { email: null, failure: "not_found" };
    if (parsed.kind === "email") return { email: parsed.email, failure: null };
    const { data, error: rpcError } = await createClient().rpc(
      "email_for_username",
      { p_username: parsed.username },
    );
    if (rpcError) {
      return {
        email: null,
        failure: "backend",
        message:
          backendErrorMessage(classifyAuthError(rpcError)) ?? SERVER_ERROR,
      };
    }
    if (typeof data !== "string" || !data) {
      return { email: null, failure: "not_found" };
    }
    return { email: data, failure: null };
  }

  async function logIn() {
    if (busyRef.current) return;
    if (!identifier.trim() || !password) {
      setError("Enter your username or email, and your password.");
      return;
    }
    beginSubmit();
    try {
      const resolved = await resolveEmail(identifier);
      if (!resolved.email) {
        haptic("error");
        setError(
          resolved.failure === "backend"
            ? resolved.message
            : GENERIC_LOGIN_ERROR,
        );
        return;
      }
      const { error: signInError } = await createClient().auth.signInWithPassword({
        email: resolved.email,
        password,
      });
      if (signInError) {
        haptic("error");
        const kind = classifyAuthError(signInError);
        setError(
          backendErrorMessage(kind) ??
            (kind === "email_not_confirmed"
              ? "Confirm your email first, then log in. Check your inbox for the confirmation link."
              : GENERIC_LOGIN_ERROR),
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
      setError(NETWORK_ERROR);
    } finally {
      endSubmit();
    }
  }

  async function createAccount() {
    if (busyRef.current) return;
    const handle = normalizeUsername(username);
    const problem = usernameProblem(handle);
    if (problem) {
      setError(problem);
      return;
    }
    const trimmedEmail = normalizeEmail(email);
    if (!trimmedEmail) {
      setError("Enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    beginSubmit();
    try {
      const supabase = createClient();
      // Friendly pre-check; the unique index is the real guard, so a race
      // between this check and signUp still cannot double-claim a handle.
      const { data: available, error: checkError } = await supabase.rpc(
        "username_available",
        { p_username: handle },
      );
      if (checkError) {
        haptic("error");
        setError(
          backendErrorMessage(classifyAuthError(checkError)) ??
            "Could not check that username. Try again in a moment.",
        );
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
        const kind = classifyAuthError(signUpError);
        const backendMessage = backendErrorMessage(kind);
        if (backendMessage) {
          setError(backendMessage);
          return;
        }
        if (kind === "weak_password") {
          setError(
            "That password is too weak. Use at least 8 characters, ideally a mix of letters, numbers and symbols.",
          );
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
      setError(NETWORK_ERROR);
    } finally {
      endSubmit();
    }
  }

  async function sendReset() {
    if (busyRef.current) return;
    if (!identifier.trim()) {
      setError("Enter your username or email first.");
      return;
    }
    beginSubmit();
    try {
      const resolved = await resolveEmail(identifier);
      if (!resolved.email && resolved.failure === "backend") {
        // The lookup itself failed; that says nothing about whether the
        // account exists, so it is safe (and honest) to surface it.
        haptic("error");
        setError(resolved.message);
        return;
      }
      if (resolved.email) {
        const { error: resetError } =
          await createClient().auth.resetPasswordForEmail(resolved.email, {
            redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(
              `/login?setpassword=1&next=${encodeURIComponent(nextPath)}`,
            )}`,
          });
        if (resetError) {
          const kind = classifyAuthError(resetError);
          if (kind === "rate_limited") {
            haptic("error");
            setError(
              "Reset emails are rate-limited right now. Wait a while, then try again.",
            );
            return;
          }
          const backendMessage = backendErrorMessage(kind);
          if (backendMessage) {
            haptic("error");
            setError(backendMessage);
            return;
          }
          // Any other error falls through to the generic notice below so
          // the response never reveals whether an account matched.
        }
      }
      // Same message whether or not an account matched.
      setNotice(
        "If an account matches, a password reset link is on its way. " +
          "Reset emails are limited to a few per hour, so give it a " +
          "little time before asking for another.",
      );
    } catch {
      haptic("error");
      setError(NETWORK_ERROR);
    } finally {
      endSubmit();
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
              disabled={busy}
              onClick={() => switchMode(option.value)}
              className={`h-11 rounded-full font-semibold transition disabled:opacity-60 ${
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
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault();
          // Enter key included: handlers re-check the busy ref first.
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
                  disabled={busy}
                  className={`${inputClass} pl-9 disabled:opacity-60`}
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
                disabled={busy}
                className={`${inputClass} disabled:opacity-60`}
              />
            </label>
            <PasswordField
              label="Password"
              value={password}
              onChange={setPassword}
              autoComplete="new-password"
              hint="At least 8 characters."
              disabled={busy}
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
                disabled={busy}
                className={`${inputClass} disabled:opacity-60`}
              />
            </label>
            <PasswordField
              label="Password"
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
              disabled={busy}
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
              disabled={busy}
              onClick={() => switchMode("reset")}
              className="flex h-11 w-full items-center justify-center text-sm font-semibold text-muted transition hover:text-ink disabled:opacity-60"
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
                disabled={busy}
                className={`${inputClass} disabled:opacity-60`}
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
              disabled={busy}
              onClick={() => switchMode("login")}
              className="flex h-11 w-full items-center justify-center text-sm font-semibold text-muted transition hover:text-ink disabled:opacity-60"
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
 * Landing form for password-reset links: /auth/callback turns the link
 * (PKCE code or token_hash, so it works on a different device than the
 * one that asked) into a recovery session and redirects to
 * /login?setpassword=1, where this sets the new password on that session.
 */
export function SetNewPassword({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  async function save() {
    if (busyRef.current) return;
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (confirmPassword !== password) {
      haptic("error");
      setError("Those passwords do not match. Type the same one twice.");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const { error: updateError } = await createClient().auth.updateUser({
        password,
      });
      if (updateError) {
        haptic("error");
        const kind = classifyAuthError(updateError);
        setError(
          backendErrorMessage(kind) ??
            (kind === "weak_password"
              ? "That password is too weak. Use at least 8 characters, ideally a mix of letters, numbers and symbols."
              : kind === "same_password"
                ? "That is already your password. Pick a different one."
                : kind === "expired_link"
                  ? "That reset link has expired or was already used. Request a fresh one from the log in form."
                  : "Could not update your password. Try again, and if it keeps failing, request a fresh reset link."),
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
      setError(NETWORK_ERROR);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-4"
      aria-busy={busy}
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
        disabled={busy}
      />
      <PasswordField
        label="Confirm new password"
        value={confirmPassword}
        onChange={setConfirmPassword}
        autoComplete="new-password"
        disabled={busy}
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
