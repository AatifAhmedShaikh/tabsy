import type { SupabaseClient, User } from "@supabase/supabase-js";
import { normalizeRateValue, usdCrossRate } from "./fx-rates";
import {
  GROUP_COLORS,
  type ActivityItem,
  type Expense,
  type Group,
  type Member,
  type Settlement,
  type TabsyState,
} from "./types";

/**
 * Cloud data layer: reads Supabase rows (RLS-scoped to the signed-in user)
 * and maps them onto the same TabsyState shape the demo store uses, and
 * performs every write through the SECURITY DEFINER RPCs in
 * supabase/migrations/0001_initial_schema.sql. Direct table writes are
 * revoked server-side, so there is deliberately no insert/update here.
 */

// --- colour keys <-> hex -------------------------------------------------

export function colorKeyFromHex(hex: string): string {
  const match = GROUP_COLORS.find(
    (c) => c.value.toLowerCase() === hex.toLowerCase(),
  );
  return match ? match.name.toLowerCase() : "mango";
}

export function hexFromColorKey(key: string): string {
  const match = GROUP_COLORS.find((c) => c.name.toLowerCase() === key);
  return match ? match.value : GROUP_COLORS[0].value;
}

// --- row shapes (only the columns we select) ------------------------------

interface ProfileRow {
  id: string;
  display_name: string;
  username?: string | null;
  upi_id: string | null;
  // Optional: absent until migration 0006 is applied (see profileSelect).
  venmo_username?: string | null;
  cash_app_tag?: string | null;
  default_currency: string;
  flags: { theme?: string } | null;
}
interface GroupRow {
  id: string;
  name: string;
  emoji: string;
  color: string;
  type: Group["type"];
  currency: string;
  archived_at: string | null;
  created_at: string;
}
interface MemberRow {
  id: string;
  group_id: string;
  user_id: string | null;
  display_name: string;
  status: string;
  joined_at: string;
}
interface CategoryRow {
  id: string;
  key: string;
  name: string;
}
interface ExpenseRow {
  id: string;
  group_id: string;
  paid_by_member_id: string;
  amount_minor: number;
  original_amount_minor: number;
  original_currency: string;
  fx_rate: number | string;
  fx_rate_source: Expense["fxRateSource"];
  description: string;
  category_id: string | null;
  expense_date: string;
  note: string | null;
  split_method: Expense["splitMethod"];
  created_by_member_id: string;
  version: number;
  deleted_at: string | null;
  created_at: string;
}
interface SplitRow {
  expense_id: string;
  member_id: string;
  share_minor: number;
  weight: number | null;
}
interface SettlementRow {
  id: string;
  group_id: string;
  from_member_id: string;
  to_member_id: string;
  amount_minor: number;
  original_amount_minor: number;
  original_currency: string;
  fx_rate: number | string;
  method: Settlement["method"];
  note: string | null;
  settled_on: string;
  status: string;
  source?: string | null;
  recorded_by_member_id: string;
  void_reason: string | null;
  created_at: string;
}
interface ActivityRow {
  id: string;
  group_id: string;
  actor_member_id: string | null;
  type: string;
  payload: Record<string, unknown> | null;
  created_at: string;
}
interface GroupFxRow {
  group_id: string;
  currency: string;
  rate: number | string;
}

/**
 * Map a raw server/auth/network error onto copy that is safe to show.
 * The RPCs raise plain-English exceptions ("only the owner can archive
 * the group"); those pass through. Anything technical (Postgres,
 * PostgREST, JWT, fetch failures) becomes a friendly sentence — the raw
 * detail is logged by `fail` / the caller, never toasted.
 */
