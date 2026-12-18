import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/primitives";

export const metadata: Metadata = {
  title: "Join a group",
  robots: { index: false, follow: false },
};

export default async function JoinPage({
  searchParams,
}: {
  searchParams: Promise<{ g?: string; e?: string; c?: string; n?: string; by?: string }>;
}) {
  const params = await searchParams;
  const groupName = params.g?.slice(0, 40) || "a Tabsy group";
  const emoji = params.e?.slice(0, 4) || "💸";
  const color = /^#[0-9a-fA-F]{6}$/.test(params.c ?? "") ? params.c! : "#FFB400";
  const memberCount = Math.min(999, Math.max(1, parseInt(params.n ?? "1", 10) || 1));
  const inviter = params.by?.slice(0, 40);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[520px] flex-col px-5 py-8">
      <Link href="/" aria-label="Tabsy home">
        <Logo size={28} />
      </Link>
      <div
        className="mt-10 rounded-[28px] px-6 py-8 text-navy"
        style={{ background: color }}
      >
        <p className="text-[44px] leading-none" aria-hidden="true">{emoji}</p>
        <h1 className="mt-4 font-display text-[32px] font-extrabold leading-tight tracking-tight">
          {inviter ? `${inviter} invited you to ${groupName}` : `You're invited to ${groupName}`}
        </h1>
        <p className="mt-2 font-medium text-navy/70">
          {memberCount} {memberCount === 1 ? "member" : "members"} splitting expenses together
        </p>
      </div>

      <p className="mt-6 leading-relaxed text-muted">
        Join to see what you owe, add expenses, and settle over UPI. If the
        group already added you by name, you can claim your spot and keep your
        history.
      </p>

      <Link
        href="/app"
        className="mt-6 flex h-[52px] items-center justify-center rounded-[14px] bg-mango font-semibold text-navy transition active:translate-y-px"
      >
        Join {groupName}
      </Link>
      <p className="mt-3 text-center text-sm text-muted">
        By continuing you agree to the{" "}
        <Link href="/terms" className="underline underline-offset-2">Terms</Link> and{" "}
        <Link href="/privacy" className="underline underline-offset-2">Privacy Policy</Link>.
      </p>
      <p className="mt-auto pt-10 text-center text-sm text-muted">
        Link expired or already used? Ask whoever invited you for a fresh one.
      </p>
    </main>
  );
}
