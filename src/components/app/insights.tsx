"use client";

import { useMemo, useState } from "react";
import { spendByCategory, spendByMember, spendOverTime } from "@/lib/insights";
import { formatMoney } from "@/lib/money/format";
import { categoryEmoji, type Expense, type Group } from "@/lib/types";
import { Chip } from "@/components/primitives";

const PALETTE = [
  "#FFB400", "#FF6B57", "#FF7A9E", "#FF8A3D",
  "#C6E34B", "#5FD3B0", "#6EC3FF", "#B79CFF",
];

/**
 * Group insights: spend by category, by member, over time.
 * Hand-rolled SVG/divs in the group palette — no chart library.
 * Free, like everything else in Tabsy.
 */
export function GroupInsights({
  group,
  expenses,
}: {
  group: Group;
  expenses: Expense[];
}) {
  const [bucket, setBucket] = useState<"day" | "week" | "month">("week");
  const [selectedBar, setSelectedBar] = useState<string | null>(null);
  const categories = useMemo(() => spendByCategory(expenses), [expenses]);
  const members = useMemo(() => spendByMember(group, expenses), [group, expenses]);
  const overTime = useMemo(
    () => spendOverTime(expenses, bucket),
    [expenses, bucket],
  );

  if (expenses.length === 0) {
    return (
      <p className="mt-2 leading-relaxed text-muted">
        Insights appear once this group has expenses — where the money
        went, who fronted it, and how spending moved over time.
      </p>
    );
  }

  const total = categories.reduce((sum, c) => sum + c.amountMinor, 0);
  const maxMemberPaid = Math.max(1, ...members.map((m) => m.paidMinor));
  const maxBucket = Math.max(1, ...overTime.map((b) => b.amountMinor));

  // Donut geometry: stroke-dasharray segments on a circle.
  const R = 52;
  const CIRC = 2 * Math.PI * R;
  const segments = categories.map((c, i) => {
    const fraction = total > 0 ? c.amountMinor / total : 0;
    const before =
      total > 0
        ? categories
            .slice(0, i)
            .reduce((sum, prev) => sum + prev.amountMinor, 0) / total
        : 0;
    return {
      ...c,
      color: PALETTE[i % PALETTE.length],
      dash: `${Math.max(0, fraction * CIRC - 2)} ${CIRC}`,
      dashOffset: -before * CIRC,
    };
  });

  return (
    <div className="space-y-9">
      <section aria-label="Spend by category">
        <h3 className="font-display text-lg font-bold">Where it went</h3>
        <div className="mt-3 flex items-center gap-5">
          <svg
            width="132"
            height="132"
            viewBox="0 0 132 132"
            role="img"
            aria-label={`Total ${formatMoney(total, group.currency)} split by category`}
            className="shrink-0"
          >
            <circle cx="66" cy="66" r={R} fill="none" strokeWidth="18" className="stroke-surface2" />
            {segments.map((seg) => (
              <circle
                key={seg.category}
                cx="66"
                cy="66"
                r={R}
                fill="none"
                stroke={seg.color}
                strokeWidth="18"
                strokeDasharray={seg.dash}
                strokeDashoffset={seg.dashOffset}
                transform="rotate(-90 66 66)"
              />
            ))}
            <text
              x="66"
              y="62"
              textAnchor="middle"
              className="fill-ink font-display text-[15px] font-extrabold"
            >
              {formatMoney(total, group.currency)}
            </text>
            <text x="66" y="80" textAnchor="middle" className="fill-muted text-[11px]">
              total spent
            </text>
          </svg>
          <ul className="min-w-0 flex-1 space-y-2">
            {segments.map((seg) => (
              <li key={seg.category} className="flex items-center gap-2.5 text-sm">
                <span
                  className="h-3 w-3 shrink-0 rounded-[4px]"
                  style={{ background: seg.color }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {categoryEmoji(seg.category)} {seg.category}
                </span>
                <span className="amount font-semibold">
                  {formatMoney(seg.amountMinor, group.currency)}
                </span>
                <span className="w-11 shrink-0 text-right text-muted">
                  {(seg.shareBps / 100).toFixed(seg.shareBps % 100 === 0 ? 0 : 1)}%
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-label="Spend by member">
        <h3 className="font-display text-lg font-bold">Who fronted it</h3>
        <ul className="mt-3 space-y-3">
          {members.map((m) => (
            <li key={m.memberId}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate font-medium">{m.name}</span>
                <span className="amount shrink-0 font-semibold">
                  paid {formatMoney(m.paidMinor, group.currency)}
                  <span className="font-normal text-muted">
                    {" "}· share {formatMoney(m.shareMinor, group.currency)}
                  </span>
                </span>
              </div>
              <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-surface2">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.max(m.paidMinor > 0 ? 3 : 0, (m.paidMinor / maxMemberPaid) * 100)}%`,
                    background: group.color,
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Spend over time">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-lg font-bold">Over time</h3>
          <div className="flex gap-2" role="group" aria-label="Time bucket">
            {(["day", "week", "month"] as const).map((b) => (
              <Chip key={b} active={bucket === b} onClick={() => { setBucket(b); setSelectedBar(null); }}>
                {b === "day" ? "Daily" : b === "week" ? "Weekly" : "Monthly"}
              </Chip>
            ))}
          </div>
        </div>
        {overTime.length === 0 ? (
          <p className="mt-2 text-muted">No dated expenses yet.</p>
        ) : (
          <div className="mt-4">
            <svg
              viewBox={`0 0 ${Math.max(overTime.length * 44, 220)} 150`}
              className="w-full"
              role="img"
              aria-label={`Spending per ${bucket}, highest ${formatMoney(maxBucket, group.currency)}`}
            >
              {overTime.map((b, i) => {
                const h = Math.max(3, (b.amountMinor / maxBucket) * 104);
                const selected = selectedBar === b.startDate;
                return (
                  <g
                    key={b.startDate}
                    onClick={() => setSelectedBar(selected ? null : b.startDate)}
                    className="cursor-pointer"
                    role="button"
                    aria-label={`${b.label}: ${formatMoney(b.amountMinor, group.currency)}`}
                  >
                    {/* Fat invisible hit area so bars tap well on touch. */}
                    <rect x={i * 44} y="0" width="44" height="118" fill="transparent" />
                    <rect
                      x={i * 44 + 7}
                      y={118 - h}
                      width="30"
                      height={h}
                      rx="6"
                      fill={group.color}
                      opacity={selectedBar && !selected ? 0.45 : 1}
                      stroke={selected ? "currentColor" : "none"}
                      strokeWidth={selected ? 2 : 0}
                    >
                      <title>
                        {b.label}: {formatMoney(b.amountMinor, group.currency)}
                      </title>
                    </rect>
                    <text
                      x={i * 44 + 22}
                      y="136"
                      textAnchor="middle"
                      className="fill-muted text-[10px]"
                    >
                      {bucket === "month"
                        ? b.startDate.slice(2, 7)
                        : b.startDate.slice(5)}
                    </text>
                  </g>
                );
              })}
            </svg>
            <p className="mt-1 text-[13px] text-muted" role="status">
              {(() => {
                const sel = overTime.find((b) => b.startDate === selectedBar);
                return sel
                  ? `${sel.label}: ${formatMoney(sel.amountMinor, group.currency)}`
                  : `Highest ${bucket}: ${formatMoney(maxBucket, group.currency)}. Tap a bar for its exact total.`;
              })()}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