export function friendlyErrorMessage(
  error: unknown,
  fallback = "Something went wrong. Check your connection and try again.",
): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : error && typeof error === "object" && "message" in error
          ? String((error as { message: unknown }).message ?? "")
          : "";
  const msg = raw.trim();
  if (!msg) return fallback;
  const lower = msg.toLowerCase();

  if (/failed to fetch|network|load failed|fetch failed|networkerror|timed out|timeout/.test(lower))
    return "Could not reach Tabsy. Check your connection and try again.";
  if (/jwt|token.*(expired|invalid)|session.*(expired|missing)|not signed in|unauthorized|401/.test(lower))
    return "Your session has expired. Sign in again to continue.";
  if (/rate limit|too many requests|429/.test(lower))
    return "Too many tries just now. Wait a minute and try again.";
  if (/this group is archived/.test(lower))
    return "This group is archived, so it is read-only. Unarchive it to make changes.";
  if (/someone else changed this expense/.test(lower))
    return "Someone else changed this just now. Refresh and try again.";
  if (/only the owner can/.test(lower))
    return "Only the group owner can do that.";
  if (/not a member of this group|you were removed from this group/.test(lower))
    return "You are no longer a member of this group.";
  if (/invite link is no longer valid/.test(lower))
    return "That invite link is no longer valid. Ask for a fresh one.";
  if (/every participant must be an active member|payer must be an active member|both people must be members/.test(lower))
    return "Someone in this split is no longer an active member of the group.";
  if (/duplicate key|already exists|unique constraint/.test(lower))
    return "That already exists, so nothing was changed.";
  if (/permission denied|row-level security|rls|insufficient_privilege|42501/.test(lower))
    return "You do not have permission to do that.";
  if (/could not find the function|schema cache|pgrst|relation .* does not exist|column .* does not exist/.test(lower))
    return "Tabsy is still updating on the server. Try again in a few minutes.";

  // RPC exceptions are written as short human sentences; let those
  // through (capitalised), but never leak SQL/identifier-shaped text.
  const looksTechnical =
    /[_={}[\]<>]|::|\bsql\b|\bpostgres|\bconstraint\b|\bviolates\b|\bnull value\b|\binvalid input\b|\bsyntax\b/i.test(
      msg,
    );
  if (!looksTechnical && msg.length <= 160 && /^[a-zA-Z]/.test(msg)) {
    return msg.charAt(0).toUpperCase() + msg.slice(1);
  }
  return fallback;
}

function fail(error: { message: string } | null): void {
  if (error) {
    console.error("[tabsy] server error:", error);
    throw new Error(friendlyErrorMessage(error));
  }
}

const PROFILE_COLUMNS =
  "id, display_name, username, upi_id, venmo_username, cash_app_tag, default_currency, flags";
const PROFILE_COLUMNS_LEGACY =
  "id, display_name, username, upi_id, default_currency, flags";
const GROUPMATE_PROFILE_COLUMNS =
  "id, display_name, upi_id, venmo_username, cash_app_tag, default_currency, flags";
const GROUPMATE_PROFILE_COLUMNS_LEGACY =
  "id, display_name, upi_id, default_currency, flags";

/**
 * Run a profiles select, retrying without the payment-handle columns if
 * migration 0006 has not been applied yet, so an early client deploy
 * degrades to "no Venmo/Cash App handles" instead of failing to load.
 */
async function profileSelect<T>(
  run: (columns: string) => PromiseLike<{ data: T; error: { message: string } | null }>,
  columns: string,
  legacyColumns: string,
): Promise<T> {
  const first = await run(columns);
  if (!first.error) return first.data;
  if (!/venmo_username|cash_app_tag/.test(first.error.message)) {
    fail(first.error);
  }
  const retry = await run(legacyColumns);
  fail(retry.error);
  return retry.data;
}

const ACTIVITY_KIND: Record<string, ActivityItem["kind"]> = {
  expense_created: "expense",
  expense_updated: "expense",
  expense_deleted: "expense",
  expense_restored: "expense",
  settlement_recorded: "settlement",
  settlement_pending: "settlement",
  settlement_confirmed: "settlement",
  settlement_rejected: "settlement",
  settlement_claimed: "settlement",
  settlement_voided: "settlement",
  settle_link_created: "invite",
  settle_link_revoked: "invite",
  expenses_resplit: "expense",
  placeholder_added: "member",
  member_joined: "member",
  member_claimed: "member",
  member_renamed: "member",
  member_removed: "member",
  member_left: "member",
  members_merged: "member",
  ownership_transferred: "member",
  invite_created: "invite",
  invites_revoked: "invite",
};

