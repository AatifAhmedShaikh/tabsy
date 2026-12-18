"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  Home,
  Activity,
  Plus,
  CircleUserRound,
  Download,
  Moon,
  Sun,
  MonitorSmartphone,
  Trash2,
  RotateCcw,
  LogOut,
  CloudUpload,
  Users,
  Search,
} from "lucide-react";
import {
  Logo,
  AvatarStack,
  BalanceWords,
  PrimaryButton,
  Sheet,
  inputClass,
  Chip,
  ReceiptIllustration,
} from "@/components/primitives";
import { TabsyProvider, useTabsy } from "@/lib/store";
import { isActiveMember, type Group } from "@/lib/types";
import { friendlyErrorMessage } from "@/lib/cloud";
import { formatMoney } from "@/lib/money/format";
import { getCurrency } from "@/lib/money/currencies";
import { validateVpa } from "@/lib/upi";
import { validateCashAppTag, validateVenmoUsername } from "@/lib/payments";
import { GroupView } from "./group-view";
import { CreateGroupSheet, InviteSheet } from "./create-group";
import { AddExpenseSheet } from "./add-expense";
import { AppLoadError, AppSkeleton } from "./app-skeleton";
import { PeopleView } from "./people";
import { ExpenseSearchSheet } from "./expense-search";
import { aggregatePeople, settleNudges } from "@/lib/people";
import { ThemeToggle } from "@/components/theme-toggle";
import { CurrencyPicker } from "@/components/currency-picker";
import {
  haptic,
  hapticsEnabled,
  setHapticsEnabled,
  subscribeHaptics,
} from "@/lib/haptics";

type View = "home" | "activity" | "people" | "you";

