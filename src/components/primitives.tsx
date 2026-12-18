"use client";

import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import { formatMoney } from "@/lib/money/format";
import type { Member } from "@/lib/types";

export function Logo({ size = 28, dark = false }: { size?: number; dark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2" aria-label="Tabsy">
      <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-hidden="true">
        <path d="M16 2a14 14 0 0 1 0 28Z" fill="#FFB400" />
        <path d="M16 2a14 14 0 0 0 0 28Z" fill={dark ? "#EEF1F7" : "currentColor"} />
      </svg>
      <span
        className="font-display font-extrabold tracking-tight"
        style={{ fontSize: size * 0.92, lineHeight: 1 }}
      >
        tabsy
      </span>
    </span>
  );
}

const AVATAR_TINTS = ["#FFE3A3", "#FFD1C7", "#FFD6E4", "#FFE0C2", "#E4F2B8", "#C9F0E0", "#CDE9FF", "#E6DCFF"];

export function avatarTint(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_TINTS[hash % AVATAR_TINTS.length] ?? AVATAR_TINTS[0]!;
}

export function Avatar({
  member,
  size = 36,
  ring = false,
}: {
  member: Pick<Member, "id" | "name" | "placeholder" | "isYou">;
  size?: number;
  ring?: boolean;
}) {
  const initials = member.isYou
    ? "You"
    : member.name
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() ?? "")
        .join("");
  return (
    <span
      title={member.isYou ? "You" : member.name}
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-navy"
      style={{
        width: member.isYou ? size * 1.45 : size,
        height: size,
        borderRadius: 999,
        paddingInline: member.isYou ? 6 : 0,
        fontSize: member.isYou ? size * 0.32 : size * 0.38,
        background: avatarTint(member.id + member.name),
        border: member.placeholder
          ? "1.5px dashed rgba(20,33,61,0.45)"
          : ring
            ? "2px solid var(--surface)"
            : "1px solid rgba(20,33,61,0.08)",
      }}
    >
      {initials}
    </span>
  );
}

export function AvatarStack({ members, max = 4 }: { members: Member[]; max?: number }) {
  const shown = members.slice(0, max);
  const extra = members.length - shown.length;
  return (
    <span className="inline-flex items-center">
      {shown.map((m, i) => (
        <span key={m.id} style={{ marginLeft: i === 0 ? 0 : -8 }} className="relative">
          <Avatar member={m} size={30} ring />
        </span>
      ))}
      {extra > 0 && (
        <span
          className="relative inline-flex items-center justify-center rounded-full bg-surface2 text-xs font-semibold text-ink"
          style={{ width: 30, height: 30, marginLeft: -8, border: "2px solid var(--surface)" }}
        >
          +{extra}
        </span>
      )}
    </span>
  );
}

export function Money({
  minor,
  currency,
  showCode = false,
  className = "",
}: {
  minor: number;
  currency: string;
  showCode?: boolean;
  className?: string;
}) {
  return <span className={`amount ${className}`}>{formatMoney(minor, currency, { showCode })}</span>;
}

/** Words first, colour second. Never a bare negative number. */
export function BalanceWords({
  netMinor,
  currency,
  perspective = "you",
  name,
  className = "",
}: {
  netMinor: number;
  currency: string;
  perspective?: "you" | "them";
  name?: string;
  className?: string;
}) {
  if (netMinor === 0) {
    return <span className={`font-medium text-muted ${className}`}>All square</span>;
  }
  const amount = formatMoney(Math.abs(netMinor), currency);
  if (perspective === "you") {
    return netMinor > 0 ? (
      <span className={`font-semibold text-owed ${className}`}>You&rsquo;re owed {amount}</span>
    ) : (
      <span className={`font-semibold text-owe ${className}`}>You owe {amount}</span>
    );
  }
  return netMinor > 0 ? (
    <span className={`font-semibold text-owed ${className}`}>
      {name} is owed {amount}
    </span>
  ) : (
    <span className={`font-semibold text-owe ${className}`}>
      {name} owes {amount}
    </span>
  );
}

export function PrimaryButton({
  children,
  onClick,
  disabled,
  type = "button",
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-[52px] items-center justify-center gap-2 rounded-[14px] bg-mango px-6 text-base font-semibold text-navy shadow-[var(--shadow-card)] transition hover:brightness-[1.04] active:translate-y-px active:brightness-95 disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none ${className}`}
    >
      {children}
    </button>
  );
}

export function SecondaryButton({
  children,
  onClick,
  disabled,
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-[52px] items-center justify-center gap-2 rounded-[14px] border-[1.5px] border-ink px-6 text-base font-semibold text-ink transition hover:bg-surface2 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
    >
      {children}
    </button>
  );
}

export function Sheet({
  open,
  onClose,
  title,
  children,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <button
        aria-hidden="true"
        tabIndex={-1}
        className="absolute inset-0 bg-navy/45"
        onClick={onClose}
      />
      <div
        className={`sheet-in relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[28px] border border-line bg-sheet shadow-[var(--shadow-sheet)] sm:rounded-[24px] ${wide ? "sm:max-w-[640px]" : "sm:max-w-[520px]"}`}
      >
        <div className="flex items-center justify-between px-5 pb-1 pt-4">
          <h2 className="font-display text-[22px] font-bold tracking-tight">{title}</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-surface2 text-ink transition hover:border hover:border-linestrong active:translate-y-px"
          >
            <X size={20} strokeWidth={1.75} />
          </button>
        </div>
        <div className="overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2">
          {children}
        </div>
      </div>
    </div>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[13px] text-muted">{hint}</span>}
    </label>
  );
}

export const inputClass =
  "h-[52px] w-full rounded-[12px] border border-linestrong bg-input px-4 text-ink placeholder:text-muted transition focus:border-ink focus:outline-none focus:ring-2 focus:ring-mango/60";

export function Chip({
  active,
  children,
  onClick,
}: {
  active?: boolean;
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition active:translate-y-px ${
        active
          ? "border-ink bg-ink text-page"
          : "border-linestrong bg-surface text-ink hover:border-ink"
      }`}
    >
      {children}
    </button>
  );
}

/** Flat receipt illustration in design tokens, for empty states. */
export function ReceiptIllustration({ size = 56 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M14 4h36v52l-4.5-3.5L41 56l-4.5-3.5L32 56l-4.5-3.5L23 56l-4.5-3.5L14 56Z"
        fill="var(--surface-2)"
        stroke="var(--ink)"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <rect x="21" y="14" width="22" height="5" rx="2.5" fill="#FFB400" />
      <rect x="21" y="25" width="16" height="4" rx="2" fill="var(--muted)" opacity="0.55" />
      <rect x="21" y="34" width="19" height="4" rx="2" fill="var(--muted)" opacity="0.55" />
      <circle cx="43" cy="44" r="6" fill="#5FD3B0" stroke="var(--ink)" strokeWidth="2" />
      <path d="M40.5 44l2 2 3.5-4" fill="none" stroke="#14213D" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function EmptyState({ line, action }: { line: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-4 py-10">
      <p className="max-w-[42ch] text-[17px] leading-relaxed text-muted">{line}</p>
      {action}
    </div>
  );
}
