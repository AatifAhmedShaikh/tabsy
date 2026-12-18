import type { Metadata } from "next";
import { safeNextPath } from "@/lib/redirect";
import { LoginClient } from "./login-client";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    next?: string;
    auth?: string;
    deleted?: string;
    session?: string;
    mode?: string;
    setpassword?: string;
  }>;
}) {
  const params = await searchParams;
  const nextPath = safeNextPath(params.next) ?? "/app";
  return (
    <LoginClient
      nextPath={nextPath}
      authFailed={
        params.auth === "failed" ||
        params.auth === "expired" ||
        params.auth === "unavailable"
      }
      authFailure={
        params.auth === "expired"
          ? "expired"
          : params.auth === "unavailable"
            ? "unavailable"
            : "failed"
      }
      accountDeleted={params.deleted === "1"}
      sessionExpired={params.session === "expired"}
      initialMode={params.mode === "signup" ? "signup" : "login"}
      setPassword={params.setpassword === "1"}
    />
  );
}
