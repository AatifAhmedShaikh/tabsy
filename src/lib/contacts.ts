/**
 * Synced contacts — local-only by design (see docs/DECISIONS.md).
 *
 * Contacts enter Tabsy only through an explicit user action: the
 * Contact Picker (Android Chrome), a pasted list, or typing a name.
 * They are stored in this browser's localStorage and never uploaded:
 * phone numbers of people who never signed up for Tabsy do not belong
 * on our servers. The trade-off is that contacts do not sync across
 * the user's own devices in v1.
 */

export interface SyncedContact {
  /** Normalised name — the identity key across groups and contacts. */
  key: string;
  name: string;
  /** Digits only, with country code when known (for wa.me links). */
  phone?: string;
  source: "picker" | "paste" | "manual";
  addedAt: string;
  /** Last time this contact was added to a group; drives suggestion order. */
  lastUsedAt?: string;
}

const CONTACTS_KEY = "tabsy-contacts-v1";
const MAX_CONTACTS = 500;

export function contactKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * The existing name that collides with `candidate` under normalised
 * comparison ("  priya   sharma " vs "Priya Sharma"), or null. Two
 * different people who share a name stay distinct by adding a surname
 * initial — "Priya S" does not collide with "Priya".
 */
export function duplicateName(
  existing: Iterable<string>,
  candidate: string,
): string | null {
  const key = contactKey(candidate);
  if (!key) return null;
  for (const name of existing) {
    if (contactKey(name) === key) return name;
  }
  return null;
}

export function duplicateNameMessage(name: string): string {
  return `${name.trim()} is already in this group. If it's a different person with the same name, add a surname initial to tell them apart.`;
}

/** Digits only; a bare 10-digit Indian mobile gets the 91 country code. */
export function normalizePhone(raw: string): string | undefined {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return undefined;
}

export function readContacts(): SyncedContact[] {
  try {
    const raw = localStorage.getItem(CONTACTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c): c is SyncedContact =>
        typeof c === "object" &&
        c !== null &&
        typeof (c as SyncedContact).key === "string" &&
        typeof (c as SyncedContact).name === "string",
    );
  } catch {
    return [];
  }
}

function writeContacts(contacts: SyncedContact[]): void {
  try {
    localStorage.setItem(CONTACTS_KEY, JSON.stringify(contacts.slice(0, MAX_CONTACTS)));
  } catch {
    // storage unavailable; contacts simply do not persist
  }
}

/**
 * Merge new contacts into the stored list. Existing entries keep their
 * addedAt/lastUsedAt and gain a phone number if they lacked one.
 * Returns the merged list and how many were genuinely new.
 */
export function mergeContacts(
  incoming: { name: string; phone?: string }[],
  source: SyncedContact["source"],
): { contacts: SyncedContact[]; added: number } {
  const byKey = new Map(readContacts().map((c) => [c.key, c]));
  let added = 0;
  const now = new Date().toISOString();
  for (const item of incoming) {
    const name = item.name.trim().replace(/\s+/g, " ").slice(0, 60);
    if (!name) continue;
    const key = contactKey(name);
    const phone = item.phone ? normalizePhone(item.phone) : undefined;
    const existing = byKey.get(key);
    if (existing) {
      if (phone && !existing.phone) byKey.set(key, { ...existing, phone });
    } else {
      byKey.set(key, { key, name, phone, source, addedAt: now });
      added += 1;
    }
  }
  const contacts = [...byKey.values()];
  writeContacts(contacts);
  return { contacts, added };
}

/** Remember that a contact was just added to a group (suggestion order). */
export function markContactUsed(name: string): void {
  const key = contactKey(name);
  const contacts = readContacts();
  const existing = contacts.find((c) => c.key === key);
  if (existing) {
    writeContacts(
      contacts.map((c) =>
        c.key === key ? { ...c, lastUsedAt: new Date().toISOString() } : c,
      ),
    );
  } else {
    mergeContacts([{ name }], "manual");
    markContactUsed(name);
  }
}

/** Erase every synced contact from this browser (logout / account deletion). */
export function clearContacts(): void {
  try {
    localStorage.removeItem(CONTACTS_KEY);
  } catch {
    // storage unavailable; nothing persisted to clear
  }
}

export function removeContact(key: string): SyncedContact[] {
  const contacts = readContacts().filter((c) => c.key !== key);
  writeContacts(contacts);
  return contacts;
}

/** Recently used first, then most recently synced, then alphabetical. */
export function sortContacts(contacts: SyncedContact[]): SyncedContact[] {
  return [...contacts].sort((a, b) => {
    const aUsed = a.lastUsedAt ?? "";
    const bUsed = b.lastUsedAt ?? "";
    if (aUsed !== bUsed) return bUsed.localeCompare(aUsed);
    if (a.addedAt !== b.addedAt) return b.addedAt.localeCompare(a.addedAt);
    return a.name.localeCompare(b.name);
  });
}

/**
 * Parse a pasted list: names separated by commas, semicolons or
 * newlines. A line may carry a phone number after the name
 * ("Priya Sharma 98765 43210" or "Priya, +91 98765 43210").
 */
export function parsePastedContacts(text: string): { name: string; phone?: string }[] {
  const out: { name: string; phone?: string }[] = [];
  const seen = new Set<string>();
  for (const chunk of text.split(/[\n;]+/)) {
    for (const part of chunk.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      // A phone-ish tail: 10+ digits with spaces/dashes/plus.
      const phoneMatch = trimmed.match(/(\+?\d[\d\s-]{8,}\d)\s*$/);
      let name = trimmed;
      let phone: string | undefined;
      if (phoneMatch && phoneMatch.index !== undefined && phoneMatch.index > 0) {
        const candidate = normalizePhone(phoneMatch[1]!);
        if (candidate) {
          phone = candidate;
          name = trimmed.slice(0, phoneMatch.index).trim().replace(/[-–:]$/, "").trim();
        }
      }
      if (!name || /^\d+$/.test(name)) continue;
      const key = contactKey(name);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name, phone });
    }
  }
  return out;
}

/** Contact Picker API (Android Chrome). Absent on iOS Safari/desktop. */
interface ContactPickerNavigator extends Navigator {
  contacts?: {
    select: (
      properties: string[],
      options?: { multiple?: boolean },
    ) => Promise<{ name?: string[]; tel?: string[] }[]>;
    getProperties?: () => Promise<string[]>;
  };
}

export function contactPickerSupported(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as ContactPickerNavigator;
  return typeof nav.contacts?.select === "function";
}

/**
 * Open the system contact picker. Resolves to the picked contacts, or
 * null when unsupported/cancelled. Only what the user picks is read.
 */
export async function pickContacts(): Promise<{ name: string; phone?: string }[] | null> {
  const nav = navigator as ContactPickerNavigator;
  if (!nav.contacts?.select) return null;
  try {
    const picked = await nav.contacts.select(["name", "tel"], { multiple: true });
    return picked
      .map((c) => ({
        name: (c.name?.[0] ?? "").trim(),
        phone: c.tel?.[0],
      }))
      .filter((c) => c.name.length > 0);
  } catch {
    // User cancelled or the browser refused; not an error worth shouting.
    return null;
  }
}
