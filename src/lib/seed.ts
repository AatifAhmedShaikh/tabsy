import type { Expense, Group, Settlement, TabsyState } from "./types";
import { splitEqual } from "./money/split";

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

function isoDaysAgo(n: number, hour = 20): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(hour, 14, 0, 0);
  return d.toISOString();
}

let seq = 0;
function id(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq.toString(36)}${Date.now().toString(36).slice(-4)}`;
}

function equalExpense(
  groupId: string,
  description: string,
  category: string,
  amountMinor: number,
  paidBy: string,
  participants: string[],
  days: number,
  extra?: Partial<Expense>,
): Expense {
  return {
    id: id("exp"),
    groupId,
    description,
    category,
    amountMinor,
    originalAmountMinor: amountMinor,
    originalCurrency: "INR",
    fxRate: "1",
    fxRateSource: "auto",
    paidByMemberId: paidBy,
    splits: splitEqual(amountMinor, participants).map((s) => ({
      memberId: s.memberId,
      shareMinor: s.shareMinor,
    })),
    splitMethod: "equal",
    date: daysAgo(days),
    createdByMemberId: paidBy,
    createdAt: isoDaysAgo(days),
    ...extra,
  };
}

export function seedState(): TabsyState {
  const flat: Group = {
    id: "flat-402",
    name: "Flat 402",
    emoji: "🏠",
    color: "#5FD3B0",
    type: "flat",
    currency: "INR",
    createdAt: isoDaysAgo(46, 11),
    members: [
      { id: "you", name: "You", isYou: true, upiId: "you@demo.invalid", joinedAt: isoDaysAgo(46, 11) },
      { id: "riya", name: "Riya", upiId: "riya@demo.invalid", joinedAt: isoDaysAgo(46, 12) },
      { id: "kabir", name: "Kabir", upiId: "kabir@demo.invalid", joinedAt: isoDaysAgo(45, 9) },
      { id: "meera", name: "Meera", upiId: "meera@demo.invalid", joinedAt: isoDaysAgo(45, 18) },
    ],
  };

  const goa: Group = {
    id: "goa-trip",
    name: "Goa Trip",
    emoji: "🏖️",
    color: "#FFB400",
    type: "trip",
    currency: "INR",
    createdAt: isoDaysAgo(12, 21),
    members: [
      { id: "you", name: "You", isYou: true, upiId: "you@demo.invalid", joinedAt: isoDaysAgo(12, 21) },
      { id: "aman", name: "Aman", upiId: "aman@demo.invalid", joinedAt: isoDaysAgo(12, 21) },
      { id: "riya", name: "Riya", upiId: "riya@demo.invalid", joinedAt: isoDaysAgo(12, 22) },
      { id: "kabir", name: "Kabir", upiId: "kabir@demo.invalid", joinedAt: isoDaysAgo(11, 10) },
      { id: "meera", name: "Meera", upiId: "meera@demo.invalid", joinedAt: isoDaysAgo(11, 13) },
      { id: "sana", name: "Sana", placeholder: true, joinedAt: isoDaysAgo(11, 13) },
    ],
  };

  const dubai: Group = {
    id: "dubai-weekend",
    name: "Dubai weekend",
    emoji: "🌆",
    color: "#B79CFF",
    type: "trip",
    currency: "INR",
    createdAt: isoDaysAgo(20, 16),
    lastCurrencyUsed: "AED",
    members: [
      { id: "you", name: "You", isYou: true, upiId: "you@demo.invalid", joinedAt: isoDaysAgo(20, 16) },
      { id: "zoya", name: "Zoya", upiId: "zoya@demo.invalid", joinedAt: isoDaysAgo(20, 17) },
      { id: "farhan", name: "Farhan", placeholder: true, joinedAt: isoDaysAgo(20, 17) },
    ],
  };

  const flatAll = ["you", "riya", "kabir", "meera"];
  const goaAll = ["you", "aman", "riya", "kabir", "meera", "sana"];
  const dubaiAll = ["you", "zoya", "farhan"];

  const expenses: Expense[] = [
    equalExpense(flat.id, "November rent", "Rent", 3200000, "you", flatAll, 9),
    equalExpense(flat.id, "Groceries from BigBasket", "Groceries", 184000, "riya", flatAll, 2),
    equalExpense(flat.id, "Wi-Fi recharge", "Utilities", 99900, "kabir", flatAll, 4),
    equalExpense(flat.id, "Electricity bill", "Utilities", 126000, "meera", flatAll, 6),
    equalExpense(flat.id, "Chai and snacks", "Food", 34000, "you", flatAll, 0),
    equalExpense(flat.id, "Blinkit — milk, eggs, bread", "Groceries", 61200, "meera", flatAll, 1),
    equalExpense(flat.id, "Water cans x4", "Utilities", 24000, "you", flatAll, 3),
    equalExpense(flat.id, "Cook's salary", "Other", 600000, "riya", flatAll, 8),

    equalExpense(goa.id, "Villa in Assagao, 2 nights", "Stay", 1850000, "aman", goaAll, 5),
    equalExpense(goa.id, "Dinner at the beach shack", "Food", 240000, "riya", goaAll, 4),
    equalExpense(goa.id, "Scooter rental, 2 days", "Travel", 180000, "you", goaAll, 4),
    equalExpense(goa.id, "Cab from the airport", "Travel", 62000, "kabir", goaAll, 5),
    equalExpense(goa.id, "Breakfast at Artjuna", "Food", 147000, "meera", goaAll, 3),
    equalExpense(goa.id, "Scooty petrol", "Travel", 90000, "kabir", goaAll, 3),
    equalExpense(goa.id, "Dinner at Thalassa", "Food", 365000, "aman", goaAll, 2),
    equalExpense(goa.id, "Feni and mixers", "Food", 118000, "you", goaAll, 2),

    // AED 200 dinner converted at 22.65 → ₹4,530
    {
      ...equalExpense(dubai.id, "Dinner in JLT", "Food", 453000, "zoya", dubaiAll, 7),
      originalAmountMinor: 20000,
      originalCurrency: "AED",
      fxRate: "22.65",
      fxRateSource: "manual",
    },
    {
      ...equalExpense(dubai.id, "Metro cards", "Travel", 113250, "you", dubaiAll, 7),
      originalAmountMinor: 5000,
      originalCurrency: "AED",
      fxRate: "22.65",
      fxRateSource: "group_locked",
    },
  ];

  const settlements: Settlement[] = [
    {
      id: id("set"),
      groupId: flat.id,
      fromMemberId: "kabir",
      toMemberId: "you",
      amountMinor: 800000,
      originalAmountMinor: 800000,
      originalCurrency: "INR",
      fxRate: "1",
      method: "upi",
      note: "Rent share",
      date: daysAgo(8),
      recordedByMemberId: "kabir",
      createdAt: isoDaysAgo(8, 12),
    },
    {
      id: id("set"),
      groupId: goa.id,
      fromMemberId: "you",
      toMemberId: "aman",
      amountMinor: 150000,
      originalAmountMinor: 150000,
      originalCurrency: "INR",
      fxRate: "1",
      method: "upi",
      date: daysAgo(2),
      recordedByMemberId: "you",
      createdAt: isoDaysAgo(2, 15),
    },
    {
      // Pending: Meera says she paid you; it does not count in balances
      // until you confirm it in the Balances tab.
      id: id("set"),
      groupId: flat.id,
      fromMemberId: "meera",
      toMemberId: "you",
      amountMinor: 61200,
      originalAmountMinor: 61200,
      originalCurrency: "INR",
      fxRate: "1",
      method: "upi",
      note: "Blinkit share",
      status: "pending",
      date: daysAgo(0),
      recordedByMemberId: "meera",
      createdAt: isoDaysAgo(0, 9),
    },
  ];

  return {
    profile: { name: "You", username: null, upiId: "you@demo.invalid", venmoUsername: "", cashAppTag: "", defaultCurrency: "INR", theme: "system" },
    groups: [flat, goa, dubai],
    expenses,
    settlements,
    activity: [
      { id: id("act"), groupId: flat.id, kind: "expense", text: "You added Chai and snacks", detail: "₹340, split equally among 4", createdAt: isoDaysAgo(0, 17) },
      { id: id("act"), groupId: flat.id, kind: "expense", text: "Meera added Blinkit — milk, eggs, bread", detail: "₹612, split equally among 4", createdAt: isoDaysAgo(1, 8) },
      { id: id("act"), groupId: goa.id, kind: "expense", text: "Aman added Dinner at Thalassa", detail: "₹3,650, split equally among 6", createdAt: isoDaysAgo(2, 21) },
      { id: id("act"), groupId: goa.id, kind: "expense", text: "You added Feni and mixers", detail: "₹1,180, split equally among 6", createdAt: isoDaysAgo(2, 18) },
      { id: id("act"), groupId: goa.id, kind: "expense", text: "Kabir added Scooty petrol", detail: "₹900, split equally among 6", createdAt: isoDaysAgo(3, 16) },
      { id: id("act"), groupId: flat.id, kind: "expense", text: "Riya added Groceries from BigBasket", detail: "₹1,840, split equally among 4", createdAt: isoDaysAgo(2, 19) },
      { id: id("act"), groupId: goa.id, kind: "settlement", text: "You paid Aman ₹1,500", detail: "UPI", createdAt: isoDaysAgo(2, 15) },
      { id: id("act"), groupId: goa.id, kind: "expense", text: "Meera added Breakfast at Artjuna", detail: "₹1,470, split equally among 6", createdAt: isoDaysAgo(3, 11) },
      { id: id("act"), groupId: goa.id, kind: "expense", text: "Riya added Dinner at the beach shack", detail: "₹2,400, split equally among 6", createdAt: isoDaysAgo(4, 22) },
      { id: id("act"), groupId: goa.id, kind: "expense", text: "You added Scooter rental, 2 days", detail: "₹1,800, split equally among 6", createdAt: isoDaysAgo(4, 10) },
      { id: id("act"), groupId: flat.id, kind: "expense", text: "Kabir added Wi-Fi recharge", detail: "₹999, split equally among 4", createdAt: isoDaysAgo(4, 9) },
      { id: id("act"), groupId: goa.id, kind: "expense", text: "Aman added Villa in Assagao, 2 nights", detail: "₹18,500, split equally among 6", createdAt: isoDaysAgo(5, 14) },
      { id: id("act"), groupId: goa.id, kind: "member", text: "Sana was added by name", detail: "Not on Tabsy yet", createdAt: isoDaysAgo(5, 13) },
      { id: id("act"), groupId: flat.id, kind: "expense", text: "Meera added Electricity bill", detail: "₹1,260, split equally among 4", createdAt: isoDaysAgo(6, 20) },
      { id: id("act"), groupId: dubai.id, kind: "expense", text: "Zoya added Dinner in JLT", detail: "AED 200 at 22.65, split equally among 3", createdAt: isoDaysAgo(7, 22) },
      { id: id("act"), groupId: flat.id, kind: "settlement", text: "Kabir paid you ₹8,000", detail: "UPI · rent share", createdAt: isoDaysAgo(8, 12) },
      { id: id("act"), groupId: flat.id, kind: "expense", text: "You added November rent", detail: "₹32,000, split equally among 4", createdAt: isoDaysAgo(9, 10) },
    ],
    lastGroupId: flat.id,
  };
}
