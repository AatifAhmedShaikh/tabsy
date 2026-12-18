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
        className="inline-flex h-11 max-w-[46vw] items-center truncate rounded-full px-4 font-semibold text-ink"
      >
        Continue as {name}
      </Link>
    );
  }
  return (
    <Link
      href="/login"
      className="inline-flex h-11 items-center rounded-full px-4 font-medium text-ink"
    >
      Sign in
    </Link>
  );
}
