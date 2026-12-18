"use client";

import { useMemo, useState } from "react";
import { MessageCircle, Plus, Search, Users } from "lucide-react";
import { Avatar, Sheet, inputClass } from "@/components/primitives";
import { useTabsy } from "@/lib/store";
import { haptic } from "@/lib/haptics";
import { formatMoney } from "@/lib/money/format";
import { aggregatePeople, type Person } from "@/lib/people";
import { contactKey, removeContact } from "@/lib/contacts";
import { RemoveContactButton, SyncContactsButton, useContacts } from "./contacts-ui";
import { NettingView } from "./netting-view";
import type { Group } from "@/lib/types";

/**
 * People tab: everyone across your groups, what they owe you (or you
 * them) in total, plus synced contacts ready to add in one tap.
 */
export function PeopleView({
  onOpenGroup,
  onQuickAdd,
  onCreateGroup,
}: {
  onOpenGroup: (group: Group) => void;
  onQuickAdd: (group: Group) => void;
  onCreateGroup: () => void;
}) {
  const store = useTabsy();
  const { state } = store;
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Person | null>(null);
  const [contacts, refreshContacts] = useContacts();

  const people = useMemo(
    () => aggregatePeople(state.groups, state.expenses, state.settlements, store.balancesFor),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.groups, state.expenses, state.settlements],
  );
  const q = contactKey(query);
  const visiblePeople = people.filter((p) => !q || p.key.includes(q));
  const peopleKeys = new Set(people.map((p) => p.key));
  const contactOnly = contacts.filter((c) => !peopleKeys.has(c.key) && (!q || c.key.includes(q)));
  const phoneFor = (person: Person) =>
    contacts.find((c) => c.key === person.key)?.phone;

  function netLines(person: Person): { text: string; tone: "owed" | "owe" | "square" }[] {
    const entries = [...person.netByCurrency.entries()].filter(([, net]) => net !== 0);
    if (entries.length === 0) return [{ text: "All square", tone: "square" }];
    return entries.map(([currency, net]) => ({
      text:
        net > 0
          ? `Owes you ${formatMoney(net, currency)}`
          : `You owe ${formatMoney(-net, currency)}`,
      tone: net > 0 ? ("owed" as const) : ("owe" as const),
    }));
  }

  const selectedFresh = selected
    ? (people.find((p) => p.key === selected.key) ?? selected)
    : null;

  return (
    <div className="mx-auto w-full max-w-[760px] px-5 pb-28 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-7 lg:pt-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[28px] font-extrabold tracking-tight">People</h1>
          <p className="mt-1 text-muted">
            Everyone you split with, and where you stand with each of them.
          </p>
        </div>
        <SyncContactsButton onSynced={refreshContacts} />
      </div>

      <div className="relative mt-5">
        <Search
          size={18}
          strokeWidth={1.75}
          className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted"
        />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search people"
          aria-label="Search people"
          className={`${inputClass} pl-11`}
        />
      </div>

      {people.length === 0 && contacts.length === 0 ? (
        <div className="mt-6 space-y-3">
          <div className="card rounded-[20px] px-5 py-6">
            <Users size={36} strokeWidth={1.5} aria-hidden="true" />
            <p className="mt-3 font-display text-[20px] font-bold">Your people will live here</p>
            <p className="mt-1.5 max-w-[52ch] leading-relaxed text-muted">
              Once you split with someone, they show up here with your
              total across every group — no opening three groups to work
              out where you stand with one friend. Sync your contacts and
              adding them to a group becomes one tap.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <SyncContactsButton onSynced={refreshContacts} />
              <button
                type="button"
                onClick={onCreateGroup}
                className="inline-flex h-11 items-center gap-1.5 rounded-full bg-mango px-5 font-semibold text-navy"
              >
                <Plus size={17} strokeWidth={2.25} /> Start a group
              </button>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-[20px] border border-dashed border-line px-5 py-5">
              <p className="font-semibold">Balances per person</p>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                &ldquo;Priya owes you ₹1,240 across 2 groups&rdquo; — totals
                per currency, never mixed together.
              </p>
            </div>
            <div className="rounded-[20px] border border-dashed border-line px-5 py-5">
              <p className="font-semibold">Remind in one tap</p>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Synced contacts carry their number, so a WhatsApp reminder
                with the amount written is one tap away.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <>
          {visiblePeople.length > 0 && (
            <ul className="mt-4 divide-y divide-line">
              {visiblePeople.map((person) => (
                <li key={person.key}>
                  <button
                    type="button"
                    onClick={() => {
                      haptic("tap");
                      setSelected(person);
                    }}
                    className="flex w-full items-center gap-3.5 py-3.5 text-left"
                  >
                    <Avatar
                      member={{ id: person.key, name: person.name, placeholder: person.placeholder }}
                      size={44}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{person.name}</span>
                      <span className="block text-[13px] text-muted">
                        {person.groups.length}{" "}
                        {person.groups.length === 1 ? "group" : "groups"}
                        {person.placeholder ? " · not on Tabsy yet" : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      {netLines(person).map((line) => (
                        <span
                          key={line.text}
                          className={`amount block text-[15px] font-bold ${
                            line.tone === "owed"
                              ? "text-owed"
                              : line.tone === "owe"
                                ? "text-owe"
                                : "text-muted"
                          }`}
                        >
                          {line.text}
                        </span>
                      ))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {contactOnly.length > 0 && (
            <>
              <h2 className="mt-9 font-display text-xl font-bold">Synced contacts</h2>
              <p className="mt-1 text-sm text-muted">
                On this device only. Add them to any group in one tap when
                you create it or add someone by name.
              </p>
              <ul className="mt-2 divide-y divide-line">
                {contactOnly.map((contact) => (
                  <li key={contact.key} className="flex items-center gap-3.5 py-2.5">
                    <Avatar member={{ id: contact.key, name: contact.name, placeholder: true }} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{contact.name}</span>
                      <span className="block text-[13px] text-muted">
                        {contact.phone ? "WhatsApp reminders ready" : "No number saved"}
                      </span>
                    </span>
                    <RemoveContactButton
                      contact={contact}
                      onRemoved={() => {
                        removeContact(contact.key);
                        refreshContacts();
                      }}
                    />
                  </li>
                ))}
              </ul>
            </>
          )}

          {visiblePeople.length === 0 && contactOnly.length === 0 && (
            <p className="mt-8 text-muted">
              Nobody matches &ldquo;{query}&rdquo;. Sync contacts or add
              them by name inside a group.
            </p>
          )}
        </>
      )}

      <Sheet
        open={selectedFresh !== null}
        onClose={() => setSelected(null)}
        title={selectedFresh?.name ?? "Person"}
      >
        {selectedFresh && (
          <div className="space-y-4">
            <div className="flex items-center gap-3.5">
              <Avatar
                member={{ id: selectedFresh.key, name: selectedFresh.name, placeholder: selectedFresh.placeholder }}
                size={52}
              />
              <div>
                {netLines(selectedFresh).map((line) => (
                  <p
                    key={line.text}
                    className={`amount text-[19px] font-extrabold leading-snug ${
                      line.tone === "owed" ? "text-owed" : line.tone === "owe" ? "text-owe" : "text-muted"
                    }`}
                  >
                    {line.text}
                  </p>
                ))}
                <p className="text-sm text-muted">
                  {selectedFresh.placeholder
                    ? "Added by name — not on Tabsy yet"
                    : "On Tabsy"}
                </p>
              </div>
            </div>

            <NettingView key={selectedFresh.key} person={selectedFresh} />

            <div>
              <p className="mb-1 text-sm font-medium text-muted">Groups you share</p>
              <ul className="divide-y divide-line">
                {selectedFresh.groups.map(({ group, netVsYouMinor }) => (
                  <li key={group.id} className="flex items-center gap-3 py-3">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] text-[18px]"
                      style={{ background: group.color }}
                      aria-hidden="true"
                    >
                      {group.emoji}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{group.name}</span>
                      <span className="block text-[13px] text-muted">
                        {netVsYouMinor > 0
                          ? `Owes you ${formatMoney(netVsYouMinor, group.currency)} here`
                          : netVsYouMinor < 0
                            ? `You owe ${formatMoney(-netVsYouMinor, group.currency)} here`
                            : "Square here"}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(null);
                        onQuickAdd(group);
                      }}
                      className="inline-flex h-11 shrink-0 items-center gap-1 rounded-full bg-surface2 px-3.5 text-sm font-semibold"
                    >
                      <Plus size={15} strokeWidth={2.25} /> Expense
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(null);
                        onOpenGroup(group);
                      }}
                      className="inline-flex h-11 shrink-0 items-center rounded-full border-[1.5px] border-ink px-4 text-sm font-semibold"
                    >
                      Open
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            {(() => {
              const owed = [...selectedFresh.netByCurrency.entries()].filter(([, net]) => net > 0);
              if (owed.length === 0) return null;
              const phone = phoneFor(selectedFresh);
              const amounts = owed
                .map(([currency, net]) => formatMoney(net, currency))
                .join(" and ");
              const text = `Hey ${selectedFresh.name}, you owe ${amounts} across our Tabsy groups. You can pay and mark it here: ${typeof window !== "undefined" ? window.location.origin : ""}/app`;
              return (
                <a
                  href={`https://wa.me/${phone ?? ""}?text=${encodeURIComponent(text)}`}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => haptic("select")}
                  className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-mango font-semibold text-navy transition active:translate-y-px"
                >
                  <MessageCircle size={19} strokeWidth={1.75} />
                  Remind {selectedFresh.name.split(" ")[0]} on WhatsApp
                </a>
              );
            })()}
            <p className="text-[13px] leading-relaxed text-muted">
              Settling happens inside each group, so every group&rsquo;s
              books stay exact — open a group and tap Settle up.
            </p>
          </div>
        )}
      </Sheet>
    </div>
  );
}
