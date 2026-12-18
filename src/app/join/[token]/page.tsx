import type { Metadata } from "next";
import { JoinClient, type DemoPreview } from "./join-client";
import { isSupabaseConfigured } from "@/lib/env";

export const metadata: Metadata = {
  title: "Join a group",
  robots: { index: false, follow: false },
};

export default async function JoinPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ g?: string; e?: string; c?: string; n?: string; by?: string }>;
}) {
  const { token } = await params;
  const query = await searchParams;
  // Configured builds render ONLY what get_invitation_preview returns for
  // the token. Query-string preview text is attacker-controlled and would
  // turn this page into a phishing canvas on the real domain, so it is
  // honoured only in unconfigured dev builds where demo links are made.
  const demo: DemoPreview | null = isSupabaseConfigured
    ? null
    : {
        groupName: query.g?.slice(0, 40) || "a Tabsy group",
        emoji: query.e?.slice(0, 4) || "💸",
        color: /^#[0-9a-fA-F]{6}$/.test(query.c ?? "") ? query.c! : "#FFB400",
        memberCount: Math.min(999, Math.max(1, parseInt(query.n ?? "1", 10) || 1)),
        inviter: query.by?.slice(0, 40),
      };
  return <JoinClient token={token} demo={demo} />;
}
