"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { haptic } from "@/lib/haptics";
import { Copy, Check, MessageCircle, Share2, X } from "lucide-react";
import Link from "next/link";
import { Sheet, PrimaryButton, Avatar, Chip, inputClass } from "@/components/primitives";
import { useTabsy } from "@/lib/store";
import { GROUP_COLORS, type Group, type GroupType } from "@/lib/types";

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
  const { createGroup, state, mode } = useTabsy();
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


  function addName() {
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    if (names.some((n) => n.toLowerCase() === trimmed.toLowerCase())) {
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
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            aria-label="Group currency"
            className="h-11 rounded-[10px] border border-linestrong bg-input px-3 font-semibold text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-mango/60"
          >
            {["INR", "USD", "EUR", "GBP", "AED", "SGD", "THB", "JPY"].map((code) => (
              <option key={code} value={code}>{code}</option>
            ))}
          </select>
        </label>

        <div>
          <p className="mb-1 text-sm font-medium text-muted">Add names now (optional)</p>
          <p className="mb-2.5 text-[13px] leading-relaxed text-muted">
            {mode === "device"
              ? "Friends don't need the app for you to record what they owe. This group stays on this device, so there is no invite link until you sign in."
              : "Friends don't need the app for you to record what they owe. Send them the invite link when they are ready to join."}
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
  const [cloudInvite, setCloudInvite] = useState<{
    key: string;
    link: string | null;
    error: string | null;
  }>({ key: "", link: null, error: null });
  const token = useMemo(() => {
    if (!open || !group) return "";
    const bytes = new Uint8Array(18);
    crypto.getRandomValues(bytes);
    return btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    // fresh link every time the sheet opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, group?.id]);

  const groupId = group?.id;
  const inviteKey = open && groupId ? `${groupId}:${openCount}` : "";
  useEffect(() => {
    if (!inviteKey || !groupId || mode !== "cloud") return;
    let cancelled = false;
    createInviteLink(groupId)
      .then((link) => {
        if (!cancelled) setCloudInvite({ key: inviteKey, link, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setCloudInvite({
            key: inviteKey,
            link: null,
            error: e instanceof Error ? e.message : "Could not create an invite link. Try again.",
          });
        }
      });
    return () => {
      cancelled = true;
    };
    // fresh link every time the sheet opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inviteKey, groupId, mode]);
  const cloudLink = cloudInvite.key === inviteKey ? cloudInvite.link : null;
  const linkError = cloudInvite.key === inviteKey ? cloudInvite.error : null;

  if (!group) return null;
  if (mode === "device") {
    return (
      <Sheet open={open} onClose={onClose} title={`Invite to ${group.name}`}>
        <div className="space-y-4">
          <div className="rounded-[16px] px-4 py-4 text-navy" style={{ background: group.color }}>
            <p className="font-display text-xl font-bold">{group.emoji} {group.name}</p>
            <p className="mt-0.5 text-sm font-medium text-navy/85">
              {group.members.length} {group.members.length === 1 ? "member" : "members"} so far
            </p>
          </div>
          <p className="leading-relaxed text-muted">
            This group lives only on this device, so there is no invite
            link to share — friends can&rsquo;t see it, and a link would
            not work. Sign in to sync this group to your account, then
            invite people for real. Your device groups stay untouched
            until you import them.
          </p>
          <Link
            href="/login?next=/app"
            className="flex h-[52px] w-full items-center justify-center rounded-[14px] bg-mango font-semibold text-navy transition active:translate-y-px"
          >
            Sign in to invite friends
          </Link>
          <div>
            <p className="mb-2 text-sm font-medium text-muted">In this group</p>
            <ul className="divide-y divide-line">
              {group.members.map((m) => (
                <li key={m.id} className="flex items-center gap-3 py-2.5">
                  <Avatar member={m} size={34} />
                  <span className="flex-1 font-medium">{m.isYou ? "You" : m.name}</span>
                  {m.placeholder && <span className="text-[13px] text-muted">Added by name</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Sheet>
    );
  }
  const origin = typeof window !== "undefined" ? window.location.origin : "https://tabsy-rouge.vercel.app";
  const demoLink = `${origin}/join/${token}?g=${encodeURIComponent(group.name)}&e=${encodeURIComponent(group.emoji)}&c=${encodeURIComponent(group.color)}&n=${group.members.length}`;
  // Query-param demo links exist only in unconfigured dev builds; a
  // configured build never mints a link that pretends to be an invite.
  const link = mode === "cloud" ? (cloudLink ?? "") : cloudConfigured ? "" : demoLink;
  const linkReady = link.length > 0;
  const message = `Join ${group.name} on Tabsy so we can split costs: ${link}`;
  const placeholders = group.members.filter((m) => m.placeholder);

  return (
    <Sheet open={open} onClose={onClose} title={`Invite to ${group.name}`}>
      <div className="space-y-4">
        <div className="rounded-[16px] px-4 py-4 text-navy" style={{ background: group.color }}>
          <p className="font-display text-xl font-bold">{group.emoji} {group.name}</p>
          <p className="mt-0.5 text-sm font-medium text-navy/85">
            {group.members.length} {group.members.length === 1 ? "member" : "members"} so far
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
          <p role="alert" className="rounded-[12px] bg-owe/10 px-4 py-3 font-medium text-owe">
            Invite link not created: {linkError}
          </p>
        ) : (
          <p className="break-all rounded-[12px] bg-surface2 px-3.5 py-2.5 text-[13px] text-muted">
            {linkReady ? link : "Creating your invite link…"}
          </p>
        )}
        <p className="text-sm text-muted">
          Links expire in 7 days and can be used 25 times. A fresh link is made each time you share.
        </p>

        <div>
          <p className="mb-2 text-sm font-medium text-muted">In this group</p>
          <ul className="divide-y divide-line">
            {group.members.map((m) => (
              <li key={m.id} className="flex items-center gap-3 py-2.5">
                <Avatar member={m} size={34} />
                <span className="flex-1 font-medium">{m.isYou ? "You" : m.name}</span>
                {m.placeholder && <span className="text-[13px] text-muted">Not on Tabsy yet</span>}
              </li>
            ))}
          </ul>
          {placeholders.length > 0 && (
            <p className="mt-2 text-sm text-muted">
              Send the link to {placeholders.map((p) => p.name).join(", ")} when they are ready to join the group.
            </p>
          )}
        </div>
      </div>
    </Sheet>
  );
}
