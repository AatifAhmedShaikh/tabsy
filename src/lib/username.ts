/**
 * Username rules, mirrored server-side in
 * supabase/migrations/0005_username.sql (check constraint +
 * is_reserved_username + username_available). The database is the
 * authority; this module exists for instant form feedback.
 *
 * Usernames are public login handles: lowercase letters, numbers and
 * underscores, 3-20 characters. Stored lowercase, unique
 * case-insensitively.
 */

export const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;

/** Keep in sync with public.is_reserved_username in 0005_username.sql. */
export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  "admin",
  "administrator",
  "tabsy",
  "support",
  "help",
  "root",
  "system",
  "deleted",
  "deleted_user",
  "you",
  "me",
  "null",
  "undefined",
  "login",
  "signup",
  "join",
  "app",
  "api",
  "www",
  "official",
  "team",
  "mod",
  "moderator",
  "owner",
  "everyone",
  "all",
]);

/** Trim, drop a leading @, lowercase. Does not strip other characters. */
export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, "").toLowerCase();
}

export function isValidUsername(raw: string): boolean {
  return USERNAME_PATTERN.test(normalizeUsername(raw));
}

export function isReservedUsername(raw: string): boolean {
  return RESERVED_USERNAMES.has(normalizeUsername(raw));
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Normalise an email typed into a form: trim, drop any leading @s (people
 * paste handles like "@you@example.com"), lowercase. Null if what remains
 * is not a plausible email address.
 */
export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().replace(/^@+/, "").toLowerCase();
  return EMAIL_PATTERN.test(email) ? email : null;
}

export type LoginIdentifier =
  | { kind: "email"; email: string }
  | { kind: "username"; username: string };

/**
 * Parse the "username or email" field used at log in and password reset.
 * Leading @s are stripped BEFORE deciding email vs username, so "@aatif"
 * is the username aatif — not a malformed email — and "@you@example.com"
 * is that email. Null when the input is neither a valid email nor a
 * well-formed username; callers show the generic credential error.
 */
export function parseLoginIdentifier(raw: string): LoginIdentifier | null {
  const stripped = raw.trim().replace(/^@+/, "");
  if (!stripped) return null;
  if (stripped.includes("@")) {
    const email = normalizeEmail(stripped);
    return email ? { kind: "email", email } : null;
  }
  const username = normalizeUsername(stripped);
  return USERNAME_PATTERN.test(username)
    ? { kind: "username", username }
    : null;
}

/**
 * Human-readable problem with a proposed username, or null if it is
 * well-formed and not reserved. Availability (already taken) needs the
 * username_available RPC and is checked separately at signup.
 */
export function usernameProblem(raw: string): string | null {
  const username = normalizeUsername(raw);
  if (username.length < 3 || username.length > 20) {
    return "Username must be 3-20 characters.";
  }
  if (!USERNAME_PATTERN.test(username)) {
    return "Username can only use lowercase letters, numbers and underscores.";
  }
  if (RESERVED_USERNAMES.has(username)) {
    return "That username is reserved. Pick another.";
  }
  return null;
}
