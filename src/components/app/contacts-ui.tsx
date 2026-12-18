"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ContactRound, ClipboardPaste, Plus, Search, X } from "lucide-react";
import { Sheet, PrimaryButton, inputClass } from "@/components/primitives";
import { haptic } from "@/lib/haptics";
import {
  contactKey,
  contactPickerSupported,
  mergeContacts,
  parsePastedContacts,
  pickContacts,
  readContacts,
  sortContacts,
  type SyncedContact,
} from "@/lib/contacts";

/** Live view of synced contacts; refreshes after any sync action. */
export function useContacts(): [SyncedContact[], () => void] {
  const [contacts, setContacts] = useState<SyncedContact[]>([]);
  const refresh = () => setContacts(sortContacts(readContacts()));
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
  }, []);
  return [contacts, refresh];
}

/**
 * "Sync contacts" — system picker where the browser offers one
 * (Android Chrome), paste-a-list everywhere else (iOS Safari has no
 * Contact Picker API). Honest copy per platform; only what the user
 * picks or pastes is stored, and only on this device.
 */
export function SyncContactsButton({
  onSynced,
  className = "",
}: {
  onSynced?: () => void;
  className?: string;
}) {
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const picker = contactPickerSupported();

  async function sync() {
    haptic("select");
    if (picker) {
      const picked = await pickContacts();
      if (!picked) return; // cancelled
      if (picked.length === 0) {
        toast("No contacts picked", { description: "Pick at least one person to add them here." });
        return;
      }
      const { added } = mergeContacts(picked, "picker");
      haptic("success");
      toast.success(
        added > 0
          ? `${added} ${added === 1 ? "contact" : "contacts"} synced`
          : "Already synced",
        { description: "Stored on this device only, ready to add to groups in one tap." },
      );
      onSynced?.();
      return;
    }
    setPasteOpen(true);
  }

  function importPaste() {
    const parsed = parsePastedContacts(pasteText);
    if (parsed.length === 0) {
      haptic("error");
      toast.error("No names found", {
        description: "Paste names separated by commas or new lines, like “Priya, Kabir, Meera”.",
      });
      return;
    }
    const { added } = mergeContacts(parsed, "paste");
    haptic("success");
    toast.success(
      added > 0 ? `${added} ${added === 1 ? "contact" : "contacts"} added` : "Already added",
      { description: "Stored on this device only." },
    );
    setPasteText("");
    setPasteOpen(false);
    onSynced?.();
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void sync()}
        className={`inline-flex h-11 items-center gap-2 rounded-full border-[1.5px] border-ink px-4 font-semibold transition active:translate-y-px ${className}`}
      >
        <ContactRound size={18} strokeWidth={1.75} />
        Sync contacts
      </button>
      <Sheet open={pasteOpen} onClose={() => setPasteOpen(false)} title="Add contacts">
        <div className="space-y-4">
          <p className="leading-relaxed text-muted">
            This browser can&rsquo;t open your address book (iPhones
            don&rsquo;t allow websites to), so paste a list instead —
            names separated by commas or new lines. Add a phone number
            after a name if you want one-tap WhatsApp reminders. Contacts
            are stored only on this device, never uploaded.
          </p>
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={6}
            placeholder={"Priya Sharma 98765 43210\nKabir, Meera, Arjun"}
            aria-label="Paste contact names"
            className={`${inputClass} h-auto py-3`}
          />
          <PrimaryButton className="w-full" onClick={importPaste} disabled={!pasteText.trim()}>
            <ClipboardPaste size={18} strokeWidth={1.75} /> Add these contacts
          </PrimaryButton>
        </div>
      </Sheet>
    </>
  );
}

/**
 * One-tap suggestions from synced contacts + people already in your
 * other groups, filtered by the current search text. Recently added
 * people come first.
 */
export function ContactSuggestions({
  query,
  excludeNames,
  groupPeopleNames,
  onPick,
}: {
  query: string;
  excludeNames: string[];
  /** Names of people in the user's other groups (suggested even unsynced). */
  groupPeopleNames: string[];
  onPick: (name: string) => void;
}) {
  const [contacts, refresh] = useContacts();
  const excluded = new Set(excludeNames.map(contactKey));
  const q = contactKey(query);
  const fromContacts = contacts
    .filter((c) => !excluded.has(c.key) && (!q || c.key.includes(q)))
    .map((c) => ({ name: c.name, phone: c.phone, synced: true }));
  const seen = new Set(fromContacts.map((c) => contactKey(c.name)));
  const fromGroups = groupPeopleNames
    .filter((n) => {
      const k = contactKey(n);
      return !excluded.has(k) && !seen.has(k) && (!q || k.includes(q));
    })
    .map((name) => ({ name, phone: undefined as string | undefined, synced: false }));
  const suggestions = [...fromContacts, ...fromGroups].slice(0, 8);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        {suggestions.map((s) => (
          <button
            key={contactKey(s.name)}
            type="button"
            onClick={() => {
              haptic("select");
              onPick(s.name);
            }}
            className="inline-flex h-11 items-center gap-1.5 rounded-full bg-surface2 px-4 font-medium transition active:translate-y-px"
          >
            <Plus size={15} strokeWidth={2} />
            {s.name}
            {s.phone && <span className="text-[12px] text-muted">WhatsApp</span>}
          </button>
        ))}
        <SyncContactsButton onSynced={refresh} />
      </div>
      {suggestions.length === 0 && contacts.length === 0 && (
        <p className="mt-2 flex items-center gap-1.5 text-[13px] text-muted">
          <Search size={14} strokeWidth={1.75} />
          Sync contacts once and friends become one tap here — no typing
          names every time.
        </p>
      )}
    </div>
  );
}

export function RemoveContactButton({
  contact,
  onRemoved,
}: {
  contact: SyncedContact;
  onRemoved: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`Remove synced contact ${contact.name}`}
      onClick={() => {
        haptic("tap");
        onRemoved();
      }}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-surface2 hover:text-ink"
    >
      <X size={17} strokeWidth={1.75} />
    </button>
  );
}
