"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { GitMerge } from "lucide-react";
import { haptic } from "@/lib/haptics";
import { Avatar } from "@/components/primitives";
import { useTabsy } from "@/lib/store";
import { createClient } from "@/lib/supabase/client";
import { isActiveMember, type Group, type Member } from "@/lib/types";

/**
 * Owner-only duplicate fix, backed by the merge_members RPC (0001).
 *
 * The usual cause: someone was added by name (a placeholder), then joined
 * through the invite link as a brand-new member instead of claiming that
 * placeholder, so their history is split across two rows. Merging folds
 * the placeholder's expenses, splits and settlements into the account
 * member's row and deletes the placeholder. It cannot be undone, so the
 * flow is pick placeholder -> pick person -> explicit confirm.
 *
 * Renders nothing unless ALL of: cloud mode, the caller is the group
 * owner (checked against group_members.role; the RPC enforces it again
 * server-side), the group has an active placeholder, and it has an active
 * account member to merge into. Safe to drop into any group surface:
 *
 *   import { MergeMembersSection } from "./merge-members";
 *   <MergeMembersSection group={group} />
 *
 * Currently rendered at the foot of InviteSheet (create-group.tsx), since
 * duplicates are born from invites. A better long-term home is the group
 * menu / members section in group-view.tsx.
 */
export function MergeMembersSection({ group }: { group: Group }) {
  const { mode, refresh } = useTabsy();
  const [isOwner, setIsOwner] = useState(false);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [merging, setMerging] = useState(false);

  const placeholders = group.members.filter(
    (m) => m.placeholder && isActiveMember(m),
  );
  const targets = group.members.filter(
    (m) => !m.placeholder && isActiveMember(m),
  );

  useEffect(() => {
    if (mode !== "cloud") return;
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session) return;
        const { data } = await supabase
          .from("group_members")
          .select("role")
          .eq("group_id", group.id)
          .eq("user_id", session.user.id)
          .maybeSingle();
        if (!cancelled) setIsOwner(data?.role === "owner");
      } catch {
        // Owner check is a UI gate only; merge_members re-checks the role
        // server-side. On any failure, stay hidden rather than erroring.
        if (!cancelled) setIsOwner(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, group.id]);

  if (
    mode !== "cloud" ||
    !isOwner ||
    placeholders.length === 0 ||
    targets.length === 0
  ) {
    return null;
  }

  const source = placeholders.find((m) => m.id === sourceId) ?? null;
  const target = targets.find((m) => m.id === targetId) ?? null;

  async function merge() {
    if (!source || !target || merging) return;
    setMerging(true);
    try {
      const { error } = await createClient().rpc("merge_members", {
        p_source_member_id: source.id,
        p_target_member_id: target.id,
      });
      if (error) throw error;
      haptic("success");
      toast.success(`${source.name} merged into ${target.isYou ? "you" : target.name}`, {
        description: "Their history and balance now sit on one row.",
      });
      setSourceId(null);
      setTargetId(null);
      setConfirming(false);
      await refresh().catch(() => null);
    } catch (e) {
      haptic("error");
      toast.error("Could not merge", {
        description:
          e && typeof e === "object" && "message" in e
            ? String((e as { message: unknown }).message)
            : "Check your connection and try again.",
      });
    } finally {
      setMerging(false);
    }
  }

  function picker(
    label: string,
    members: Member[],
    selectedId: string | null,
    onPick: (id: string) => void,
    note: (m: Member) => string,
  ) {
    return (
      <div>
        <p className="mb-1.5 text-sm font-medium text-muted">{label}</p>
        <ul className="divide-y divide-line rounded-[14px] border border-line">
          {members.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                aria-pressed={selectedId === m.id}
                onClick={() => {
                  onPick(m.id);
                  setConfirming(false);
                }}
                className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition ${
                  selectedId === m.id ? "bg-surface2" : "hover:bg-surface2/60"
                }`}
              >
                <Avatar member={m} size={32} />
                <span className="flex-1 font-medium">
                  {m.isYou ? "You" : m.name}
                </span>
                <span className="text-[13px] text-muted">{note(m)}</span>
                <span
                  aria-hidden="true"
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] ${
                    selectedId === m.id
                      ? "border-ink bg-ink text-page"
                      : "border-linestrong text-transparent"
                  }`}
                >
                  <span className="block h-2 w-2 rounded-full bg-current" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <section aria-label="Merge a duplicate member" className="space-y-3 border-t border-line pt-4">
      <div>
        <p className="flex items-center gap-2 font-semibold">
          <GitMerge size={18} strokeWidth={1.75} aria-hidden="true" />
          Someone joined twice?
        </p>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          If a person was added by name and then joined as someone new,
          merge the name-only row into their account. Their expenses and
          balance move across. Only you, as owner, can do this.
        </p>
      </div>

      {picker(
        "Name-only row to fold in",
        placeholders,
        sourceId,
        setSourceId,
        () => "Not on Tabsy yet",
      )}
      {picker(
        "Merge into",
        targets,
        targetId,
        setTargetId,
        (m) => (m.isYou ? "Group owner" : "On Tabsy"),
      )}

      {source && target && !confirming && (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="flex h-12 w-full items-center justify-center rounded-[14px] border-[1.5px] border-ink font-semibold transition active:translate-y-px"
        >
          Merge {source.name} into {target.isYou ? "you" : target.name}
        </button>
      )}
      {source && target && confirming && (
        <div className="rounded-[14px] bg-owe/10 px-4 py-3.5">
          <p className="font-medium text-owe">
            Merge {source.name} into {target.isYou ? "you" : target.name}?
            This cannot be undone. {source.name}&rsquo;s expenses, splits and
            settlements move to {target.isYou ? "your" : `${target.name}'s`}{" "}
            row and the name-only row is deleted.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={merging}
              onClick={() => setConfirming(false)}
              className="flex h-11 items-center justify-center rounded-[12px] border-[1.5px] border-ink font-semibold disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={merging}
              onClick={() => void merge()}
              className="flex h-11 items-center justify-center rounded-[12px] bg-owe font-semibold text-white disabled:opacity-50"
            >
              {merging ? "Merging…" : "Yes, merge"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