function activityText(
  row: ActivityRow,
  actorName: string,
  isActorYou: boolean,
): { text: string; detail?: string } {
  const who = isActorYou ? "You" : actorName;
  const payload = row.payload ?? {};
  const after =
    payload.after && typeof payload.after === "object"
      ? (payload.after as Record<string, unknown>)
      : null;
  const description =
    typeof payload.description === "string"
      ? payload.description
      : typeof after?.description === "string"
        ? after.description
        : null;
  const displayName =
    typeof payload.display_name === "string" ? payload.display_name : null;
  switch (row.type) {
    case "group_created":
      return { text: `${who} created the group` };
    case "group_updated":
      return { text: `${who} updated the group` };
    case "group_archived":
      return { text: `${who} archived the group` };
    case "group_unarchived":
      return { text: `${who} unarchived the group` };
    case "expense_created":
      return { text: `${who} added ${description ?? "an expense"}` };
    case "expense_updated":
      return { text: `${who} edited ${description ?? "an expense"}` };
    case "expense_deleted":
      return { text: `${who} deleted ${description ?? "an expense"}` };
    case "expense_restored":
      return { text: `${who} restored ${description ?? "an expense"}` };
    case "settlement_recorded":
      return { text: `${who} recorded a settlement` };
    case "settlement_pending":
      return {
        text: `${who} marked a settlement as paid`,
        detail: "Waiting for the receiver to confirm",
      };
    case "settlement_confirmed":
      return { text: `${who} confirmed a settlement` };
    case "settlement_rejected":
      return {
        text: `${who} rejected a settlement claim`,
        detail: typeof payload.reason === "string" ? payload.reason : undefined,
      };
    case "settlement_claimed":
      return {
        text: `${who} says they paid`,
        detail: "Via settle link · waiting for confirmation",
      };
    case "settle_link_created":
      return { text: `${who} created a settle link` };
    case "settle_link_revoked":
      return { text: `${who} revoked a settle link` };
    case "expenses_resplit":
      return {
        text: `${who} included a member in past expenses`,
        detail:
          typeof payload.resplit_count === "number"
            ? `${payload.resplit_count} equal-split ${payload.resplit_count === 1 ? "expense" : "expenses"} re-split`
            : undefined,
      };
    case "settlement_voided":
      return {
        text: `${who} voided a settlement`,
        detail: typeof payload.reason === "string" ? payload.reason : undefined,
      };
    case "placeholder_added":
      return {
        text: `${who} added ${displayName ?? "someone"} by name`,
        detail: "Not on Tabsy yet",
      };
    case "member_joined":
      return { text: `${who} joined the group` };
    case "member_claimed":
      return { text: `${who} claimed their spot` };
    case "member_renamed":
      return { text: `${who} renamed a member to ${displayName ?? "a new name"}` };
    case "member_removed":
      return { text: `${who} removed a member` };
    case "member_left":
      return { text: `${who} left the group` };
    case "members_merged":
      return { text: `${who} merged two members` };
    case "ownership_transferred":
      return { text: `${who} transferred ownership` };
    case "invite_created":
      return { text: `${who} created an invite link` };
    case "invites_revoked":
      return { text: `${who} revoked invite links` };
    case "group_rate_locked":
      return { text: `${who} locked a trip exchange rate` };
    case "group_rate_cleared":
      return { text: `${who} cleared the locked rate` };
    default:
      return { text: `${who} made a change` };
  }
}

