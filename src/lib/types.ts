export type GroupType = "trip" | "flat" | "dinner" | "other";
export type SplitMethod = "equal" | "exact" | "percentage" | "shares";
export type SettlementMethod = "upi" | "venmo" | "cashapp" | "cash" | "bank" | "other";

/**
 * pending = payer claimed they paid, receiver has not confirmed yet
 * (excluded from balances). confirmed = counts. voided = undone or
 * rejected, never counts. Absent = confirmed (demo/legacy data).
 */
export type SettlementStatus = "pending" | "confirmed" | "voided";

/** Membership lifecycle from group_members.status. Absent = active (demo/device data). */
export type MemberStatus = "active" | "left" | "removed";

export interface Member {
  id: string;
  name: string;
  /**
   * Cloud membership status. Removed/left members stay in the group for
   * balance and history purposes, but must never be offered as
   * participants in new expenses or other member pickers.
   */
  status?: MemberStatus;
  /** true when this member is the signed-in user */
  isYou?: boolean;
  /** true when added by name, without an account yet */
  placeholder?: boolean;
  upiId?: string;
  /** Venmo username without @ (US/USD settle links). */
  venmoUsername?: string;
  /** Cash App cashtag without $ (US/USD settle links). */
  cashAppTag?: string;
  joinedAt: string;
}

/** Only active members can take part in anything new. */
export function isActiveMember(member: Pick<Member, "status">): boolean {
  return member.status === undefined || member.status === "active";
}

export interface ExpenseSplit {
  memberId: string;
  shareMinor: number;
  weight?: number | null;
}

export interface Expense {
  id: string;
  groupId: string;
  description: string;
  category: string;
  /** amount in the group's currency, minor units */
  amountMinor: number;
  originalAmountMinor: number;
  originalCurrency: string;
  fxRate: string;
  fxRateSource: "auto" | "manual" | "group_locked";
  paidByMemberId: string;
  splits: ExpenseSplit[];
  splitMethod: SplitMethod;
  date: string; // yyyy-mm-dd
  note?: string;
  createdByMemberId: string;
  deletedAt?: string | null;
  createdAt: string;
  /** optimistic-concurrency version from the cloud row; absent in demo mode */
  version?: number;
}

export interface Settlement {
  id: string;
  groupId: string;
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
  originalAmountMinor: number;
  originalCurrency: string;
  fxRate: string;
  method: SettlementMethod;
  note?: string;
  date: string;
  status?: SettlementStatus;
  /** "settle_link" when claimed via a no-account settle link. */
  source?: "app" | "settle_link";
  voidedAt?: string | null;
  voidReason?: string;
  recordedByMemberId: string;
  createdAt: string;
}

export interface ActivityItem {
  id: string;
  groupId: string;
  text: string;
  detail?: string;
  createdAt: string;
  kind: "expense" | "settlement" | "member" | "group" | "invite";
}

export interface Group {
  id: string;
  name: string;
  emoji: string;
  color: string;
  type: GroupType;
  currency: string;
  members: Member[];
  archivedAt?: string | null;
  createdAt: string;
  lastCurrencyUsed?: string;
  lockedRates?: Record<string, string>;
}

export interface Profile {
  name: string;
  /** Login handle (@username); null for pre-username accounts and demo. */
  username?: string | null;
  upiId: string;
  /** Venmo username without @; "" when not set. */
  venmoUsername: string;
  /** Cash App cashtag without $; "" when not set. */
  cashAppTag: string;
  defaultCurrency: string;
  theme: "system" | "light" | "dark";
}

export interface TabsyState {
  profile: Profile;
  groups: Group[];
  expenses: Expense[];
  settlements: Settlement[];
  activity: ActivityItem[];
  lastGroupId: string | null;
}

export const GROUP_COLORS = [
  { name: "Mango", value: "#FFB400" },
  { name: "Chilli", value: "#FF6B57" },
  { name: "Guava", value: "#FF7A9E" },
  { name: "Tangerine", value: "#FF8A3D" },
  { name: "Nimbu", value: "#C6E34B" },
  { name: "Mint", value: "#5FD3B0" },
  { name: "Sky", value: "#6EC3FF" },
  { name: "Phalsa", value: "#B79CFF" },
] as const;

export const CATEGORIES = [
  { name: "Food", emoji: "🍽️" },
  { name: "Travel", emoji: "🧳" },
  { name: "Stay", emoji: "🏨" },
  { name: "Groceries", emoji: "🛒" },
  { name: "Rent", emoji: "🏠" },
  { name: "Utilities", emoji: "💡" },
  { name: "Fun", emoji: "🎟️" },
  { name: "Other", emoji: "🧾" },
] as const;

export const TAGLINE = "Split the spend. Keep the friendship.";

export function categoryEmoji(name: string): string {
  return CATEGORIES.find((c) => c.name === name)?.emoji ?? "🧾";
}

export function suggestCategory(description: string): string | null {
  const d = description.toLowerCase();
  if (/(rent|deposit|maintenance)/.test(d)) return "Rent";
  if (/(wifi|wi-fi|electric|water bill|gas|broadband|recharge)/.test(d)) return "Utilities";
  if (/(grocer|bigbasket|blinkit|zepto|milk|vegetable|kirana)/.test(d)) return "Groceries";
  if (/(cab|uber|ola|auto|flight|train|petrol|fuel|scooter|bus|metro)/.test(d)) return "Travel";
  if (/(hotel|villa|airbnb|stay|hostel|room)/.test(d)) return "Stay";
  if (/(movie|ticket|concert|game|bowling|party)/.test(d)) return "Fun";
  if (/(dinner|lunch|breakfast|chai|coffee|pizza|biryani|food|restaurant|cafe|snack|beer|drinks)/.test(d)) return "Food";
  return null;
}
