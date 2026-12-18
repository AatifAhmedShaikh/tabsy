"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Sheet, PrimaryButton, Chip, inputClass } from "@/components/primitives";
import { useTabsy } from "@/lib/store";
import { haptic } from "@/lib/haptics";
import { friendlyErrorMessage } from "@/lib/cloud";
import type { Group, Member } from "@/lib/types";

type Scope = "all" | "since" | "none";

/**
 * Re-split on join: include a member in past equal-split expenses they
 * were not part of. Exact/percentage/shares expenses are never
 * rewritten — they are counted and reported as skipped.
 */
export function ResplitSheet({
  group,
  member,
  open,
  onClose,
}: {
  group: Group;
  member: Member | null;
  open: boolean;
  onClose: () => void;
}) {
  const store = useTabsy();
  const [scope, setScope] = useState<Scope>("all");
  const [since, setSince] = useState("");
  const [busy, setBusy] = useState(false);

  const preview = useMemo(() => {
    if (!member) return { resplit: 0, skipped: 0 };
    const sinceDate = scope === "since" ? since : null;
    let resplit = 0;
    let skipped = 0;
    for (const e of store.state.expenses) {
      if (e.groupId !== group.id || e.deletedAt) continue;
      if (sinceDate && e.date < sinceDate) continue;
      if (e.splits.some((sp) => sp.memberId === member.id)) continue;
      if (e.splitMethod === "equal") resplit += 1;
      else skipped += 1;
    }
    return { resplit, skipped };
  }, [member, scope, since, store.state.expenses, group.id]);

  if (!member) return null;

  async function run() {
    if (!member || scope === "none") {
      onClose();
      return;
    }
    setBusy(true);
    try {
      const result = await store.resplitMember(
        group.id,
        member.id,
        scope === "since" ? since || null : null,
      );
      haptic("success");
      toast.success(
        result.resplit > 0
          ? `${member.name} is now in ${result.resplit} past ${result.resplit === 1 ? "expense" : "expenses"}`
          : "Nothing to re-split",
        {
          description:
            result.skipped > 0
              ? `${result.skipped} exact/percentage/shares ${result.skipped === 1 ? "expense was" : "expenses were"} left untouched. Balances updated.`
              : "Balances updated.",
        },
      );
      onClose();
    } catch (e) {
      haptic("error");
      toast.error("Re-split did not go through", {
        description: friendlyErrorMessage(e, "Check your connection and try again."),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={`Include ${member.name} in past expenses?`}>
      <div className="space-y-4">
        <p className="leading-relaxed text-muted">
          Equal-split expenses from before {member.name} joined can be
          re-divided to include them. Exact, percentage and shares splits
          are never rewritten.
        </p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Re-split scope">
          <Chip active={scope === "all"} onClick={() => setScope("all")}>
            All past expenses
          </Chip>
          <Chip active={scope === "since"} onClick={() => setScope("since")}>
            Since a date
          </Chip>
          <Chip active={scope === "none"} onClick={() => setScope("none")}>
            Don&rsquo;t include
          </Chip>
        </div>
        {scope === "since" && (
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-muted">
              Include expenses on or after
            </span>
            <input
              type="date"
              value={since}
              onChange={(e) => setSince(e.target.value)}
              className={inputClass}
            />
          </label>
        )}
        {scope !== "none" && (
          <p className="rounded-[12px] bg-surface2 px-4 py-3 text-sm leading-relaxed">
            {preview.resplit} equal-split{" "}
            {preview.resplit === 1 ? "expense" : "expenses"} will be
            re-divided
            {preview.skipped > 0
              ? `; ${preview.skipped} exact/percentage/shares ${preview.skipped === 1 ? "expense stays" : "expenses stay"} as entered`
              : ""}
            . Everyone&rsquo;s balance updates immediately.
          </p>
        )}
        <PrimaryButton
          className="w-full"
          disabled={busy || (scope === "since" && !since) || (scope !== "none" && preview.resplit === 0)}
          onClick={() => void run()}
        >
          {busy
            ? "Re-splitting…"
            : scope === "none"
              ? "Keep past expenses as they are"
              : `Include ${member.name}`}
        </PrimaryButton>
      </div>
    </Sheet>
  );
}
