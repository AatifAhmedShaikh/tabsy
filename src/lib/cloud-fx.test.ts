import { beforeEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { clearLiveFxRateCache, cloudFetchLiveFxRate } from "./cloud";

/**
 * Minimal fake of the PostgREST query builder chain cloud.ts uses:
 * from().select().eq().order().limit().abortSignal().maybeSingle().
 * Rows are keyed by quote; `failures` makes matching selects error.
 */
function fakeSupabase(options: {
  rows?: Record<string, { rate_text?: string; rate?: number } | null>;
  /** Return an error for selects whose column list matches. */
  failSelectsMatching?: RegExp;
  failAll?: boolean;
}) {
  const calls: { table: string; columns: string; quote: string }[] = [];
  const client = {
    from(table: string) {
      return {
        select(columns: string) {
          let quote = "";
          const builder = {
            eq(_column: string, value: string) {
              quote = value;
              return builder;
            },
            order() {
              return builder;
            },
            limit() {
              return builder;
            },
            abortSignal() {
              return builder;
            },
            async maybeSingle() {
              calls.push({ table, columns, quote });
              if (
                options.failAll ||
                (options.failSelectsMatching && options.failSelectsMatching.test(columns))
              ) {
                return { data: null, error: { message: "boom" } };
              }
              const row = options.rows?.[quote];
              return {
                data: row ? { quote, rate_date: "2026-12-18", ...row } : null,
                error: null,
              };
            },
          };
          return builder;
        },
      };
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

beforeEach(() => {
  clearLiveFxRateCache();
});

describe("cloudFetchLiveFxRate", () => {
  it("computes the exact cross rate from the latest USD-based rows", async () => {
    const { client, calls } = fakeSupabase({
      rows: { AED: { rate_text: "3.67250000000000" }, INR: { rate_text: "83.20000000000000" } },
    });
    await expect(cloudFetchLiveFxRate(client, "AED", "INR")).resolves.toBe(
      "22.65486725663717",
    );
    expect(calls.map((c) => c.quote).sort()).toEqual(["AED", "INR"]);
    expect(calls.every((c) => c.table === "fx_rates")).toBe(true);
    // Exact text cast requested, not a JSON float.
    expect(calls.every((c) => c.columns.includes("rate::text"))).toBe(true);
  });

  it("caches per quote for the session", async () => {
    const { client, calls } = fakeSupabase({
      rows: { AED: { rate_text: "3.6725" }, INR: { rate_text: "83.2" } },
    });
    await cloudFetchLiveFxRate(client, "AED", "INR");
    const afterFirst = calls.length;
    await cloudFetchLiveFxRate(client, "AED", "INR");
    await cloudFetchLiveFxRate(client, "INR", "AED");
    expect(calls.length).toBe(afterFirst);
  });

  it("needs no query for USD or same-currency pairs", async () => {
    const { client, calls } = fakeSupabase({
      rows: { INR: { rate_text: "88.40" } },
    });
    await expect(cloudFetchLiveFxRate(client, "USD", "INR")).resolves.toBe("88.4");
    await expect(cloudFetchLiveFxRate(client, "INR", "INR")).resolves.toBe("1");
    expect(calls.map((c) => c.quote)).toEqual(["INR"]);
  });

  it("resolves null when a currency has no stored row", async () => {
    const { client } = fakeSupabase({ rows: { INR: { rate_text: "83.2" } } });
    await expect(cloudFetchLiveFxRate(client, "ZAR", "INR")).resolves.toBeNull();
  });

  it("resolves null on fetch failure and retries next time (not cached)", async () => {
    const failing = fakeSupabase({ failAll: true });
    await expect(
      cloudFetchLiveFxRate(failing.client, "AED", "INR"),
    ).resolves.toBeNull();
    const working = fakeSupabase({
      rows: { AED: { rate_text: "3.6725" }, INR: { rate_text: "83.2" } },
    });
    await expect(
      cloudFetchLiveFxRate(working.client, "AED", "INR"),
    ).resolves.toBe("22.65486725663717");
  });

  it("falls back to the plain rate column if the text cast is rejected", async () => {
    const { client, calls } = fakeSupabase({
      rows: { AED: { rate: 3.6725 }, INR: { rate: 83.2 } },
      failSelectsMatching: /rate::text/,
    });
    await expect(cloudFetchLiveFxRate(client, "AED", "INR")).resolves.toBe(
      "22.65486725663717",
    );
    expect(calls.some((c) => c.columns === "quote, rate, rate_date")).toBe(true);
  });
});
