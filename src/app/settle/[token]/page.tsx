import type { Metadata } from "next";
import { SettleLinkClient } from "./settle-client";

export const metadata: Metadata = {
  title: "Settle up",
  robots: { index: false, follow: false },
};

export default async function SettleLinkPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  // Everything on this page comes from get_settle_link_preview for the
  // token. Query-string text is never rendered: it is attacker-controlled
  // and would turn this page into a phishing canvas on the real domain.
  return <SettleLinkClient token={token} />;
}