/** Fetch everything the signed-in user can see, mapped to TabsyState. */
export async function fetchCloudState(
  supabase: SupabaseClient,
  user: User,
): Promise<TabsyState> {
  const [profileData, membershipsRes, categoriesRes] = await Promise.all([
    profileSelect(
      (columns) =>
        supabase.from("profiles").select(columns).eq("id", user.id).maybeSingle(),
      PROFILE_COLUMNS,
      PROFILE_COLUMNS_LEGACY,
    ),
    supabase
      .from("group_members")
      .select("group_id")
      .eq("user_id", user.id)
      .eq("status", "active"),
    supabase.from("categories").select("id, key, name"),
  ]);
  fail(membershipsRes.error);
  fail(categoriesRes.error);

  const profile = profileData as ProfileRow | null;
  const categories = (categoriesRes.data ?? []) as CategoryRow[];
  const categoryNameById = new Map(categories.map((c) => [c.id, c.name]));
  const groupIds = [
    ...new Set(
      ((membershipsRes.data ?? []) as { group_id: string }[]).map(
        (m) => m.group_id,
      ),
    ),
  ];

  const themeFlag = profile?.flags?.theme;
  const baseProfile: TabsyState["profile"] = {
    name: profile?.display_name ?? "",
    username: profile?.username ?? null,
    upiId: profile?.upi_id ?? "",
    venmoUsername: profile?.venmo_username ?? "",
    cashAppTag: profile?.cash_app_tag ?? "",
    defaultCurrency: profile?.default_currency ?? "INR",
    theme:
      themeFlag === "light" || themeFlag === "dark" ? themeFlag : "system",
  };

  if (groupIds.length === 0) {
    return {
      profile: baseProfile,
      groups: [],
      expenses: [],
      settlements: [],
      activity: [],
      lastGroupId: null,
    };
  }

  const [groupsRes, membersRes, expensesRes, settlementsRes, activityRes, fxRes] =
    await Promise.all([
      supabase
        .from("groups")
        .select("id, name, emoji, color, type, currency, archived_at, created_at")
        .in("id", groupIds),
      supabase
        .from("group_members")
        .select("id, group_id, user_id, display_name, status, joined_at")
        .in("group_id", groupIds),
      supabase
        .from("expenses")
        .select(
          "id, group_id, paid_by_member_id, amount_minor, original_amount_minor, original_currency, fx_rate, fx_rate_source, description, category_id, expense_date, note, split_method, created_by_member_id, version, deleted_at, created_at",
        )
        .in("group_id", groupIds)
        .order("created_at", { ascending: false }),
      supabase
        .from("settlements")
        .select(
          "id, group_id, from_member_id, to_member_id, amount_minor, original_amount_minor, original_currency, fx_rate, method, note, settled_on, status, source, recorded_by_member_id, void_reason, created_at",
        )
        .in("group_id", groupIds)
        .order("created_at", { ascending: false }),
      supabase
        .from("activity_logs")
        .select("id, group_id, actor_member_id, type, payload, created_at")
        .in("group_id", groupIds)
        .order("created_at", { ascending: false })
        .limit(500),
      supabase
        .from("group_fx_rates")
        .select("group_id, currency, rate")
        .in("group_id", groupIds),
    ]);
  for (const res of [groupsRes, membersRes, expensesRes, settlementsRes, activityRes, fxRes]) {
    fail(res.error);
  }

  const groupRows = (groupsRes.data ?? []) as GroupRow[];
  const memberRows = (membersRes.data ?? []) as MemberRow[];
  const expenseRows = (expensesRes.data ?? []) as ExpenseRow[];
  const settlementRows = (settlementsRes.data ?? []) as SettlementRow[];
  const activityRows = (activityRes.data ?? []) as ActivityRow[];
  const fxRows = (fxRes.data ?? []) as GroupFxRow[];

  // Splits and groupmate profiles (UPI IDs are visible to groupmates by RLS).
  const expenseIds = expenseRows.map((e) => e.id);
  const memberUserIds = [
    ...new Set(
      memberRows.map((m) => m.user_id).filter((id): id is string => Boolean(id)),
    ),
  ];
  const [splitsRes, profilesRes] = await Promise.all([
    expenseIds.length
      ? supabase
          .from("expense_splits")
          .select("expense_id, member_id, share_minor, weight")
          .in("expense_id", expenseIds)
      : Promise.resolve({ data: [], error: null }),
    memberUserIds.length
      ? profileSelect(
          (columns) =>
            supabase.from("profiles").select(columns).in("id", memberUserIds),
          GROUPMATE_PROFILE_COLUMNS,
          GROUPMATE_PROFILE_COLUMNS_LEGACY,
        )
      : Promise.resolve([] as ProfileRow[]),
  ]);
  fail(splitsRes.error);

  const splitsByExpense = new Map<string, SplitRow[]>();
  for (const split of (splitsRes.data ?? []) as SplitRow[]) {
    const list = splitsByExpense.get(split.expense_id) ?? [];
    list.push(split);
    splitsByExpense.set(split.expense_id, list);
  }
  const profileById = new Map(
    ((profilesRes ?? []) as ProfileRow[]).map((p) => [p.id, p]),
  );

  const membersByGroup = new Map<string, Member[]>();
  const memberById = new Map<string, MemberRow>();
  for (const row of memberRows) {
    memberById.set(row.id, row);
    const memberProfile = row.user_id ? profileById.get(row.user_id) : undefined;
    const member: Member = {
      id: row.id,
      name:
        memberProfile && memberProfile.display_name.trim()
          ? memberProfile.display_name
          : row.display_name,
      // Carry the lifecycle status through: removed/left members stay
      // for balances + history but are excluded from new-expense
      // participants and member pickers (see isActiveMember).
      status:
        row.status === "active" || row.status === "left" || row.status === "removed"
          ? row.status
          : "removed",
      isYou: row.user_id === user.id,
      placeholder: row.user_id === null && row.status === "active",
      upiId: memberProfile?.upi_id ?? undefined,
      venmoUsername: memberProfile?.venmo_username ?? undefined,
      cashAppTag: memberProfile?.cash_app_tag ?? undefined,
      joinedAt: row.joined_at,
    };
    const list = membersByGroup.get(row.group_id) ?? [];
    list.push(member);
    membersByGroup.set(row.group_id, list);
  }

  const lockedByGroup = new Map<string, Record<string, string>>();
  for (const row of fxRows) {
    const rates = lockedByGroup.get(row.group_id) ?? {};
    rates[row.currency] = String(row.rate);
    lockedByGroup.set(row.group_id, rates);
  }

  const expenses: Expense[] = expenseRows.map((row) => ({
    id: row.id,
    groupId: row.group_id,
    description: row.description,
    category: row.category_id
      ? (categoryNameById.get(row.category_id) ?? "Other")
      : "Other",
    amountMinor: Number(row.amount_minor),
    originalAmountMinor: Number(row.original_amount_minor),
    originalCurrency: row.original_currency,
    fxRate: String(row.fx_rate),
    fxRateSource: row.fx_rate_source,
    paidByMemberId: row.paid_by_member_id,
    splits: (splitsByExpense.get(row.id) ?? []).map((s) => ({
      memberId: s.member_id,
      shareMinor: Number(s.share_minor),
      weight: s.weight === null ? null : Number(s.weight),
    })),
    splitMethod: row.split_method,
    date: row.expense_date,
    note: row.note ?? undefined,
    createdByMemberId: row.created_by_member_id,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    version: row.version,
  }));

  const lastCurrencyByGroup = new Map<string, string>();
  for (const expense of expenses) {
    if (!lastCurrencyByGroup.has(expense.groupId)) {
      lastCurrencyByGroup.set(expense.groupId, expense.originalCurrency);
    }
  }

  const groups: Group[] = groupRows
    .map((row) => ({
      id: row.id,
      name: row.name,
      emoji: row.emoji,
      color: hexFromColorKey(row.color),
      type: row.type,
      currency: row.currency,
      members: membersByGroup.get(row.id) ?? [],
      archivedAt: row.archived_at,
      createdAt: row.created_at,
      lastCurrencyUsed: lastCurrencyByGroup.get(row.id),
      lockedRates: lockedByGroup.get(row.id),
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const settlements: Settlement[] = settlementRows.map((row) => ({
    id: row.id,
    groupId: row.group_id,
    fromMemberId: row.from_member_id,
    toMemberId: row.to_member_id,
    amountMinor: Number(row.amount_minor),
    originalAmountMinor: Number(row.original_amount_minor),
    originalCurrency: row.original_currency,
    fxRate: String(row.fx_rate),
    method: row.method,
    note: row.note ?? undefined,
    date: row.settled_on,
    status:
      row.status === "pending" || row.status === "voided"
        ? row.status
        : "confirmed",
    source: row.source === "settle_link" ? "settle_link" : "app",
    voidedAt: row.status === "voided" ? row.created_at : null,
    voidReason: row.void_reason ?? undefined,
    recordedByMemberId: row.recorded_by_member_id,
    createdAt: row.created_at,
  }));

  const activity: ActivityItem[] = activityRows.map((row) => {
    const actor = row.actor_member_id
      ? memberById.get(row.actor_member_id)
      : undefined;
    const actorProfile = actor?.user_id
      ? profileById.get(actor.user_id)
      : undefined;
    const actorName =
      actorProfile && actorProfile.display_name.trim()
        ? actorProfile.display_name
        : (actor?.display_name ?? "Someone");
    const { text, detail } = activityText(
      row,
      actorName,
      actor?.user_id === user.id,
    );
    return {
      id: row.id,
      groupId: row.group_id,
      text,
      detail,
      createdAt: row.created_at,
      kind: ACTIVITY_KIND[row.type] ?? "group",
    };
  });

  return {
    profile: baseProfile,
    groups,
    expenses,
    settlements,
    activity,
    lastGroupId: null,
  };
}

// --- RPC writes ------------------------------------------------------------

async function rpc<T>(
  supabase: SupabaseClient,
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  fail(error);
  return data as T;
}

export async function cloudCreateGroup(
  supabase: SupabaseClient,
  input: {
    name: string;
    emoji: string;
    color: string;
    type: Group["type"];
    currency: string;
    placeholderNames: string[];
  },
): Promise<string> {
  const groupId = await rpc<string>(supabase, "create_group", {
    p_name: input.name,
    p_emoji: input.emoji,
    p_color: colorKeyFromHex(input.color),
    p_type: input.type,
    p_currency: input.currency,
    p_client_request_id: crypto.randomUUID(),
  });
  for (const name of input.placeholderNames) {
    await rpc<string>(supabase, "add_placeholder_member", {
      p_group_id: groupId,
      p_display_name: name,
    });
  }
  return groupId;
}

async function categoryIdByName(
  supabase: SupabaseClient,
  name: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("categories")
    .select("id")
    .eq("name", name)
    .maybeSingle();
  fail(error);
  return (data as { id: string } | null)?.id ?? null;
}

function splitsJson(expense: Pick<Expense, "splits">) {
  return expense.splits.map((s) => ({
    member_id: s.memberId,
    share_minor: s.shareMinor,
    weight: s.weight ?? null,
  }));
}

export async function cloudCreateExpense(
  supabase: SupabaseClient,
  expense: Omit<Expense, "id" | "createdAt">,
): Promise<string> {
  return rpc<string>(supabase, "create_expense", {
    p_group_id: expense.groupId,
    p_paid_by_member_id: expense.paidByMemberId,
    p_amount_minor: expense.amountMinor,
    p_original_amount_minor: expense.originalAmountMinor,
    p_original_currency: expense.originalCurrency,
    p_fx_rate: expense.fxRate,
    p_fx_rate_source: expense.fxRateSource,
    p_fx_rate_date: null,
    p_description: expense.description,
    p_category_id: await categoryIdByName(supabase, expense.category),
    p_expense_date: expense.date,
    p_note: expense.note ?? null,
    p_split_method: expense.splitMethod,
    p_splits: splitsJson(expense),
    p_client_request_id: crypto.randomUUID(),
  });
}

export async function cloudUpdateExpense(
  supabase: SupabaseClient,
  expense: Expense,
): Promise<void> {
  await rpc<number>(supabase, "update_expense", {
    p_expense_id: expense.id,
    p_expected_version: expense.version ?? 1,
    p_paid_by_member_id: expense.paidByMemberId,
    p_amount_minor: expense.amountMinor,
    p_original_amount_minor: expense.originalAmountMinor,
    p_original_currency: expense.originalCurrency,
    p_fx_rate: expense.fxRate,
    p_fx_rate_source: expense.fxRateSource,
    p_fx_rate_date: null,
    p_description: expense.description,
    p_category_id: await categoryIdByName(supabase, expense.category),
    p_expense_date: expense.date,
    p_note: expense.note ?? null,
    p_split_method: expense.splitMethod,
    p_splits: splitsJson(expense),
  });
}

export async function cloudRecordSettlement(
  supabase: SupabaseClient,
  settlement: Omit<Settlement, "id" | "createdAt">,
): Promise<string> {
  return rpc<string>(supabase, "record_settlement", {
    p_group_id: settlement.groupId,
    p_from_member_id: settlement.fromMemberId,
    p_to_member_id: settlement.toMemberId,
    p_amount_minor: settlement.amountMinor,
    p_original_amount_minor: settlement.originalAmountMinor,
    p_original_currency: settlement.originalCurrency,
    p_fx_rate: settlement.fxRate,
    p_fx_rate_source: "auto",
    p_fx_rate_date: null,
    p_settled_on: settlement.date,
    p_method: settlement.method,
    p_note: settlement.note ?? null,
    p_client_request_id: crypto.randomUUID(),
  });
}

export const cloudDeleteExpense = (s: SupabaseClient, id: string) =>
  rpc<void>(s, "delete_expense", { p_expense_id: id });
export const cloudRestoreExpense = (s: SupabaseClient, id: string) =>
  rpc<void>(s, "restore_expense", { p_expense_id: id });
export const cloudVoidSettlement = (
  s: SupabaseClient,
  id: string,
  reason?: string,
) => rpc<void>(s, "void_settlement", { p_settlement_id: id, p_reason: reason ?? null });
export const cloudConfirmSettlement = (s: SupabaseClient, id: string) =>
  rpc<void>(s, "confirm_settlement", { p_settlement_id: id });
export const cloudRejectSettlement = (
  s: SupabaseClient,
  id: string,
  reason?: string,
) => rpc<void>(s, "reject_settlement", { p_settlement_id: id, p_reason: reason ?? null });
export const cloudCreateSettleLink = (
  s: SupabaseClient,
  groupId: string,
  memberId: string,
  toMemberId?: string,
) =>
  rpc<string>(s, "create_settle_link", {
    p_group_id: groupId,
    p_member_id: memberId,
    p_to_member_id: toMemberId ?? null,
  });
export const cloudRevokeSettleLink = (s: SupabaseClient, linkId: string) =>
  rpc<void>(s, "revoke_settle_link", { p_link_id: linkId });
export interface ResplitResult {
  resplit_count: number;
  skipped_count: number;
}
export async function cloudResplitEqualExpenses(
  s: SupabaseClient,
  groupId: string,
  memberId: string,
  since: string | null,
): Promise<ResplitResult> {
  const rows = await rpc<ResplitResult[]>(s, "resplit_equal_expenses", {
    p_group_id: groupId,
    p_member_id: memberId,
    p_since: since,
  });
  return rows[0] ?? { resplit_count: 0, skipped_count: 0 };
}
export const cloudAddPlaceholder = (s: SupabaseClient, groupId: string, name: string) =>
  rpc<string>(s, "add_placeholder_member", { p_group_id: groupId, p_display_name: name });
export const cloudArchiveGroup = (s: SupabaseClient, groupId: string) =>
  rpc<void>(s, "archive_group", { p_group_id: groupId, p_archive: true });
export const cloudCreateInvitation = (s: SupabaseClient, groupId: string) =>
  rpc<string>(s, "create_invitation", { p_group_id: groupId });

export async function cloudUpdateGroup(
  supabase: SupabaseClient,
  groupId: string,
  patch: Partial<Group>,
): Promise<void> {
  await rpc<void>(supabase, "update_group", {
    p_group_id: groupId,
    p_name: patch.name ?? null,
    p_emoji: patch.emoji ?? null,
    p_color: patch.color ? colorKeyFromHex(patch.color) : null,
    p_currency: patch.currency ?? null,
  });
}

export async function cloudUpdateProfile(
  supabase: SupabaseClient,
  patch: Partial<TabsyState["profile"]>,
): Promise<void> {
  await rpc<void>(supabase, "update_profile", {
    p_display_name: patch.name ?? null,
    p_upi_id: patch.upiId ?? null,
    p_venmo_username: patch.venmoUsername ?? null,
    p_cash_app_tag: patch.cashAppTag ?? null,
    p_default_currency: patch.defaultCurrency ?? null,
    // flags merge server-side (p.flags || p_flags), so theme rides along.
    p_flags: patch.theme ? { theme: patch.theme } : null,
  });
}

// --- device-mode import ----------------------------------------------------

export interface DeviceImportResult {
  importedGroupIds: string[];
  expenses: number;
  settlements: number;
  /** Human-readable per-item failures; the group itself may still import. */
  failures: string[];
}

/**
 * Copy device-only groups into the signed-in account: create the group,
 * re-add everyone else as placeholders, then replay expenses and
 * settlements through the same RPCs the app uses (so server-side money
 * validation applies exactly as if they were typed in). Deleted expenses
 * and voided settlements are skipped — history that was undone on the
 * device stays undone. Caller tracks which device groups imported so a
 * retry never duplicates a group.
 */
export async function importDeviceGroups(
  supabase: SupabaseClient,
  user: User,
  device: TabsyState,
  groupIds: string[],
): Promise<DeviceImportResult> {
  const result: DeviceImportResult = {
    importedGroupIds: [],
    expenses: 0,
    settlements: 0,
    failures: [],
  };
  for (const group of device.groups.filter((g) => groupIds.includes(g.id))) {
    try {
      const cloudGroupId = await cloudCreateGroup(supabase, {
        name: group.name,
        emoji: group.emoji,
        color: group.color,
        type: group.type,
        currency: group.currency,
        placeholderNames: [],
      });
      // Map device member ids to cloud member ids.
      const memberMap = new Map<string, string>();
      const { data: mine, error: mineError } = await supabase
        .from("group_members")
        .select("id")
        .eq("group_id", cloudGroupId)
        .eq("user_id", user.id)
        .single();
      fail(mineError);
      const you = group.members.find((m) => m.isYou);
      if (you) memberMap.set(you.id, (mine as { id: string }).id);
      for (const member of group.members.filter((m) => !m.isYou)) {
        memberMap.set(member.id, await cloudAddPlaceholder(supabase, cloudGroupId, member.name));
      }
      const mapId = (id: string) => memberMap.get(id) ?? id;

      for (const expense of device.expenses.filter(
        (e) => e.groupId === group.id && !e.deletedAt,
      )) {
        try {
          await cloudCreateExpense(supabase, {
            ...expense,
            groupId: cloudGroupId,
            paidByMemberId: mapId(expense.paidByMemberId),
            createdByMemberId: mapId(expense.createdByMemberId),
            splits: expense.splits.map((s) => ({ ...s, memberId: mapId(s.memberId) })),
          });
          result.expenses += 1;
        } catch (e) {
          result.failures.push(
            `${group.name}: expense "${expense.description}" was not imported (${friendlyErrorMessage(e, "unknown error")}).`,
          );
        }
      }
      for (const settlement of device.settlements.filter(
        (s) => s.groupId === group.id && !s.voidedAt,
      )) {
        try {
          await cloudRecordSettlement(supabase, {
            ...settlement,
            groupId: cloudGroupId,
            fromMemberId: mapId(settlement.fromMemberId),
            toMemberId: mapId(settlement.toMemberId),
            recordedByMemberId: mapId(settlement.recordedByMemberId),
          });
          result.settlements += 1;
        } catch (e) {
          result.failures.push(
            `${group.name}: a settlement was not imported (${friendlyErrorMessage(e, "unknown error")}).`,
          );
        }
      }
      if (group.archivedAt) {
        await cloudArchiveGroup(supabase, cloudGroupId).catch(() => undefined);
      }
      result.importedGroupIds.push(group.id);
    } catch (e) {
      result.failures.push(
        `${group.name} was not imported (${friendlyErrorMessage(e, "unknown error")}). It stays on this device.`,
      );
    }
  }
  return result;
}

/**
 * Delete the signed-in account (migration 0004). The RPC anonymises
 * memberships to "Deleted user", deletes the profile and the auth user;
 * group ledgers stay intact for everyone else. Irreversible.
 */
export async function cloudDeleteAccount(supabase: SupabaseClient): Promise<void> {
  await rpc<void>(supabase, "delete_my_account", {});
}

// --- live FX rates -----------------------------------------------------------

/**
 * Live market rates from the `fx_rates` table (USD-based rows: quote,
 * rate = USD→quote, rate_date). Migration 0001 gives authenticated
 * users a SELECT policy on the table (anon has none), and the server
 * (0002) accepts an "auto" rate only within 2% of the cross rate
 * derived from these rows — so the client must send this rate, not a
 * hardcoded approximation, or foreign-currency expenses are rejected.
 *
 * Results are cached per quote currency for the session: rates refresh
 * at most daily server-side, and the expense sheet opens often. A
 * missing row is cached too (no row today won't appear mid-session);
 * a failed fetch is not cached, so the next attempt retries.
 */
const liveFxRateCache = new Map<string, Promise<string | null>>();

/** Drop the session FX cache. Exported for tests and sign-out. */
export function clearLiveFxRateCache(): void {
  liveFxRateCache.clear();
}

interface FxRateRow {
  quote: string;
  rate?: number | string | null;
  rate_text?: string | null;
  rate_date: string;
}

const FX_FETCH_TIMEOUT_MS = 6000;

async function fetchLatestUsdRate(
  supabase: SupabaseClient,
  quote: string,
): Promise<string | null> {
  if (quote === "USD") return "1";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FX_FETCH_TIMEOUT_MS);
  try {
    // Ask for rate::text so the numeric(30,14) value arrives as an
    // exact decimal string instead of a JSON float. If the cast is
    // ever rejected, retry with the plain column and normalise the
    // number (still far inside the server's 2% auto tolerance).
    const query = (columns: string) =>
      supabase
        .from("fx_rates")
        .select(columns)
        .eq("quote", quote)
        .order("rate_date", { ascending: false })
        .limit(1)
        .abortSignal(controller.signal)
        .maybeSingle();
    let { data, error } = await query("quote, rate_text:rate::text, rate_date");
    if (error && !controller.signal.aborted) {
      ({ data, error } = await query("quote, rate, rate_date"));
    }
    if (error) throw new Error(friendlyErrorMessage(error, "Could not load the live exchange rate."));
    const row = data as FxRateRow | null;
    if (!row) return null;
    return normalizeRateValue(row.rate_text ?? row.rate);
  } finally {
    clearTimeout(timer);
  }
}

function cachedUsdRate(
  supabase: SupabaseClient,
  quote: string,
): Promise<string | null> {
  let pending = liveFxRateCache.get(quote);
  if (!pending) {
    pending = fetchLatestUsdRate(supabase, quote).catch((error: unknown) => {
      // Transient failure (offline, timeout, RLS): don't cache it, so
      // reopening the sheet retries instead of pinning the fallback.
      liveFxRateCache.delete(quote);
      throw error;
    });
    liveFxRateCache.set(quote, pending);
  }
  return pending;
}

/**
 * Live cross rate `from` → `to` (1 unit of `from` = rate units of
 * `to`) from the latest stored USD-based rows, computed exactly via
 * fx-rates `usdCrossRate`. Resolves null when either currency has no
 * stored row or the fetch fails — the caller then falls back to the
 * indicative table labelled as a manual rate. Never throws.
 */
export async function cloudFetchLiveFxRate(
  supabase: SupabaseClient,
  from: string,
  to: string,
): Promise<string | null> {
  if (from === to) return "1";
  try {
    const [usdToFrom, usdToTo] = await Promise.all([
      cachedUsdRate(supabase, from),
      cachedUsdRate(supabase, to),
    ]);
    return usdCrossRate(from, to, { [from]: usdToFrom, [to]: usdToTo });
  } catch {
    return null;
  }
}
