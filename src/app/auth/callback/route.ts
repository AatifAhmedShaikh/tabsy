import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/redirect";
import { isSupabaseConfigured } from "@/lib/env";

/**
 * Landing route for emailed auth links. Two link shapes arrive here:
 *
 * - PKCE: `?code=…` from the default Supabase email template. The code
 *   verifier lives in a cookie on the device that requested the email,
 *   so these links only work on that same device/browser.
 * - Token hash: `?token_hash=…&type=recovery` (or signup/invite/…) from
 *   templates using {{ .TokenHash }}. verifyOtp needs no local verifier,
 *   so a reset requested on a phone can be finished on a laptop.
 *
 * Recovery links land on /login?setpassword=1 (preserving `next` for
 * after the password is set); everything else goes to `next`.
 */

const OTP_TYPES: ReadonlySet<string> = new Set([
  "recovery",
  "signup",
  "invite",
  "magiclink",
  "email",
  "email_change",
]);

function recoveryDestination(next: string): string {
  // sendReset already encodes the set-password landing in `next`.
  if (next.startsWith("/login?setpassword=1")) return next;
  return `/login?setpassword=1&next=${encodeURIComponent(next)}`;
}

type FailureReason = "failed" | "expired" | "unavailable";

function failureReason(error: {
  status?: number;
  code?: string;
  message?: string;
}): FailureReason {
  if (
    error.code === "otp_expired" ||
    /token.*(expired|invalid)|link.*expired|otp.*expired/i.test(
      error.message ?? "",
    )
  ) {
    return "expired";
  }
  if (
    error.status === 0 ||
    (error.status ?? 0) >= 500 ||
    /failed to fetch|fetch failed|network|load failed/i.test(
      error.message ?? "",
    )
  ) {
    return "unavailable";
  }
  return "failed";
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const next = safeNextPath(searchParams.get("next")) ?? "/app";

  const fail = (reason: FailureReason) =>
    NextResponse.redirect(
      `${origin}/login?auth=${reason}&next=${encodeURIComponent(next)}`,
    );

  // Supabase itself bounced the link (e.g. otp_expired from /verify).
  const errorCode = searchParams.get("error_code");
  if (errorCode || searchParams.get("error")) {
    return fail(errorCode === "otp_expired" ? "expired" : "failed");
  }

  if (!isSupabaseConfigured) return fail("failed");

  const supabase = await createClient();

  if (tokenHash && type && OTP_TYPES.has(type)) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: type as EmailOtpType,
    });
    if (!error) {
      const destination =
        type === "recovery" ? recoveryDestination(next) : next;
      return NextResponse.redirect(`${origin}${destination}`);
    }
    return fail(failureReason(error));
  }

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const destination =
        type === "recovery" ? recoveryDestination(next) : next;
      return NextResponse.redirect(`${origin}${destination}`);
    }
    return fail(failureReason(error));
  }

  return fail("failed");
}
