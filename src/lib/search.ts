import { tryGetCurrency } from "./money/currencies";
import type { Expense, Group } from "./types";

/**
 * Global expense search across all of the user's groups.
 *
 * The query is split into whitespace tokens and every token must match
 * somewhere (AND semantics): "priya dinner" finds dinners Priya took
 * part in, not every dinner plus every Priya expense. A token can match
 * the description, note, category, group name, payer name, any
 * participant's name, or the amount.
 *
 * Matching is case-insensitive and accent-insensitive ("cafe" finds
 * "Café"). Amount tokens match exactly, never by prefix, so "45" does
 * not flood results with every ₹450-ish bill: a numeric token matches
 * when it equals the major-unit amount ("450", "450.50", "₹450",
 * "1,200") or the minor-unit integer ("45050" for ₹450.50). Both the
 * group-currency amount and the original entered amount/currency are
 * checked, so an expense entered as $10 in an INR group is findable by
 * "10" as well as by its converted rupee figure. Decimal parsing is
 * exact string/BigInt arithmetic; no float ever touches the amount.
 *
 * Scoring is per token, best field wins, summed over tokens:
 *
 *   description prefix 100 > description word-prefix 80
 *   > description contains 60 > payer 42 > participant 40
 *   > group name 30 > note 25 > category 20 > amount 10
 *
 * Results sort by score descending, then expense date descending, then
 * createdAt descending, then id, so ordering is fully deterministic.
 * Deleted expenses and expenses whose group is not in `groups` are
 * excluded. An empty (or whitespace-only) query returns no hits: this
 * is a search box, not a feed.
 */

export interface SearchHit {
  expense: Expense;
  group: Group;
  payerName: string;
  score: number;
}

const SCORE = {
  descriptionPrefix: 100,
  descriptionWordPrefix: 80,
  descriptionContains: 60,
  payer: 42,
  participant: 40,
  group: 30,
  note: 25,
  category: 20,
  amount: 10,
} as const;

const DEFAULT_LIMIT = 50;

/** Lowercase and strip accents for comparison ("Café" -> "cafe"). */
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Parse a numeric token into minor units for a currency exponent, or
 * null when the token is not a plain non-negative decimal. Accepts an
 * optional leading currency symbol and grouping commas ("₹1,200.50").
 * More fraction digits than the exponent allows cannot equal a stored
 * amount, so it does not match (rather than rounding into a match).
 */
function tokenToMinor(token: string, exponent: number): bigint | null {
  const cleaned = token.replace(/^[₹$€£¥]/, "").replace(/,/g, "");
  const match = /^(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) return null;
  const fraction = match[2] ?? "";
  if (fraction.length > exponent) return null;
  return (
    BigInt(match[1] as string) * 10n ** BigInt(exponent) +
    BigInt(fraction.padEnd(exponent, "0") || "0")
  );
}

/** True when a numeric token equals this amount in major or minor units. */
function amountMatches(token: string, amountMinor: number, currency: string): boolean {
  const meta = tryGetCurrency(currency);
  if (!meta) return false;
  const asMajor = tokenToMinor(token, meta.exponent);
  if (asMajor !== null && asMajor === BigInt(amountMinor)) return true;
  // Minor-unit form: a bare integer equal to the stored minor count.
  // (For exponent-0 currencies this is the same check as above.)
  if (/^\d+$/.test(token) && BigInt(token) === BigInt(amountMinor)) return true;
  return false;
}

interface PreparedExpense {
  expense: Expense;
  group: Group;
  payerName: string;
  description: string;
  descriptionWords: string[];
  note: string;
  category: string;
  groupName: string;
  payerFolded: string;
  participantFolded: string[];
}

/** Best field score for one token, or 0 when the token matches nothing. */
function tokenScore(prepared: PreparedExpense, token: string): number {
  const { expense, group } = prepared;
  if (prepared.description.startsWith(token)) return SCORE.descriptionPrefix;
  if (prepared.descriptionWords.some((word) => word.startsWith(token))) {
    return SCORE.descriptionWordPrefix;
  }
  if (prepared.description.includes(token)) return SCORE.descriptionContains;
  if (prepared.payerFolded.includes(token)) return SCORE.payer;
  if (prepared.participantFolded.some((name) => name.includes(token))) {
    return SCORE.participant;
  }
  if (prepared.groupName.includes(token)) return SCORE.group;
  if (prepared.note.includes(token)) return SCORE.note;
  if (prepared.category.includes(token)) return SCORE.category;
  if (
    amountMatches(token, expense.amountMinor, group.currency) ||
    amountMatches(token, expense.originalAmountMinor, expense.originalCurrency)
  ) {
    return SCORE.amount;
  }
  return 0;
}

export function searchExpenses(
  groups: Group[],
  expenses: Expense[],
  query: string,
  limit: number = DEFAULT_LIMIT,
): SearchHit[] {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || limit <= 0) return [];

  const groupById = new Map(groups.map((group) => [group.id, group]));
  const hits: SearchHit[] = [];

  for (const expense of expenses) {
    if (expense.deletedAt) continue;
    const group = groupById.get(expense.groupId);
    if (!group) continue;

    const nameById = new Map(group.members.map((member) => [member.id, member.name]));
    const payerName = nameById.get(expense.paidByMemberId) ?? "Unknown";
    const description = fold(expense.description.trim());
    const prepared: PreparedExpense = {
      expense,
      group,
      payerName,
      description,
      descriptionWords: description.split(/[^a-z0-9]+/).filter(Boolean),
      note: fold(expense.note ?? ""),
      category: fold(expense.category),
      groupName: fold(group.name),
      payerFolded: fold(payerName),
      participantFolded: expense.splits
        .map((split) => nameById.get(split.memberId))
        .filter((name): name is string => name !== undefined)
        .map(fold),
    };

    let score = 0;
    let matchedAll = true;
    for (const token of tokens) {
      const best = tokenScore(prepared, token);
      if (best === 0) {
        matchedAll = false;
        break;
      }
      score += best;
    }
    if (matchedAll) hits.push({ expense, group, payerName, score });
  }

  hits.sort(
    (a, b) =>
      b.score - a.score ||
      b.expense.date.localeCompare(a.expense.date) ||
      b.expense.createdAt.localeCompare(a.expense.createdAt) ||
      a.expense.id.localeCompare(b.expense.id),
  );

  return hits.slice(0, limit);
}