function csvCell(value: string): string {
  // Formula-injection guard: spreadsheets also execute cells starting
  // with tab/CR/space before a trigger character, and | / % lead-ins.
  const stripped = value.replace(/^[\t\r\n ]+/, "");
  const safe = /^[=+\-@|%]/.test(stripped) ? `'${stripped}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

function minorToMajor(minor: number, currency: string): string {
  const exponent = getCurrency(currency)?.exponent ?? 2;
  return (minor / 10 ** exponent).toFixed(exponent);
}

function Shell() {
  const store = useTabsy();
  const router = useRouter();
  const params = useSearchParams();
  const [view, setView] = useState<View>("home");
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(
    () => params.get("group"),
  );
  const [createOpen, setCreateOpen] = useState(() => params.get("new") === "1");
  const [inviteGroup, setInviteGroup] = useState<Group | null>(null);
  const [quickAddOpen, setQuickAddOpen] = useState(() => params.get("add") === "1");
  const [quickAddGroup, setQuickAddGroup] = useState<Group | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [retryingLoad, setRetryingLoad] = useState(false);
  const [mountedAt] = useState(() => Date.now());
  const hapticsOn = useSyncExternalStore(
    subscribeHaptics,
    hapticsEnabled,
    () => true,
  );

  const { state } = store;

  const mustSignIn =
    store.cloudConfigured && store.authChecked && !store.authError && store.mode === "demo";
  useEffect(() => {
    if (!mustSignIn) return;
    const query = params.toString();
    const next = query ? `/app?${query}` : "/app";
    const expired = store.sessionExpired ? "&session=expired" : "";
    router.replace(`/login?next=${encodeURIComponent(next)}${expired}`);
  }, [mustSignIn, params, router, store.sessionExpired]);
  const selectedGroup = state.groups.find((g) => g.id === selectedGroupId) ?? null;
  const lastGroup =
    state.groups.find((g) => g.id === state.lastGroupId) ?? state.groups[0] ?? null;
  // Quick-add target: archived groups are read-only, so fall through to
  // the most recent active group (or none -> create-group flow).
  const quickAddTarget =
    [selectedGroup, quickAddGroup, lastGroup, ...state.groups].find(
      (g): g is Group => Boolean(g && !g.archivedAt),
    ) ?? null;


  const totalsByCurrency = useMemo(() => {
    const totals = new Map<string, { owed: number; owe: number }>();
    for (const group of state.groups) {
      if (group.archivedAt) continue;
      const you = group.members.find((m) => m.isYou);
      if (!you) continue;
      const net = store.balancesFor(group).get(you.id) ?? 0;
      const entry = totals.get(group.currency) ?? { owed: 0, owe: 0 };
      if (net > 0) entry.owed += net;
      if (net < 0) entry.owe += -net;
      totals.set(group.currency, entry);
    }
    return [...totals.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.groups, state.expenses, state.settlements]);

  // Archived groups are deliberately EXCLUDED from Home/People totals
  // (they are read-only), so their balances are tracked separately and
  // called out wherever those totals appear — never silently dropped.
  const archivedTotalsByCurrency = useMemo(() => {
    const totals = new Map<string, { owed: number; owe: number }>();
    for (const group of state.groups) {
      if (!group.archivedAt) continue;
      const you = group.members.find((m) => m.isYou);
      if (!you) continue;
      const net = store.balancesFor(group).get(you.id) ?? 0;
      if (net === 0) continue;
      const entry = totals.get(group.currency) ?? { owed: 0, owe: 0 };
      if (net > 0) entry.owed += net;
      if (net < 0) entry.owe += -net;
      totals.set(group.currency, entry);
    }
    return [...totals.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.groups, state.expenses, state.settlements]);

  const archivedNote =
    archivedTotalsByCurrency.length > 0 ? (
      <div className="mt-4 rounded-[16px] border border-dashed border-line px-4 py-3.5 text-sm leading-relaxed text-muted">
        Archived groups aren&rsquo;t counted in these totals. In archived
        groups you are still{" "}
        {archivedTotalsByCurrency
          .map(
            ([currency, t]) =>
              `${t.owed > 0 ? `owed ${formatMoney(t.owed, currency)}` : ""}${t.owed > 0 && t.owe > 0 ? " and " : ""}${t.owe > 0 ? `owing ${formatMoney(t.owe, currency)}` : ""}`,
          )
          .join("; ")}
        . Open an archived group to unarchive it and settle up.
      </div>
    ) : null;

  const sortedGroups = useMemo(() => {
    const lastActivity = (group: Group) =>
      store.activityFor(group.id)[0]?.createdAt ?? group.createdAt;
    return [...state.groups].sort((a, b) => {
      if (Boolean(a.archivedAt) !== Boolean(b.archivedAt)) return a.archivedAt ? 1 : -1;
      return lastActivity(b).localeCompare(lastActivity(a));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.groups, state.activity]);

  const settleNudge = useMemo(() => {
    const people = aggregatePeople(state.groups, state.expenses, state.settlements, store.balancesFor);
    return settleNudges(people)[0] ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.groups, state.expenses, state.settlements]);

  function openGroup(group: Group) {
    setSelectedGroupId(group.id);
    store.setLastGroup(group.id);
    setView("home");
    window.history.replaceState(null, "", `/app?group=${group.id}`);
  }

  function closeGroup() {
    setSelectedGroupId(null);
    window.history.replaceState(null, "", "/app");
  }

  function exportCsv(group: Group) {
    const rows: string[][] = [
      ["Type", "Date", "Description", "Category", "Paid by", "Amount", "Currency", "Original amount", "Original currency", "Rate", "Split"],
    ];
    for (const e of store.expensesFor(group.id)) {
      rows.push([
        "Expense",
        e.date,
        e.description,
        e.category,
        group.members.find((m) => m.id === e.paidByMemberId)?.name ?? "",
        minorToMajor(e.amountMinor, group.currency),
        group.currency,
        minorToMajor(e.originalAmountMinor, e.originalCurrency),
        e.originalCurrency,
        e.fxRate,
        e.splits
          .map((s) => `${group.members.find((m) => m.id === s.memberId)?.name ?? s.memberId}: ${minorToMajor(s.shareMinor, group.currency)}`)
          .join("; "),
      ]);
    }
    for (const s of store.settlementsFor(group.id)) {
      rows.push([
        s.voidedAt ? "Settlement (voided)" : s.status === "pending" ? "Settlement (pending confirmation)" : "Settlement",
        s.date,
        s.note ?? "",
        s.method,
        group.members.find((m) => m.id === s.fromMemberId)?.name ?? "",
        minorToMajor(s.amountMinor, group.currency),
        group.currency,
        minorToMajor(s.originalAmountMinor, s.originalCurrency),
        s.originalCurrency,
        s.fxRate,
        `to ${group.members.find((m) => m.id === s.toMemberId)?.name ?? ""}`,
      ]);
    }
    const csv = rows.map((r) => r.map(csvCell).join(",")).join("\n");
    // UTF-8 BOM so Excel reads ₹ and names correctly instead of mojibake.
    const url = URL.createObjectURL(
      new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `tabsy-${group.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${group.name}`);
  }

  const homeContent = (
    <div className="mx-auto w-full max-w-[760px] px-5 pb-28 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-7 lg:pt-10">
      <div className="flex items-center justify-between lg:hidden">
        <Logo size={28} />
        <div className="flex items-center gap-2">
          <button
            onClick={() => setSearchOpen(true)}
            aria-label="Search expenses"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-surface"
          >
            <Search size={19} strokeWidth={1.75} />
          </button>
          <ThemeToggle onChange={(choice) => store.updateProfile({ theme: choice })} />
          <button
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-11 items-center gap-1.5 rounded-full bg-mango px-4 font-semibold text-navy transition hover:brightness-[1.04] active:translate-y-px"
          >
            <Plus size={18} strokeWidth={2.25} /> New group
          </button>
        </div>
      </div>

      <h1 className="mt-6 font-display text-[28px] font-extrabold tracking-tight lg:mt-0">
        {state.profile.name ? `Hey ${state.profile.name.split(" ")[0]}` : "Your groups"}
      </h1>

      {store.mode === "cloud" && store.pendingDeviceGroupCount > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-3 card rounded-[16px] px-4 py-4">
          <CloudUpload size={20} strokeWidth={1.75} className="shrink-0" />
          <p className="min-w-[220px] flex-1 text-sm leading-relaxed">
            <span className="font-semibold">
              {store.pendingDeviceGroupCount}{" "}
              {store.pendingDeviceGroupCount === 1 ? "group" : "groups"} on
              this device
            </span>{" "}
            <span className="text-muted">
              from before you signed in. Import to sync and invite friends,
              or leave them on this device only.
            </span>
          </p>
          <button
            onClick={async () => {
              try {
                const { groups, failures } = await store.importDevice();
                if (groups > 0)
                  toast.success(`Imported ${groups} ${groups === 1 ? "group" : "groups"}`, {
                    description: "They are in your account now. The device copies stay untouched.",
                  });
                for (const failure of failures) { haptic("error"); toast.error("Import incomplete", { description: failure }); }
              } catch (e) {
                haptic("error");
                console.error("[tabsy] device import failed:", e);
                toast.error("Import failed", {
                  description: friendlyErrorMessage(e, "Your device groups are untouched. Try again."),
                });
              }
            }}
            className="inline-flex h-11 items-center rounded-full bg-mango px-5 font-semibold text-navy"
          >
            Import to my account
          </button>
        </div>
      )}


      <div className="mt-5 space-y-4">
        {totalsByCurrency.map(([currency, totals]) => (
          <div key={currency} className="grid grid-cols-2 gap-6">
            <div>
              <p className="text-sm font-medium text-muted">You&rsquo;re owed{totalsByCurrency.length > 1 ? ` (${currency})` : ""}</p>
              <p className="amount mt-0.5 font-extrabold leading-none text-owed" style={{ fontSize: "clamp(24px, 7.5vw, 36px)" }}>
                {formatMoney(totals.owed, currency)}
              </p>
            </div>
            <div>
              <p className="text-sm font-medium text-muted">You owe{totalsByCurrency.length > 1 ? ` (${currency})` : ""}</p>
              <p className="amount mt-0.5 font-extrabold leading-none text-owe" style={{ fontSize: "clamp(24px, 7.5vw, 36px)" }}>
                {formatMoney(totals.owe, currency)}
              </p>
            </div>
          </div>
        ))}
        {totalsByCurrency.length > 1 && (
          <p className="text-[13px] text-muted">
            Shown per currency, never added together. Different groups mean different people.
          </p>
        )}
      </div>

      {archivedNote}

      {settleNudge && (
        <button
          type="button"
          onClick={() => { haptic("tap"); setSelectedGroupId(null); setView("people"); }}
          className="mt-6 flex w-full flex-wrap items-center gap-3 card rounded-[16px] px-4 py-4 text-left"
        >
          <Users size={20} strokeWidth={1.75} className="shrink-0" />
          <span className="min-w-[220px] flex-1 text-sm leading-relaxed">
            <span className="font-semibold">
              {settleNudge.person.name} owes you{" "}
              {formatMoney(settleNudge.amountMinor, settleNudge.currency)}
            </span>{" "}
            <span className="text-muted">
              {settleNudge.groupCount > 1
                ? `across ${settleNudge.groupCount} groups. `
                : ""}
              One tap to remind them on WhatsApp.
            </span>
          </span>
          <span className="inline-flex h-11 items-center rounded-full bg-mango px-5 font-semibold text-navy">
            Remind
          </span>
        </button>
      )}

      <div className="mt-9 flex items-center justify-between">
        <h2 className="font-display text-xl font-bold">Groups</h2>
        <span className="hidden items-center gap-2 lg:inline-flex">
          <button
            onClick={() => setSearchOpen(true)}
            className="inline-flex h-11 items-center gap-1.5 rounded-full border-[1.5px] border-ink px-4 font-semibold"
          >
            <Search size={17} strokeWidth={1.75} /> Search
          </button>
          <button
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-11 items-center gap-1.5 rounded-full bg-mango px-4 font-semibold text-navy"
          >
            <Plus size={18} strokeWidth={2.25} /> New group
          </button>
        </span>
      </div>

      {sortedGroups.length === 0 ? (
        <div className="mt-4 space-y-3">
          <div className="card rounded-[20px] px-5 py-6">
            <ReceiptIllustration size={52} />
            <p className="mt-3 font-display text-[20px] font-bold">Your groups will live here</p>
            <p className="mt-1.5 max-w-[52ch] leading-relaxed text-muted">
              One group per flat, trip or dinner crew. Each group shows who
              is in it and exactly what you owe or are owed — no spreadsheet,
              no scrolling the chat to find who paid for the cab.
            </p>
            <div className="mt-4">
              <PrimaryButton onClick={() => setCreateOpen(true)}>Start your first group</PrimaryButton>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-[20px] border border-dashed border-line px-5 py-5">
              <p className="font-semibold">Balances appear here</p>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Once expenses exist, the top of this page totals what you are
                owed and what you owe, per currency.
              </p>
            </div>
            <div className="rounded-[20px] border border-dashed border-line px-5 py-5">
              <p className="font-semibold">Friends join by link</p>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Add people by name now and record expenses straight away;
                share the invite link on WhatsApp when they are ready to join.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {sortedGroups.map((group) => {
            const you = group.members.find((m) => m.isYou);
            const net = you ? (store.balancesFor(group).get(you.id) ?? 0) : 0;
            const latest = store.activityFor(group.id)[0];
            const isNew =
              latest && mountedAt - new Date(latest.createdAt).getTime() < 36 * 3600 * 1000;
            return (
              <li key={group.id}>
                <button
                  onClick={() => openGroup(group)}
                  className="flex w-full items-center gap-3.5 py-4 text-left"
                >
                  <span
                    className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-[16px] text-[24px]"
                    style={{ background: group.color }}
                    aria-hidden="true"
                  >
                    {group.emoji}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-semibold">{group.name}</span>
                      {group.archivedAt && (
                        <span className="rounded-full bg-surface2 px-2 py-0.5 text-[11px] font-semibold text-muted">
                          Archived
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-[13px] leading-snug text-muted">
                      {isNew && latest
                        ? `New since your last visit · ${latest.text}`
                        : `${group.members.filter(isActiveMember).length} members`}
                    </span>
                    <span className="mt-1.5 block">
                      <AvatarStack members={group.members.filter(isActiveMember)} max={4} />
                    </span>
                  </span>
                  <BalanceWords netMinor={net} currency={group.currency} className="shrink-0 text-right text-[15px]" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  const activityContent = (
    <div className="mx-auto w-full max-w-[760px] px-5 pb-28 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-7 lg:pt-10">
      <h1 className="font-display text-[28px] font-extrabold tracking-tight">Activity</h1>
      <p className="mt-1 text-muted">Everything across your groups, newest first.</p>
      {store.activityFor().length === 0 && (
        <div className="mt-6 rounded-[20px] border border-dashed border-line px-5 py-6">
          <p className="font-display text-[20px] font-bold">Nothing has happened yet</p>
          <p className="mt-1.5 max-w-[52ch] leading-relaxed text-muted">
            Every expense, edit, settlement and new member across your groups
            lands here, newest first — the shared record nobody has to argue
            about later. Add your first expense from the + button.
          </p>
        </div>
      )}
      <ul className="mt-4 divide-y divide-line">
        {store.activityFor().map((item) => {
          const group = state.groups.find((g) => g.id === item.groupId);
          return (
            <li key={item.id}>
              <button
                className="flex w-full items-start gap-3.5 py-3.5 text-left"
                onClick={() => group && openGroup(group)}
              >
                <span
                  className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] text-[18px]"
                  style={{ background: group?.color ?? "#ECEEF3" }}
                  aria-hidden="true"
                >
                  {group?.emoji ?? "🧾"}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block leading-snug">{item.text}</span>
                  <span className="mt-0.5 block text-[13px] text-muted">
                    {group?.name}
                    {item.detail ? ` · ${item.detail}` : ""} ·{" "}
                    {new Date(item.createdAt).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                    })}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );

  const youContent = (
    <div className="mx-auto w-full max-w-[760px] px-5 pb-28 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-7 lg:pt-10">
      <h1 className="font-display text-[28px] font-extrabold tracking-tight">You</h1>

      <div className="mt-6 space-y-5">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-muted">Display name</span>
          <input
            value={state.profile.name}
            onChange={(e) => store.updateProfile({ name: e.target.value })}
            maxLength={40}
            className={inputClass}
          />
        </label>
        {store.mode === "cloud" &&
          (state.profile.username ? (
            <div className="rounded-[14px] bg-surface px-4 py-3">
              <span className="block text-sm font-medium text-muted">Username</span>
              <span className="mt-0.5 block font-semibold">
                @{state.profile.username}
              </span>
              <span className="mt-0.5 block text-[13px] leading-snug text-muted">
                Your login handle — it can&rsquo;t be changed yet. Your
                display name above can, any time.
              </span>
            </div>
          ) : (
            <p className="rounded-[14px] bg-surface px-4 py-3 text-sm leading-relaxed text-muted">
              This account has no username yet, so log in with your email
              and password.
            </p>
          ))}
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-muted">UPI ID</span>
          <input
            value={state.profile.upiId}
            onChange={(e) => store.updateProfile({ upiId: e.target.value.trim() })}
            placeholder="yourname@okhdfcbank"
            autoCapitalize="none"
            autoCorrect="off"
            className={inputClass}
          />
          <span className="mt-1 block text-[13px] text-muted">
            {store.mode === "demo"
              ? "Demo data uses a fake UPI ID, so no real payment can open from here."
              : state.profile.upiId && !validateVpa(state.profile.upiId)
                ? "That does not look like a UPI ID yet. It usually looks like name@bank."
                : "Only your groupmates see this, so they can pay you in one tap."}
          </span>
        </label>
        <div className="grid gap-5 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-muted">Venmo username</span>
            <input
              value={state.profile.venmoUsername}
              onChange={(e) =>
                store.updateProfile({ venmoUsername: e.target.value.trim().replace(/^@/, "") })
              }
              placeholder="your-venmo-name"
              autoCapitalize="none"
              autoCorrect="off"
              maxLength={17}
              className={inputClass}
            />
            <span className="mt-1 block text-[13px] text-muted">
              {state.profile.venmoUsername && !validateVenmoUsername(state.profile.venmoUsername)
                ? "Venmo usernames are 5–16 letters, numbers, hyphens or underscores."
                : "For USD groups. Only your groupmates see this."}
            </span>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-muted">Cash App $cashtag</span>
            <input
              value={state.profile.cashAppTag}
              onChange={(e) =>
                store.updateProfile({ cashAppTag: e.target.value.trim().replace(/^\$/, "") })
              }
              placeholder="YourCashtag"
              autoCapitalize="none"
              autoCorrect="off"
              maxLength={21}
              className={inputClass}
            />
            <span className="mt-1 block text-[13px] text-muted">
              {state.profile.cashAppTag && !validateCashAppTag(state.profile.cashAppTag)
                ? "Cashtags are 1–20 letters, numbers or underscores, after the $."
                : "For USD groups. Only your groupmates see this."}
            </span>
          </label>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-muted">Theme</p>
          <div className="flex gap-2">
            {(
              [
                { value: "system", label: "System", icon: MonitorSmartphone },
                { value: "light", label: "Light", icon: Sun },
                { value: "dark", label: "Dark", icon: Moon },
              ] as const
            ).map((option) => (
              <Chip
                key={option.value}
                active={state.profile.theme === option.value}
                onClick={() => store.updateProfile({ theme: option.value })}
              >
                <option.icon size={16} strokeWidth={1.75} /> {option.label}
              </Chip>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 rounded-[14px] bg-surface px-4 py-3">
          <span>
            <span className="block font-medium">Haptics</span>
            <span className="mt-0.5 block text-[13px] leading-snug text-muted">
              Small vibrations for taps and saves. Support varies by
              device and browser — iPhone Safari can&rsquo;t vibrate
              websites, so this does nothing there.
            </span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={hapticsOn}
            aria-label="Haptics"
            onClick={() => {
              const next = !hapticsOn;
              setHapticsEnabled(next);
              // Preview the buzz when switching on; switching off is silent.
              if (next) haptic("toggle");
            }}
            className={`relative h-8 w-14 shrink-0 rounded-full transition ${hapticsOn ? "bg-mango" : "bg-surface2 border border-linestrong"}`}
          >
            <span
              className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${hapticsOn ? "left-7" : "left-1"}`}
            />
          </button>
        </div>

        <label className="flex items-center justify-between rounded-[14px] bg-surface px-4 py-3">
          <span className="font-medium">Default currency for new groups</span>
          <CurrencyPicker
            value={state.profile.defaultCurrency}
            onChange={(code) => store.updateProfile({ defaultCurrency: code })}
            ariaLabel="Default currency"
            preferred={["INR"]}
            className="h-11 max-w-[220px] rounded-[10px] border border-linestrong bg-input px-3 font-semibold focus:border-ink focus:outline-none focus:ring-2 focus:ring-mango/60"
          />
        </label>
      </div>

      {store.mode === "cloud" ? (
        <div className="mt-8 flex flex-wrap items-center gap-3 card rounded-[16px] px-4 py-4">
          <p className="min-w-[200px] flex-1 text-sm leading-relaxed">
            <span className="font-semibold">Signed in{store.userEmail ? ` as ${store.userEmail}` : ""}.</span>{" "}
            <span className="text-muted">
              Your groups sync across devices. You stay signed in on this
              device until you log out.
            </span>
          </p>
          <button
            onClick={() => setLogoutOpen(true)}
            className="inline-flex h-11 items-center gap-2 rounded-full border-[1.5px] border-ink px-5 font-semibold"
          >
            <LogOut size={17} strokeWidth={1.75} /> Log out
          </button>
        </div>
      ) : !store.cloudConfigured ? (
        <div className="mt-8 card rounded-[16px] px-4 py-4">
          <p className="text-sm leading-relaxed">
            <span className="font-semibold">Dev demo — no Supabase keys in this build.</span>{" "}
            <span className="text-muted">Seed data on this device only. Production sends signed-out visitors to the login page.</span>
          </p>
        </div>
      ) : null}

      {store.pendingDeviceGroupCount > 0 && (
        <div className="mt-8 card rounded-[16px] px-4 py-4">
          <p className="text-sm leading-relaxed">
            <span className="font-semibold">
              {store.pendingDeviceGroupCount}{" "}
              {store.pendingDeviceGroupCount === 1 ? "group" : "groups"} still
              stored on this device
            </span>{" "}
            <span className="text-muted">
              from the old device-only mode. Import from the Home tab to
              sync {store.pendingDeviceGroupCount === 1 ? "it" : "them"}, or
              delete the device copies here. Nothing is deleted until you
              choose.
            </span>
          </p>
          <button
            onClick={() => {
              store.deleteDeviceData();
              toast.success("Device copies deleted");
            }}
            className="mt-3 inline-flex h-11 items-center gap-2 rounded-full border-[1.5px] border-ink px-5 font-semibold"
          >
            <Trash2 size={16} strokeWidth={1.75} /> Delete device copies
          </button>
        </div>
      )}

      <h2 className="mt-10 font-display text-xl font-bold">Export</h2>
      {state.groups.length === 0 && (
        <p className="mt-2 rounded-[16px] border border-dashed border-line px-4 py-4 text-sm leading-relaxed text-muted">
          Each group gets a CSV export here — every expense and settlement,
          for your records or a spreadsheet.
        </p>
      )}
      <ul className="mt-2 divide-y divide-line">
        {state.groups.map((group) => (
          <li key={group.id} className="flex items-center gap-3 py-3.5">
            <span className="text-[20px]" aria-hidden="true">{group.emoji}</span>
            <span className="flex-1 font-medium">{group.name}</span>
            <button
              onClick={() => exportCsv(group)}
              className="inline-flex h-11 items-center gap-1.5 rounded-full border-[1.5px] border-ink px-4 text-sm font-semibold transition hover:bg-surface2 active:translate-y-px"
            >
              <Download size={16} strokeWidth={1.75} /> CSV
            </button>
          </li>
        ))}
      </ul>

      {!store.cloudConfigured && (
      <div className="mt-10 card rounded-[16px] px-4 py-4">
        <p className="font-semibold">Dev demo data lives on this device</p>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          This build has no Supabase keys, so seed groups are stored in
          your browser for development. They are never uploaded anywhere.
        </p>
        <button
          onClick={() => {
            store.resetDemo();
            setSelectedGroupId(null);
            toast.success("Demo data reset");
          }}
          className="mt-3 inline-flex h-11 items-center gap-2 rounded-full border-[1.5px] border-ink px-5 font-semibold"
        >
          <RotateCcw size={17} strokeWidth={1.75} /> Reset demo data
        </button>
      </div>
      )}

      <div className="mt-8 space-y-1">
        <Link href="/privacy" className="block rounded-[12px] px-3 py-3 font-medium hover:bg-surface">Privacy policy</Link>
        <Link href="/terms" className="block rounded-[12px] px-3 py-3 font-medium hover:bg-surface">Terms of use</Link>
        <button
          onClick={() => setDeleteOpen(true)}
          className="flex w-full items-center gap-2 rounded-[12px] px-3 py-3 text-left font-semibold text-owe hover:bg-surface"
        >
          <Trash2 size={18} strokeWidth={1.75} />{" "}
          Delete account
        </button>
      </div>
    </div>
  );

  const main = selectedGroup ? (
    <GroupView group={selectedGroup} onBack={closeGroup} />
  ) : view === "people" ? (
    <>
      {archivedNote && (
        <div className="mx-auto w-full max-w-[760px] px-5 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-7 lg:pt-10">
          {archivedNote}
        </div>
      )}
      <PeopleView
        onOpenGroup={openGroup}
        onQuickAdd={(group) => {
        setQuickAddGroup(group);
        setQuickAddOpen(true);
      }}
        onCreateGroup={() => setCreateOpen(true)}
      />
    </>
  ) : view === "activity" ? (
    activityContent
  ) : view === "you" ? (
    youContent
  ) : (
    homeContent
  );

  const retryLoad = async () => {
    setRetryingLoad(true);
    try {
      await store.retryLoad();
    } finally {
      setRetryingLoad(false);
    }
  };
  if (store.authError) {
    return (
      <AppLoadError
        title="Could not check your session"
        message={store.authError}
        onRetry={() => void retryLoad()}
        retrying={retryingLoad}
      />
    );
  }
  if (store.cloudConfigured && !store.authChecked) {
    return <AppSkeleton />;
  }
  if (mustSignIn) {
    return <AppSkeleton label="Taking you to sign in…" />;
  }
  // Returning user, first load still running: skeleton, not the
  // first-run empty state. A failed load is its own error state.
  if (store.mode === "cloud" && store.initialLoadStatus === "error") {
    return (
      <AppLoadError
        title="Could not load your groups"
        message={store.initialLoadError ?? "Check your connection and try again."}
        onRetry={() => void retryLoad()}
        retrying={retryingLoad}
      />
    );
  }
  if (
    store.mode === "cloud" &&
    (store.initialLoadStatus === "loading" || store.initialLoadStatus === "idle")
  ) {
    return <AppSkeleton />;
  }

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[320px_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line px-6 py-7 lg:flex">
        <Link href="/" aria-label="Tabsy home">
          <Logo size={30} />
        </Link>
        <div className="mt-8 space-y-3">
          {totalsByCurrency.map(([currency, totals]) => (
            <div key={currency}>
              <p className="text-sm text-muted">
                You&rsquo;re owed{" "}
                <span className="amount font-bold text-owed">{formatMoney(totals.owed, currency)}</span>
              </p>
              <p className="text-sm text-muted">
                You owe{" "}
                <span className="amount font-bold text-owe">{formatMoney(totals.owe, currency)}</span>
              </p>
            </div>
          ))}
        </div>
        <nav className="mt-8 flex-1 space-y-1 overflow-y-auto" aria-label="Groups">
          {sortedGroups.map((group) => {
            const you = group.members.find((m) => m.isYou);
            const net = you ? (store.balancesFor(group).get(you.id) ?? 0) : 0;
            const active = selectedGroupId === group.id;
            return (
              <button
                key={group.id}
                onClick={() => openGroup(group)}
                aria-current={active}
                className={`flex w-full items-center gap-3 rounded-[14px] px-3 py-3 text-left transition ${active ? "bg-surface" : "hover:bg-surface/70"}`}
              >
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] text-[19px]"
                  style={{ background: group.color }}
                  aria-hidden="true"
                >
                  {group.emoji}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{group.name}</span>
                  <BalanceWords netMinor={net} currency={group.currency} className="text-[13px]" />
                </span>
              </button>
            );
          })}
        </nav>
        <div className="space-y-1 border-t border-line pt-4">
          <button
            onClick={() => {
              setSelectedGroupId(null);
              setView("home");
            }}
            className="flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 font-medium hover:bg-surface"
          >
            <Home size={20} strokeWidth={1.75} /> Home
          </button>
          <button
            onClick={() => {
              setSelectedGroupId(null);
              setView("activity");
            }}
            className="flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 font-medium hover:bg-surface"
          >
            <Activity size={20} strokeWidth={1.75} /> Activity
          </button>
          <button
            onClick={() => {
              setSelectedGroupId(null);
              setView("people");
            }}
            className="flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 font-medium hover:bg-surface"
          >
            <Users size={20} strokeWidth={1.75} /> People
          </button>
          <button
            onClick={() => {
              setSelectedGroupId(null);
              setView("you");
            }}
            className="flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 font-medium hover:bg-surface"
          >
            <CircleUserRound size={20} strokeWidth={1.75} /> You
          </button>
          <button
            onClick={() => setCreateOpen(true)}
            className="mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-mango font-semibold text-navy"
          >
            <Plus size={19} strokeWidth={2.25} /> New group
          </button>
        </div>
      </aside>

      <main className="min-w-0">{main}</main>

      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
        aria-label="Main"
      >
        <div className="mx-auto grid max-w-[520px] grid-cols-[1fr_1fr_72px_1fr_1fr]">
          {(
            [
              { value: "home", label: "Home", icon: Home },
              { value: "activity", label: "Activity", icon: Activity },
            ] as const
          ).map((item) => (
            <button
              key={item.value}
              onClick={() => {
                haptic("tap");
                setSelectedGroupId(null);
                setView(item.value);
              }}
              aria-current={view === item.value && !selectedGroup}
              className={`flex h-16 flex-col items-center justify-center gap-1 text-[12px] font-medium transition ${view === item.value && !selectedGroup ? "text-ink" : "text-muted hover:text-ink"}`}
            >
              <item.icon size={23} strokeWidth={1.75} />
              {item.label}
            </button>
          ))}
          <div className="flex items-start justify-center justify-self-center">
            <button
              onClick={() => {
                haptic("select");
                if (quickAddTarget) setQuickAddOpen(true);
                else setCreateOpen(true);
              }}
              aria-label="Add expense"
              className="-mt-4 flex h-14 w-14 items-center justify-center rounded-full bg-mango text-navy shadow-[var(--shadow-sheet)] transition active:translate-y-px"
            >
              <Plus size={27} strokeWidth={2.25} />
            </button>
          </div>
          {(
            [
              { value: "people", label: "People", icon: Users },
              { value: "you", label: "You", icon: CircleUserRound },
            ] as const
          ).map((item) => (
            <button
              key={item.value}
              onClick={() => {
                haptic("tap");
                setSelectedGroupId(null);
                setView(item.value);
              }}
              aria-current={view === item.value && !selectedGroup}
              className={`flex h-16 flex-col items-center justify-center gap-1 text-[12px] font-medium transition ${view === item.value && !selectedGroup ? "text-ink" : "text-muted hover:text-ink"}`}
            >
              <item.icon size={23} strokeWidth={1.75} />
              {item.label}
            </button>
          ))}
        </div>
      </nav>

      <CreateGroupSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(group) => {
          setCreateOpen(false);
          openGroup(group);
          setInviteGroup(group);
        }}
      />
      <ExpenseSearchSheet
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onOpenGroup={(group) => openGroup(group)}
      />
      <InviteSheet
        group={inviteGroup}
        open={inviteGroup !== null}
        onClose={() => setInviteGroup(null)}
      />
      {quickAddTarget && (
        <AddExpenseSheet
          group={quickAddTarget}
          switchableGroups={state.groups.filter((g) => !g.archivedAt)}
          onSwitchGroup={(g) => setQuickAddGroup(g)}
          open={quickAddOpen}
          onClose={() => {
            setQuickAddOpen(false);
            setQuickAddGroup(null);
          }}
        />
      )}

      <Sheet open={logoutOpen} onClose={() => setLogoutOpen(false)} title="Log out?">
        <div className="space-y-4">
          <p className="leading-relaxed text-muted">
            You&rsquo;ll need your username or email and your password to sign in again on this device.
            Your groups stay safe in your account. Synced contacts,
            expense drafts and any groups stored only on this device are
            cleared from this browser.
          </p>
          <button
            disabled={signingOut}
            onClick={async () => {
              setSigningOut(true);
              const loggedOut = await store.signOut().catch((error: unknown) => {
                console.error("[tabsy] sign-out threw:", error);
                return false;
              });
              setSigningOut(false);
              if (!loggedOut) {
                haptic("error");
                toast.error("Still signed in", {
                  description:
                    "Log out did not go through, so nothing was cleared. Check your connection and try again.",
                });
                return;
              }
              setLogoutOpen(false);
              toast.success("Logged out");
              router.replace("/login");
            }}
            className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-ink font-semibold text-page disabled:opacity-40"
          >
            <LogOut size={18} strokeWidth={1.75} /> {signingOut ? "Logging out…" : "Log out"}
          </button>
          <button
            onClick={() => setLogoutOpen(false)}
            className="flex h-12 w-full items-center justify-center font-semibold"
          >
            Stay signed in
          </button>
        </div>
      </Sheet>

      <Sheet
        open={deleteOpen}
        onClose={() => {
          setDeleteOpen(false);
          setDeleteConfirmText("");
        }}
        title="Delete account"
      >
        <div className="space-y-4">
          <p className="leading-relaxed text-muted">
            {store.mode === "cloud" ? (
              <>
                This permanently deletes your account and profile — name,
                email and UPI ID. Expenses and settlements you took part in
                stay in their groups under &ldquo;Deleted user&rdquo; so
                everyone else&rsquo;s balances don&rsquo;t break, and any
                invite links you created stop working. This cannot be
                undone. Synced contacts, expense drafts and groups stored
                only on this device are also cleared from this browser.
              </>
            ) : (
              <>
                This clears the demo data stored on this device. Nothing was
                ever uploaded.
              </>
            )}
          </p>
          {totalsByCurrency.map(([currency, totals]) =>
            totals.owed + totals.owe > 0 ? (
              <p key={currency} className="rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">
                You still have open balances in {currency}: owed{" "}
                {formatMoney(totals.owed, currency)}, owing {formatMoney(totals.owe, currency)}.
              </p>
            ) : null,
          )}
          {archivedTotalsByCurrency.map(([currency, totals]) => (
            <p key={`archived-${currency}`} className="rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">
              Archived groups in {currency} also have open balances: owed{" "}
              {formatMoney(totals.owed, currency)}, owing {formatMoney(totals.owe, currency)}.
              They are not in your Home totals, but deleting does not settle them.
            </p>
          ))}
          {store.mode === "cloud" && (
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-muted">
                Type DELETE to confirm
              </span>
              <input
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="DELETE"
                autoCapitalize="characters"
                autoCorrect="off"
                className={inputClass}
                aria-label="Type DELETE to confirm account deletion"
              />
            </label>
          )}
          <button
            disabled={
              deleting ||
              (store.mode === "cloud" && deleteConfirmText.trim() !== "DELETE")
            }
            onClick={async () => {
              if (store.mode === "cloud") {
                setDeleting(true);
                try {
                  await store.deleteAccount();
                } catch (error) {
                  setDeleting(false);
                  haptic("error");
                  console.error("[tabsy] account deletion failed:", error);
                  toast.error("Account not deleted", {
                    description: friendlyErrorMessage(
                      error,
                      "Something went wrong and nothing was deleted. Try again.",
                    ),
                  });
                  return;
                }
                setDeleting(false);
                setDeleteOpen(false);
                setDeleteConfirmText("");
                toast.success("Account deleted");
                router.replace("/login?deleted=1");
                return;
              }
              store.resetDemo();
              setDeleteOpen(false);
              setSelectedGroupId(null);
              setView("home");
              toast.success("Demo data cleared", { description: "Seed data was reset on this device." });
            }}
            className="flex h-[52px] w-full items-center justify-center rounded-[14px] bg-owe font-semibold text-white disabled:opacity-40"
          >
            {store.mode === "cloud"
              ? deleting
                ? "Deleting…"
                : "Delete my account"
              : "Clear demo data"}
          </button>
          <button
            onClick={() => setDeleteOpen(false)}
            className="flex h-12 w-full items-center justify-center font-semibold"
          >
            Keep my account
          </button>
        </div>
      </Sheet>
    </div>
  );
}

export function TabsyApp() {
  return (
    <TabsyProvider>
      <Shell />
    </TabsyProvider>
  );
}
