"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Sheet, inputClass } from "@/components/primitives";
import { useTabsy } from "@/lib/store";
import { searchExpenses } from "@/lib/search";
import { formatMoney } from "@/lib/money/format";
import { categoryEmoji, type Group } from "@/lib/types";

/**
 * Global expense search across every group: description, person,
 * group, category or amount. Free — search is not a paywall feature
 * here.
 */
export function ExpenseSearchSheet({
  open,
  onClose,
  onOpenGroup,
}: {
  open: boolean;
  onClose: () => void;
  onOpenGroup: (group: Group) => void;
}) {
  const store = useTabsy();
  const [query, setQuery] = useState("");
  const hits = useMemo(
    () =>
      query.trim()
        ? searchExpenses(store.state.groups, store.state.expenses, query, 30)
        : [],
    [query, store.state.groups, store.state.expenses],
  );

  return (
    <Sheet open={open} onClose={onClose} title="Search expenses">
      <div className="space-y-4">
        <div className="relative">
          <Search
            size={18}
            strokeWidth={1.75}
            className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Try “biryani”, “Priya”, “450” or “Goa”"
            aria-label="Search expenses"
            autoFocus
            className={`${inputClass} pl-11`}
          />
        </div>
        {!query.trim() && (
          <p className="text-sm leading-relaxed text-muted">
            Search every group at once — by what it was, who paid, who was
            in it, the group, or the amount.
          </p>
        )}
        {query.trim() && hits.length === 0 && (
          <p className="text-muted">
            Nothing matches &ldquo;{query.trim()}&rdquo; in any group.
          </p>
        )}
        {hits.length > 0 && (
          <ul className="divide-y divide-line">
            {hits.map(({ expense, group, payerName }) => (
              <li key={expense.id}>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenGroup(group);
                  }}
                  className="flex w-full items-center gap-3.5 py-3.5 text-left"
                >
                  <span
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-[19px]"
                    style={{ background: group.color }}
                    aria-hidden="true"
                  >
                    {categoryEmoji(expense.category)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {expense.description}
                    </span>
                    <span className="block truncate text-[13px] text-muted">
                      {group.emoji} {group.name} · {payerName} paid ·{" "}
                      {new Date(`${expense.date}T00:00:00`).toLocaleDateString(
                        "en-IN",
                        { day: "numeric", month: "short", year: "numeric" },
                      )}
                    </span>
                  </span>
                  <span className="amount shrink-0 font-bold">
                    {formatMoney(expense.amountMinor, group.currency)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  );
}
