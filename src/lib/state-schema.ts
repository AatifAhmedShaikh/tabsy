import { z } from "zod";
import type { TabsyState } from "./types";

/**
 * Validation for demo state persisted in localStorage. Anything that does
 * not match exactly (corrupt, hand-edited, or from an incompatible older
 * build) is discarded and replaced with seed data — never trusted into
 * money maths.
 */
export const STORED_STATE_VERSION = 2;

const minor = z.number().int().finite();
const text = z.string().max(500);

const memberSchema = z.object({
  id: z.string().min(1),
  name: text,
  isYou: z.boolean().optional(),
  placeholder: z.boolean().optional(),
  upiId: z.string().max(100).optional(),
  venmoUsername: z.string().max(20).optional(),
  cashAppTag: z.string().max(24).optional(),
  joinedAt: z.string(),
});

const groupSchema = z.object({
  id: z.string().min(1),
  name: text,
  emoji: z.string().max(16),
  color: z.string().max(32),
  type: z.enum(["trip", "flat", "dinner", "other"]),
  currency: z.string().regex(/^[A-Z]{3}$/),
  members: z.array(memberSchema).max(500),
  archivedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  lastCurrencyUsed: z.string().regex(/^[A-Z]{3}$/).optional(),
  lockedRates: z.record(z.string(), z.string()).optional(),
});

const expenseSchema = z.object({
  id: z.string().min(1),
  groupId: z.string().min(1),
  description: text,
  category: text,
  amountMinor: minor,
  originalAmountMinor: minor,
  originalCurrency: z.string().regex(/^[A-Z]{3}$/),
  fxRate: z.string().max(40),
  fxRateSource: z.enum(["auto", "manual", "group_locked"]),
  paidByMemberId: z.string().min(1),
  splits: z
    .array(
      z.object({
        memberId: z.string().min(1),
        shareMinor: minor,
        weight: z.number().finite().nullable().optional(),
      }),
    )
    .max(500),
  splitMethod: z.enum(["equal", "exact", "percentage", "shares"]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: text.optional(),
  createdByMemberId: z.string().min(1),
  deletedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  version: z.number().int().optional(),
});

const settlementSchema = z.object({
  id: z.string().min(1),
  groupId: z.string().min(1),
  fromMemberId: z.string().min(1),
  toMemberId: z.string().min(1),
  amountMinor: minor,
  originalAmountMinor: minor,
  originalCurrency: z.string().regex(/^[A-Z]{3}$/),
  fxRate: z.string().max(40),
  method: z.enum(["upi", "venmo", "cashapp", "cash", "bank", "other"]),
  note: text.optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(["pending", "confirmed", "voided"]).optional(),
  source: z.enum(["app", "settle_link"]).optional(),
  voidedAt: z.string().nullable().optional(),
  voidReason: text.optional(),
  recordedByMemberId: z.string().min(1),
  createdAt: z.string(),
});

export const tabsyStateSchema = z.object({
  profile: z.object({
    name: text,
    username: z
      .string()
      .regex(/^[a-z0-9_]{3,20}$/)
      .nullable()
      .optional(),
    upiId: z.string().max(100),
    // Optional so state stored before these handles existed still parses;
    // parseStoredState fills the defaults.
    venmoUsername: z.string().max(20).optional(),
    cashAppTag: z.string().max(24).optional(),
    defaultCurrency: z.string().regex(/^[A-Z]{3}$/),
    theme: z.enum(["system", "light", "dark"]),
  }),
  groups: z.array(groupSchema).max(1000),
  expenses: z.array(expenseSchema).max(100000),
  settlements: z.array(settlementSchema).max(100000),
  activity: z
    .array(
      z.object({
        id: z.string().min(1),
        groupId: z.string().min(1),
        text: z.string().max(1000),
        detail: z.string().max(1000).optional(),
        createdAt: z.string(),
        kind: z.enum(["expense", "settlement", "member", "group", "invite"]),
      }),
    )
    .max(100000),
  lastGroupId: z.string().nullable(),
});

const storedSchema = z.object({
  version: z.literal(STORED_STATE_VERSION),
  state: tabsyStateSchema,
});

/**
 * Parse a localStorage payload. Accepts the current versioned envelope and
 * the legacy bare-state format (validated the same way). Returns null for
 * anything else so the caller falls back to seed data.
 */
export function parseStoredState(raw: string): TabsyState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const envelope = storedSchema.safeParse(parsed);
  if (envelope.success) return withProfileDefaults(envelope.data.state as TabsyState);
  const legacy = tabsyStateSchema.safeParse(parsed);
  if (legacy.success) return withProfileDefaults(legacy.data as TabsyState);
  return null;
}

/** Fill profile fields added after older payloads were stored. */
function withProfileDefaults(state: TabsyState): TabsyState {
  return {
    ...state,
    profile: {
      ...state.profile,
      venmoUsername: state.profile.venmoUsername ?? "",
      cashAppTag: state.profile.cashAppTag ?? "",
    },
  };
}

export function serializeState(state: TabsyState): string {
  return JSON.stringify({ version: STORED_STATE_VERSION, state });
}
