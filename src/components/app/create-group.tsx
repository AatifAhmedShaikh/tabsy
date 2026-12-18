"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { haptic } from "@/lib/haptics";
import { Copy, Check, MessageCircle, Plus, Share2, Trash2, X } from "lucide-react";
import { Sheet, PrimaryButton, Avatar, Chip, inputClass } from "@/components/primitives";
import { useTabsy } from "@/lib/store";
import { GROUP_COLORS, isActiveMember, type Group, type GroupType } from "@/lib/types";
import { createClient } from "@/lib/supabase/client";
import { MergeMembersSection } from "./merge-members";
import { ContactSuggestions } from "./contacts-ui";
import { markContactUsed, duplicateName } from "@/lib/contacts";
import { CurrencyPicker } from "@/components/currency-picker";

const EMOJIS = ["🏠", "🏖️", "🍕", "✈️", "🏔️", "🎉", "🚕", "🏏", "🎬", "☕", "🌆", "💸"];
const TYPE_EMOJI: Record<GroupType, string> = {
  flat: "🏠",
  trip: "🏖️",
  dinner: "🍕",
  other: "💸",
};
const TYPE_LABEL: Record<GroupType, string> = {
  flat: "Flat",
  trip: "Trip",
  dinner: "Dinner",
  other: "Other",
};

export function CreateGroupSheet(props: {
  open: boolean;
  onClose: () => void;
  onCreated: (group: Group) => void;
}) {
  if (!props.open) return null;
  return <CreateGroupForm onClose={props.onClose} onCreated={props.onCreated} />;
}

function CreateGroupForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (group: Group) => void;
}) {
  const { createGroup, state } = useTabsy();
  const groupPeopleNames = [...new Set(state.groups.flatMap((g) => g.members.filter((m) => !m.isYou).map((m) => m.name)))];
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("🏠");
  const [type, setType] = useState<GroupType>("flat");
  const [color, setColor] = useState<string>(
    () => GROUP_COLORS[Math.floor(Math.random() * GROUP_COLORS.length)]!.value,
  );
  const [currency, setCurrency] = useState(state.profile.defaultCurrency);
  const [names, setNames] = useState<string[]>([]);
  const [nameInput, setNameInput] = useState("");
  const [error, setError] = useState<string | null>(null);


  function addNamed(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (duplicateName(names, trimmed)) {
      setError(`${trimmed} is already in the list. Add a surname initial to tell them apart.`);
      return;
    }
    setNames((prev) => [...prev, trimmed]);
    setError(null);
  }

  function addName() {
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    if (duplicateName(names, trimmed)) {
      setError(`${trimmed} is already in the list. Add a surname initial to tell them apart.`);
      return;
    }
    setNames((prev) => [...prev, trimmed]);
    setNameInput("");
    setError(null);
  }

  const [creating, setCreating] = useState(false);

  async function create() {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Give the group a name, like “Flat 402” or “Goa Trip”.");
      return;
    }
    if (trimmed.length > 40) {
      setError("Keep the name under 40 characters.");
      return;
    }
    const pending = nameInput.trim();
    if (pending && duplicateName(names, pending)) {
      setError(
        `${pending} is already in the list. Add a surname initial to tell them apart.`,
      );
      return;
    }
    setCreating(true);
    try {
      const group = await createGroup({
        name: trimmed,
        emoji,
        color,
        type,
        currency,
        placeholderNames: pending ? [...names, pending] : names,
      });
      for (const n of pending ? [...names, pending] : names) markContactUsed(n);
      haptic("success");
      onCreated(group);
    } catch (e) {
      setError(
        e instanceof Error
          ? `Group not created: ${e.message}`
          : "Group not created. Check your connection and try again.",
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <Sheet open onClose={onClose} title="Start a group">
      <div className="space-y-5">
        <div
          className="rounded-[20px] px-5 py-5 text-navy transition-colors"
          style={{ background: color }}
        >
          <p className="font-display text-[26px] font-extrabold leading-tight">
            {emoji} {name.trim() || "Your group"}
          </p>
          <p className="mt-1 text-sm font-medium text-navy/85">
            {TYPE_LABEL[type]} · settles in {currency}
          </p>
        </div>

        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Group name, like Flat 402"
          aria-label="Group name"
          maxLength={40}
          autoFocus
          className={`${inputClass} px-5`}
        />

        <div>
          <p className="mb-2 text-sm font-medium text-muted">What kind of group is it?</p>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(TYPE_LABEL) as GroupType[]).map((t) => (
              <Chip
                key={t}
                active={type === t}
                onClick={() => {
                  setType(t);
                  setEmoji(TYPE_EMOJI[t]);
                }}
              >
                {TYPE_EMOJI[t]} {TYPE_LABEL[t]}
              </Chip>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-muted">Emoji</p>
          <div className="flex flex-wrap gap-1.5">
            {EMOJIS.map((e) => (
              <button
                key={e}
                type="button"
                aria-pressed={emoji === e}
                aria-label={`Use ${e} as the group emoji`}
                onClick={() => setEmoji(e)}
                className={`flex h-11 w-11 items-center justify-center rounded-full text-[20px] transition ${
                  emoji === e ? "bg-surface2 ring-2 ring-ink" : "hover:bg-surface2"
                }`}
              >
                {e}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-muted">Group colour</p>
          <div className="flex flex-wrap gap-2">
            {GROUP_COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                aria-pressed={color === c.value}
                aria-label={`${c.name} colour`}
                onClick={() => setColor(c.value)}
                className={`h-11 w-11 rounded-full border border-navy/20 transition ${color === c.value ? "ring-2 ring-ink ring-offset-2 ring-offset-sheet" : "hover:scale-105"}`}
                style={{ background: c.value }}
              />
            ))}
          </div>
        </div>

        <label className="flex items-center justify-between rounded-[14px] bg-surface2 px-4 py-3">
          <span className="font-medium">Currency</span>
          <CurrencyPicker
            value={currency}
            onChange={setCurrency}
            ariaLabel="Group currency"
            preferred={["INR"]}
            className="h-11 max-w-[220px] rounded-[10px] border border-linestrong bg-input px-3 font-semibold text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-mango/60"
          />
        </label>

        <div>
          <p className="mb-1 text-sm font-medium text-muted">Add names now (optional)</p>
          <p className="mb-2.5 text-[13px] leading-relaxed text-muted">
            Friends don&rsquo;t need the app for you to record what they
            owe. Sync contacts and add them in one tap, then send the
            invite link when they are ready to join.
          </p>
          {names.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-2">
              {names.map((n) => (
                <span key={n} className="inline-flex h-11 items-center gap-1 rounded-full bg-surface2 pl-4 pr-1 text-sm font-medium">
                  {n}
                  <button
                    type="button"
                    aria-label={`Remove ${n}`}
                    onClick={() => setNames((prev) => prev.filter((x) => x !== n))}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-surface transition hover:border hover:border-linestrong"
                  >
                    <X size={14} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <input
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addName();
                }
              }}
              placeholder="Friend's name"
              aria-label="Friend's name"
              maxLength={40}
              className={inputClass}
            />
            <button
              type="button"
              onClick={addName}
              className="h-[52px] shrink-0 rounded-[12px] border-[1.5px] border-ink px-5 font-semibold"
            >
              Add
            </button>
          </div>
          <div className="mt-3">
            <ContactSuggestions
              query={nameInput}
              excludeNames={names}
              groupPeopleNames={groupPeopleNames}
              onPick={(picked) => {
                addNamed(picked);
                setNameInput("");
              }}
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">{error}</p>
        )}

        <PrimaryButton onClick={() => void create()} className="w-full" disabled={creating}>
          {creating ? "Creating…" : "Create group"}
        </PrimaryButton>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Invite links
//
// The server stores only the SHA-256 hash of an invite token
// (create_invitation returns the plaintext once), so a link can never be
// re-displayed from the database. To avoid minting a fresh link — and
// burning one of the group's 10 active-link slots, past which the oldest
// is auto-revoked (0002) — every time this sheet opens, the last link
// minted on this device is kept in localStorage per group with its expiry
// and reused while it is still valid. On open it is verified against the
// invitations table (member-readable by RLS; matched by token hash), so a
// link that was revoked or used up elsewhere is replaced instead of
// re-shown dead. If that check cannot run (offline), the stored link is
// trusted until its local expiry. Minting a replacement is an explicit
// "Create new link" action, never a side effect of opening the sheet.
// ---------------------------------------------------------------------------

const INVITE_STORAGE_PREFIX = "tabsy-invite-link-v1:";
/** Server default in 0001: expires_at = now() + 7 days, max_uses = 25. */
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface StoredInvite {
  link: string;
  expiresAt: string;
}

interface ActiveInvite {
  id: string;
  token_hash: string;
  created_by_member_id: string;
  created_at: string;
  expires_at: string;
  use_count: number;
  max_uses: number;
}

interface InviteState {
  key: string;
  link: string | null;
  expiresAt: string | null;
  currentHash: string | null;
  error: string | null;
  loading: boolean;
  /** null = list could not be loaded (offline / not cloud). */
  invites: ActiveInvite[] | null;
  isOwner: boolean;
}

function readStoredInvite(groupId: string): StoredInvite | null {
  try {
    const raw = localStorage.getItem(INVITE_STORAGE_PREFIX + groupId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredInvite>;
    if (typeof parsed.link !== "string" || typeof parsed.expiresAt !== "string") {
      return null;
    }
    return { link: parsed.link, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

function writeStoredInvite(groupId: string, invite: StoredInvite) {
  try {
    localStorage.setItem(INVITE_STORAGE_PREFIX + groupId, JSON.stringify(invite));
  } catch {
    // Private mode / storage full: the link still works this session, it
    // just will not be reused next time the sheet opens.
  }
}

function clearStoredInvite(groupId: string) {
  try {
    localStorage.removeItem(INVITE_STORAGE_PREFIX + groupId);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}

function tokenFromLink(link: string): string | null {
  const match = link.match(/\/join\/([^/?#]+)/);
  return match?.[1] ?? null;
}

async function sha256Hex(text: string): Promise<string | null> {
  try {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(text),
    );
    return [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

function formatDay(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

function errorMessage(e: unknown, fallback: string): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e) {
    const message = String((e as { message: unknown }).message);
    if (message) return message;
  }
  return fallback;
}

/** Active (not revoked, not expired, uses left) invitations for a group. */
async function fetchActiveInvites(groupId: string): Promise<ActiveInvite[] | null> {
  try {
    const { data, error } = await createClient()
      .from("invitations")
      .select(
        "id, token_hash, created_by_member_id, created_at, expires_at, use_count, max_uses",
      )
      .eq("group_id", groupId)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false });
    if (error) return null;
    return ((data ?? []) as ActiveInvite[]).filter(
      (invite) => invite.use_count < invite.max_uses,
    );
  } catch {
    return null;
  }
}

async function fetchIsOwner(groupId: string): Promise<boolean> {
  try {
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) return false;
    const { data } = await supabase
      .from("group_members")
      .select("role")
      .eq("group_id", groupId)
      .eq("user_id", session.user.id)
      .maybeSingle();
    return data?.role === "owner";
  } catch {
    return false;
  }
}

export function InviteSheet({
  group,
  open,
  onClose,
}: {
  group: Group | null;
  open: boolean;
  onClose: () => void;
}) {
  const { mode, createInviteLink, cloudConfigured } = useTabsy();
  const [openCount, setOpenCount] = useState(0);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpenCount((c) => c + 1);
  }
  const [copied, setCopied] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [confirmNew, setConfirmNew] = useState(false);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [invite, setInvite] = useState<InviteState>({
    key: "",
    link: null,
    expiresAt: null,
    currentHash: null,
    error: null,
    loading: false,
    invites: null,
    isOwner: false,
  });
  // One load per sheet-open, even under StrictMode's double effect invoke:
  // a second run would mint a second link.
  const startedRef = useRef<Set<string>>(new Set());
  // Only the most recent load may write state, so a slow load for a
  // previously opened group cannot clobber the current sheet.
  const latestRunRef = useRef("");

  const token = useMemo(() => {
    if (!open || !group) return "";
    const bytes = new Uint8Array(18);
    crypto.getRandomValues(bytes);
    return btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    // Demo links only; cloud links are reused from localStorage below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, group?.id]);

  const groupId = group?.id;
  const inviteKey = open && groupId ? `${groupId}:${openCount}` : "";

  useEffect(() => {
    if (!inviteKey || !groupId || mode !== "cloud") return;
    const runKey = `${inviteKey}:${retryTick}`;
    if (startedRef.current.has(runKey)) return;
    startedRef.current.add(runKey);
    latestRunRef.current = runKey;
    setConfirmNew(false);
    setConfirmRevokeAll(false);
    setCopied(false);

    const patch = (partial: Partial<InviteState>) => {
      if (latestRunRef.current !== runKey) return;
      setInvite((prev) => ({
        ...(prev.key === inviteKey
          ? prev
          : {
              key: inviteKey,
              link: null,
              expiresAt: null,
              currentHash: null,
              error: null,
              loading: false,
              invites: null,
              isOwner: false,
            }),
        ...partial,
        key: inviteKey,
      }));
    };

    void (async () => {
      patch({ loading: true, error: null, link: null, currentHash: null });
      const [invites, isOwner] = await Promise.all([
        fetchActiveInvites(groupId),
        fetchIsOwner(groupId),
      ]);
      patch({ invites, isOwner });

      const stored = readStoredInvite(groupId);
      const storedToken = stored ? tokenFromLink(stored.link) : null;
      const storedFresh =
        stored !== null &&
        storedToken !== null &&
        new Date(stored.expiresAt).getTime() > Date.now() + 60_000;

      if (stored && storedToken && storedFresh) {
        const hash = await sha256Hex(storedToken);
        // Reuse unless the server list proves this link is gone (revoked,
        // expired early, or used up). A failed list fetch (invites null)
        // trusts the local expiry rather than minting a duplicate.
        if (invites === null || (hash && invites.some((i) => i.token_hash === hash))) {
          const row = invites?.find((i) => i.token_hash === hash);
          patch({
            loading: false,
            link: stored.link,
            expiresAt: row?.expires_at ?? stored.expiresAt,
            currentHash: hash,
          });
          return;
        }
        clearStoredInvite(groupId);
      }

      // No reusable link on this device: mint one and remember it.
      try {
        const link = await createInviteLink(groupId);
        if (!link) throw new Error("Could not create an invite link. Try again.");
        const expiresAt = new Date(
          Date.now() + INVITE_TTL_MS - 5 * 60_000,
        ).toISOString();
        writeStoredInvite(groupId, { link, expiresAt });
        const mintedToken = tokenFromLink(link);
        patch({
          loading: false,
          link,
          expiresAt,
          currentHash: mintedToken ? await sha256Hex(mintedToken) : null,
          invites: (await fetchActiveInvites(groupId)) ?? invites,
        });
      } catch (e) {
        startedRef.current.delete(runKey);
        patch({
          loading: false,
          error: errorMessage(e, "Could not create an invite link. Try again."),
        });
      }
    })();
    // createInviteLink is stable enough for one load per open; re-running
    // on its identity would mint duplicates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inviteKey, groupId, mode, retryTick]);

  if (!group) return null;
  const current = invite.key === inviteKey ? invite : null;
  const origin = typeof window !== "undefined" ? window.location.origin : "https://tabsy-rouge.vercel.app";
  const demoLink = `${origin}/join/${token}?g=${encodeURIComponent(group.name)}&e=${encodeURIComponent(group.emoji)}&c=${encodeURIComponent(group.color)}&n=${group.members.length}`;
  // Query-param demo links exist only in unconfigured dev builds; a
  // configured build never mints a link that pretends to be an invite.
  const link = mode === "cloud" ? (current?.link ?? "") : cloudConfigured ? "" : demoLink;
  const linkReady = link.length > 0;
  const linkError = mode === "cloud" ? (current?.error ?? null) : null;
  const loadingLink = mode === "cloud" && (current?.loading ?? false);
  const message = `Join ${group.name} on Tabsy so we can split costs: ${link}`;
  const activeMembers = group.members.filter(isActiveMember);
  const placeholders = activeMembers.filter((m) => m.placeholder);
  const invites = mode === "cloud" ? (current?.invites ?? null) : null;
  const isOwner = current?.isOwner ?? false;
  const creatorName = (memberId: string) => {
    const member = group.members.find((m) => m.id === memberId);
    if (!member) return "a member";
    return member.isYou ? "you" : member.name;
  };

  async function createNewLink() {
    if (!groupId || busy) return;
    setBusy("new");
    try {
      const fresh = await createInviteLink(groupId);
      if (!fresh) throw new Error("Could not create an invite link. Try again.");
      const expiresAt = new Date(
        Date.now() + INVITE_TTL_MS - 5 * 60_000,
      ).toISOString();
      writeStoredInvite(groupId, { link: fresh, expiresAt });
      const freshToken = tokenFromLink(fresh);
      const hash = freshToken ? await sha256Hex(freshToken) : null;
      const refreshed = await fetchActiveInvites(groupId);
      setInvite((prev) => ({
        ...prev,
        link: fresh,
        expiresAt,
        currentHash: hash,
        error: null,
        invites: refreshed ?? prev.invites,
      }));
      setConfirmNew(false);
      setCopied(false);
      haptic("success");
      toast.success("New invite link created", {
        description: "The old link keeps working until it expires or is revoked below.",
      });
    } catch (e) {
      haptic("error");
      toast.error("Could not create a new link", {
        description: errorMessage(e, "Check your connection and try again."),
      });
    } finally {
      setBusy(null);
    }
  }

  async function revokeOne(inviteRow: ActiveInvite) {
    if (!groupId || busy) return;
    setBusy(inviteRow.id);
    try {
      // revoke_invitation(p_invitation_id) is proposed for migration 0007;
      // until it lands this call fails with PGRST202 and we say so plainly
      // instead of pretending the link is dead. Owner revoke-all below
      // works today via revoke_invitations (0001).
      const { error } = await createClient().rpc("revoke_invitation", {
        p_invitation_id: inviteRow.id,
      });
      if (error) throw error;
      const wasCurrent = inviteRow.token_hash === current?.currentHash;
      if (wasCurrent) clearStoredInvite(groupId);
      setInvite((prev) => ({
        ...prev,
        link: wasCurrent ? null : prev.link,
        expiresAt: wasCurrent ? null : prev.expiresAt,
        currentHash: wasCurrent ? null : prev.currentHash,
        invites: prev.invites?.filter((i) => i.id !== inviteRow.id) ?? null,
      }));
      haptic("success");
      toast.success("Invite link revoked", {
        description: wasCurrent
          ? "Create a new link above if you still want to invite people."
          : "That link no longer works.",
      });
    } catch (e) {
      haptic("error");
      const code =
        e && typeof e === "object" && "code" in e
          ? String((e as { code: unknown }).code)
          : "";
      const messageText = errorMessage(e, "");
      if (
        code === "PGRST202" ||
        /could not find|does not exist|schema cache/i.test(messageText)
      ) {
        toast.error("Revoking one link is not live yet", {
          description: isOwner
            ? "Use “Revoke all links” below, or create a new link — the old one expires in 7 days."
            : "Ask the group owner to revoke all links, or wait for this one to expire (7 days).",
        });
      } else {
        toast.error("Could not revoke that link", {
          description: messageText || "Check your connection and try again.",
        });
      }
    } finally {
      setBusy(null);
    }
  }

  async function revokeAll() {
    if (!groupId || busy) return;
    setBusy("all");
    try {
      const { data, error } = await createClient().rpc("revoke_invitations", {
        p_group_id: groupId,
      });
      if (error) throw error;
      clearStoredInvite(groupId);
      setInvite((prev) => ({
        ...prev,
        link: null,
        expiresAt: null,
        currentHash: null,
        invites: [],
      }));
      setConfirmRevokeAll(false);
      haptic("success");
      toast.success("All invite links revoked", {
        description: `${typeof data === "number" ? data : "Every"} link${data === 1 ? "" : "s"} stopped working. Create a new one above to invite again.`,
      });
    } catch (e) {
      haptic("error");
      toast.error("Could not revoke invite links", {
        description: errorMessage(e, "Only the group owner can revoke all links."),
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={`Invite to ${group.name}`}>
      <div className="space-y-4">
        <div className="rounded-[16px] px-4 py-4 text-navy" style={{ background: group.color }}>
          <p className="font-display text-xl font-bold">{group.emoji} {group.name}</p>
          <p className="mt-0.5 text-sm font-medium text-navy/85">
            {activeMembers.length} {activeMembers.length === 1 ? "member" : "members"} so far
          </p>
        </div>

        <a
          href={linkReady ? `https://wa.me/?text=${encodeURIComponent(message)}` : undefined}
          aria-disabled={!linkReady}
          target="_blank"
          rel="noreferrer"
          className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-mango font-semibold text-navy transition active:translate-y-px"
        >
          <MessageCircle size={20} strokeWidth={1.75} />
          Share on WhatsApp
        </a>
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            className="flex h-12 items-center justify-center gap-2 rounded-[14px] border-[1.5px] border-ink font-semibold disabled:opacity-50"
            disabled={!linkReady}
            onClick={async () => {
              if (navigator.share) {
                await navigator.share({ title: `Join ${group.name} on Tabsy`, text: message, url: link })
                  .then(() => haptic("success"))
                  .catch(() => {});
              } else {
                await navigator.clipboard.writeText(link);
                haptic("success");
                toast.success("Invite link copied");
              }
            }}
          >
            <Share2 size={18} strokeWidth={1.75} /> Share
          </button>
          <button
            type="button"
            className="flex h-12 items-center justify-center gap-2 rounded-[14px] border-[1.5px] border-ink font-semibold disabled:opacity-50"
            disabled={!linkReady}
            onClick={async () => {
              await navigator.clipboard.writeText(link);
              setCopied(true);
              haptic("success");
              toast.success("Invite link copied");
            }}
          >
            {copied ? <Check size={18} /> : <Copy size={18} strokeWidth={1.75} />}
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
        {linkError ? (
          <div role="alert" className="rounded-[12px] bg-owe/10 px-4 py-3">
            <p className="font-medium text-owe">Invite link not created: {linkError}</p>
            <button
              type="button"
              onClick={() => setRetryTick((t) => t + 1)}
              className="mt-2 font-semibold text-owe underline underline-offset-2"
            >
              Try again
            </button>
          </div>
        ) : (
          <p className="break-all rounded-[12px] bg-surface2 px-3.5 py-2.5 text-[13px] text-muted">
            {linkReady
              ? link
              : loadingLink
                ? "Checking for your existing invite link…"
                : "No active invite link on this device."}
          </p>
        )}
        {mode === "cloud" ? (
          <p className="text-sm text-muted">
            {linkReady && current?.expiresAt
              ? `Expires ${formatDay(current.expiresAt)} · can be used 25 times. `
              : "Links expire in 7 days and can be used 25 times. "}
            The same link is shown every time you open this sheet on this
            device, until it expires or is revoked.
          </p>
        ) : (
          <p className="text-sm text-muted">
            Demo link for local review — sign in on a configured build for a
            real invite.
          </p>
        )}

        {mode === "cloud" && !linkError && (
          <div>
            {!confirmNew ? (
              <button
                type="button"
                disabled={loadingLink || busy !== null}
                onClick={() =>
                  linkReady ? setConfirmNew(true) : void createNewLink()
                }
                className="flex h-11 items-center gap-2 rounded-full px-2 font-semibold text-ink underline-offset-4 transition hover:underline disabled:opacity-50"
              >
                <Plus size={18} strokeWidth={1.75} aria-hidden="true" />
                {busy === "new"
                  ? "Creating…"
                  : linkReady
                    ? "Create a new link instead"
                    : "Create an invite link"}
              </button>
            ) : (
              <div className="rounded-[14px] bg-surface2 px-4 py-3.5">
                <p className="text-sm leading-relaxed">
                  A new link does not cancel the old one — it keeps working
                  until it expires or is revoked below. A group can have at
                  most 10 active links; past that, creating another revokes
                  the oldest.
                </p>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setConfirmNew(false)}
                    className="flex h-11 items-center justify-center rounded-[12px] border-[1.5px] border-ink font-semibold disabled:opacity-50"
                  >
                    Keep current link
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void createNewLink()}
                    className="flex h-11 items-center justify-center rounded-[12px] bg-mango font-semibold text-navy disabled:opacity-50"
                  >
                    {busy === "new" ? "Creating…" : "Create new link"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {mode === "cloud" && invites !== null && invites.length > 0 && (
          <div>
            <p className="mb-1 text-sm font-medium text-muted">
              Active invite links ({invites.length} of 10)
            </p>
            <p className="mb-2 text-[13px] leading-relaxed text-muted">
              Links made on other devices cannot be shown again here, only
              revoked.
            </p>
            <ul className="divide-y divide-line">
              {invites.map((inviteRow) => {
                const isCurrent = inviteRow.token_hash === current?.currentHash;
                return (
                  <li key={inviteRow.id} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {isCurrent ? "This device's link" : "Invite link"}
                        <span className="font-normal text-muted">
                          {" "}· by {creatorName(inviteRow.created_by_member_id)}
                        </span>
                      </p>
                      <p className="text-[13px] text-muted">
                        Created {formatDay(inviteRow.created_at)} · expires{" "}
                        {formatDay(inviteRow.expires_at)} · used{" "}
                        {inviteRow.use_count} of {inviteRow.max_uses} times
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void revokeOne(inviteRow)}
                      aria-label={`Revoke invite link created ${formatDay(inviteRow.created_at)} by ${creatorName(inviteRow.created_by_member_id)}`}
                      className="flex h-11 shrink-0 items-center gap-1.5 rounded-full px-3 font-semibold text-owe transition hover:bg-owe/10 disabled:opacity-50"
                    >
                      <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
                      {busy === inviteRow.id ? "Revoking…" : "Revoke"}
                    </button>
                  </li>
                );
              })}
            </ul>
            {isOwner &&
              (!confirmRevokeAll ? (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => setConfirmRevokeAll(true)}
                  className="mt-1 flex h-11 items-center rounded-full px-2 font-semibold text-owe underline-offset-4 transition hover:underline disabled:opacity-50"
                >
                  Revoke all links
                </button>
              ) : (
                <div className="mt-2 rounded-[14px] bg-owe/10 px-4 py-3.5">
                  <p className="font-medium text-owe">
                    Revoke all {invites.length} active links? Anyone holding
                    one will no longer be able to join. People already in the
                    group are unaffected.
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => setConfirmRevokeAll(false)}
                      className="flex h-11 items-center justify-center rounded-[12px] border-[1.5px] border-ink font-semibold disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void revokeAll()}
                      className="flex h-11 items-center justify-center rounded-[12px] bg-owe font-semibold text-white disabled:opacity-50"
                    >
                      {busy === "all" ? "Revoking…" : "Revoke all"}
                    </button>
                  </div>
                </div>
              ))}
          </div>
        )}

        <div>
          <p className="mb-2 text-sm font-medium text-muted">In this group</p>
          <ul className="divide-y divide-line">
            {activeMembers.map((m) => (
              <li key={m.id} className="flex items-center gap-3 py-2.5">
                <Avatar member={m} size={34} />
                <span className="flex-1 font-medium">{m.isYou ? "You" : m.name}</span>
                {m.placeholder && <span className="text-[13px] text-muted">Not on Tabsy yet</span>}
              </li>
            ))}
          </ul>
          {placeholders.length > 0 && (
            <p className="mt-2 text-sm text-muted">
              Send the link to {placeholders.map((p) => p.name).join(", ")} when
              they are ready. Joining keeps the history recorded under their
              name.
            </p>
          )}
        </div>

        {mode === "cloud" && <MergeMembersSection group={group} />}
      </div>
    </Sheet>
  );
}
