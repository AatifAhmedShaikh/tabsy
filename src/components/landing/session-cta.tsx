"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/client";

/**
 * Header sign-in link that recognises a persistent session: signed-in
 * visitors see "Continue as <name>" into the app instead of "Sign in".
 */
export function SessionCta() {
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let cancelled = false;
    const supabase = createClient();
    supabase.auth.getSession().then(async ({ data }) => {
      const user = data.session?.user;
      if (!user || cancelled) return;
      const { data: profile } = await supabase
        .from("profiles")
        .select("display_name, username")
        .eq("id", user.id)
        .maybeSingle();
      if (!cancelled) {
        setName(
          profile?.display_name?.trim() ||
            (profile?.username ? `@${profile.username}` : null) ||
            user.email ||
            "your account",
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (name) {
    return (
      <Link
        href="/app"
        title={`Continue as ${name}`}
        className="inline-flex h-11 min-w-0 max-w-[38vw] items-center truncate whitespace-nowrap rounded-full px-2.5 text-[15px] font-semibold text-ink sm:max-w-none sm:px-4 sm:text-base"
      >
        Continue as {name}
      </Link>
    );
  }
  return (
    <Link
      href="/login"
      className="inline-flex h-11 shrink-0 items-center whitespace-nowrap rounded-full px-2.5 text-[15px] font-medium text-ink sm:px-4 sm:text-base"
    >
      Sign in
    </Link>
  );
}
