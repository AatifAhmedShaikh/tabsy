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
  searchParams: Promise<{ next?: string; auth?: string }>;
}) {
  const params = await searchParams;
  const nextPath = safeNextPath(params.next) ?? "/app";
  return <LoginClient nextPath={nextPath} authFailed={params.auth === "failed"} />;
}
