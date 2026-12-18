import { z } from "zod";

/**
 * Public env must never crash the app. A blank, missing, or malformed
 * Supabase value simply means "not configured" and Tabsy runs in demo
 * mode instead of white-screening on a zod throw.
 */
function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function validUrl(value: string | undefined): string | undefined {
  const cleaned = clean(value);
  if (!cleaned) return undefined;
  return z.string().url().safeParse(cleaned).success ? cleaned : undefined;
}

export const publicEnv = {
  NEXT_PUBLIC_SUPABASE_URL: validUrl(process.env.NEXT_PUBLIC_SUPABASE_URL),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: clean(
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  ),
  NEXT_PUBLIC_SITE_URL: validUrl(process.env.NEXT_PUBLIC_SITE_URL),
};

/** True once a Supabase project is connected; until then Tabsy runs local-first. */
export const isSupabaseConfigured = Boolean(
  publicEnv.NEXT_PUBLIC_SUPABASE_URL &&
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
);
