"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Crown, Download, Ghost, Landmark, Share2, Sparkles, Timer } from "lucide-react";
import { useTabsy } from "@/lib/store";
import { haptic } from "@/lib/haptics";
import { groupSuperlatives, type Superlative } from "@/lib/recap";
import { formatMoney } from "@/lib/money/format";
import type { Group } from "@/lib/types";

const ICONS: Record<Superlative["key"], typeof Crown> = {
  bank: Landmark,
  ghost: Ghost,
  fastest_settler: Timer,
  biggest_expense: Sparkles,
  most_generous: Crown,
};

/** Group superlatives — the banter layer over the ledger. */
export function SuperlativesList({ group }: { group: Group }) {
  const store = useTabsy();
  const superlatives = useMemo(
    () =>
      groupSuperlatives(
        group,
        store.state.expenses,
        store.state.settlements,
      ),
    [group, store.state.expenses, store.state.settlements],
  );
  if (superlatives.length === 0) return null;
  return (
    <section aria-label="Group superlatives" className="mt-9">
      <h2 className="font-display text-xl font-bold">Group superlatives</h2>
      <ul className="mt-2 divide-y divide-line">
        {superlatives.map((s) => {
          const Icon = ICONS[s.key];
          return (
            <li key={s.key} className="flex items-center gap-3.5 py-3.5">
              <span
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                style={{ background: group.color }}
                aria-hidden="true"
              >
                <Icon size={20} strokeWidth={1.75} className="text-navy" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {s.title}: {s.memberName}
                </span>
                <span className="block text-[13px] text-muted">{s.detail}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Render the recap card to a PNG on a hand-rolled canvas (1080×1350,
 * story-friendly), in the group colour with Tabsy branding.
 */
export function renderRecapCard(
  group: Group,
  totalMinor: number,
  expenseCount: number,
  superlatives: Superlative[],
  allSquare: boolean,
): Promise<Blob | null> {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.resolve(null);

  const navy = "#14213D";
  ctx.fillStyle = group.color;
  ctx.fillRect(0, 0, W, H);

  // Split-circle logo mark.
  ctx.beginPath();
  ctx.arc(96, 104, 34, -Math.PI / 2, Math.PI / 2);
  ctx.fillStyle = "#FFB400";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(96, 104, 34, Math.PI / 2, Math.PI * 1.5);
  ctx.fillStyle = navy;
  ctx.fill();
  ctx.fillStyle = navy;
  ctx.font = "800 44px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText("tabsy", 148, 108);

  ctx.font = "800 76px system-ui, sans-serif";
  const title = `${group.emoji} ${group.name}`;
  ctx.fillText(title.slice(0, 26), 72, 250);

  ctx.font = "600 34px system-ui, sans-serif";
  ctx.globalAlpha = 0.85;
  ctx.fillText(allSquare ? "All square. Sab barabar." : "The story so far", 72, 322);
  ctx.globalAlpha = 1;

  ctx.font = "800 118px system-ui, sans-serif";
  ctx.fillText(formatMoney(totalMinor, group.currency), 72, 448);
  ctx.font = "600 36px system-ui, sans-serif";
  ctx.globalAlpha = 0.85;
  ctx.fillText(
    `across ${group.members.length} people · ${expenseCount} expenses`,
    72,
    532,
  );
  ctx.globalAlpha = 1;

  let y = 660;
  for (const s of superlatives.slice(0, 5)) {
    ctx.font = "700 40px system-ui, sans-serif";
    ctx.fillText(`${s.title}: ${s.memberName}`.slice(0, 40), 72, y);
    ctx.font = "500 32px system-ui, sans-serif";
    ctx.globalAlpha = 0.85;
    ctx.fillText(s.detail.slice(0, 52), 72, y + 48);
    ctx.globalAlpha = 1;
    y += 122;
  }

  ctx.font = "700 34px system-ui, sans-serif";
  ctx.fillText("Split the spend. Keep the friendship.", 72, H - 84);

  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

/** Share/download buttons for the recap card. */
export function RecapShareButtons({
  group,
  totalMinor,
  expenseCount,
  allSquare,
}: {
  group: Group;
  totalMinor: number;
  expenseCount: number;
  allSquare: boolean;
}) {
  const store = useTabsy();
  const [busy, setBusy] = useState(false);
  const superlatives = useMemo(
    () => groupSuperlatives(group, store.state.expenses, store.state.settlements),
    [group, store.state.expenses, store.state.settlements],
  );

  async function makeFile(): Promise<File | null> {
    const blob = await renderRecapCard(
      group,
      totalMinor,
      expenseCount,
      superlatives,
      allSquare,
    );
    if (!blob) return null;
    return new File([blob], `${group.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-tabsy-recap.png`, {
      type: "image/png",
    });
  }

  async function share() {
    setBusy(true);
    try {
      const file = await makeFile();
      if (!file) throw new Error("Could not draw the card.");
      const nav = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };
      if (nav.canShare?.({ files: [file] })) {
        await nav.share({
          files: [file],
          title: `${group.name} on Tabsy`,
          text: `${group.name}: ${formatMoney(totalMinor, group.currency)} across ${group.members.length} people. ${allSquare ? "All square." : ""} Tracked on Tabsy.`,
        });
        haptic("success");
      } else {
        download(file);
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      haptic("error");
      toast.error("Could not share the recap", {
        description: "Try the download button instead.",
      });
    } finally {
      setBusy(false);
    }
  }

  function download(file: File) {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    haptic("success");
    toast.success("Recap card downloaded");
  }

  return (
    <div className="grid grid-cols-2 gap-3">
      <button
        type="button"
        disabled={busy}
        onClick={() => void share()}
        className="flex h-[52px] items-center justify-center gap-2 rounded-[14px] bg-mango font-semibold text-navy transition active:translate-y-px disabled:opacity-40"
      >
        <Share2 size={19} strokeWidth={1.75} />
        {busy ? "Drawing…" : "Share recap"}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const file = await makeFile();
            if (file) download(file);
          } finally {
            setBusy(false);
          }
        }}
        className="flex h-[52px] items-center justify-center gap-2 rounded-[14px] border-[1.5px] border-ink font-semibold transition active:translate-y-px disabled:opacity-40"
      >
        <Download size={19} strokeWidth={1.75} /> Download PNG
      </button>
    </div>
  );
}
