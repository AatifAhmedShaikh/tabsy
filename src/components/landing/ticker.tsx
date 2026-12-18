"use client";

const ROWS = [
  { emoji: "🏠", label: "November rent", amount: "₹32,000", color: "#5FD3B0", who: "Riya paid" },
  { emoji: "🍛", label: "Biryani night", amount: "₹1,450", color: "#FF6B57", who: "You paid" },
  { emoji: "🚕", label: "Cab to the airport", amount: "₹620", color: "#6EC3FF", who: "Kabir paid" },
  { emoji: "💡", label: "Wi-Fi recharge", amount: "₹999", color: "#FFB400", who: "Meera paid" },
  { emoji: "🏖️", label: "Goa villa, 2 nights", amount: "₹18,500", color: "#FF7A9E", who: "Aman paid" },
  { emoji: "🛒", label: "BigBasket run", amount: "₹1,840", color: "#C6E34B", who: "You paid" },
  { emoji: "☕", label: "Chai and bun maska", amount: "₹340", color: "#FF8A3D", who: "Sana paid" },
  { emoji: "🎟️", label: "Movie tickets × 4", amount: "₹1,196", color: "#B79CFF", who: "Riya paid" },
  { emoji: "⛽", label: "Petrol, Lonavala run", amount: "₹2,100", color: "#6EC3FF", who: "Kabir paid" },
  { emoji: "🧹", label: "Maid, October", amount: "₹4,500", color: "#5FD3B0", who: "Meera paid" },
];

function TickerRow({ ariaHidden = false }: { ariaHidden?: boolean }) {
  return (
    <div className="flex shrink-0 items-stretch gap-3 pr-3" aria-hidden={ariaHidden || undefined}>
      {ROWS.map((row) => (
        <div
          key={row.label}
          className="flex w-[230px] shrink-0 items-center gap-3 rounded-[18px] border border-line bg-surface px-4 py-3"
        >
          <span
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg"
            style={{ background: row.color }}
            aria-hidden="true"
          >
            {row.emoji}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-ink">{row.label}</span>
            <span className="block text-[13px] text-muted">
              {row.who} · <span className="amount font-semibold text-ink">{row.amount}</span>
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}

export function ExpenseTicker() {
  return (
    <div className="relative -mx-5 overflow-hidden py-2 sm:-mx-8" aria-label="Examples of shared expenses">
      <style>{`
        @keyframes tabsy-ticker { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        .tabsy-ticker-track { animation: tabsy-ticker 42s linear infinite; }
        .tabsy-ticker-track:hover { animation-play-state: paused; }
        @media (prefers-reduced-motion: reduce) { .tabsy-ticker-track { animation: none; } }
      `}</style>
      <div className="tabsy-ticker-track flex w-max">
        <TickerRow />
        <TickerRow ariaHidden />
      </div>
    </div>
  );
}
