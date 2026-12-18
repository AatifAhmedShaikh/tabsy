/**
 * Validating `next` redirect targets.
 *
 * After sign-in we send people back where they were headed — usually an
 * invite link. That parameter is attacker-controlled (anyone can craft a
 * sign-in link), so only plain relative paths survive: no schemes, no
 * protocol-relative "//evil.com", no backslash tricks ("/\evil.com" is
 * treated as "//evil.com" by some browsers), no control characters, and
 * nothing that decodes into any of those.
 *
 * Returns the path unchanged, or null when it isn't safe; callers fall
 * back to their default landing route.
 */
export function safeNextPath(next: unknown): string | null {
  if (typeof next !== "string") return null;
  const path = next.trim();
  if (path === "") return null;

  // Must be a relative path on this origin.
  if (!path.startsWith("/")) return null;
  if (path.startsWith("//") || path.startsWith("/\\")) return null;

  // Backslashes and whitespace/control characters have no business in a
  // path we generated; their presence means someone is probing parsers.
  if (/[\\\s\u0000-\u001f\u007f]/.test(path)) return null;

  // Encoded forms ("/%2f%2fevil.com", "/%5cevil.com") must not decode into
  // a protocol-relative or backslash path either.
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (
    decoded.startsWith("//") ||
    decoded.startsWith("/\\") ||
    /[\\\u0000-\u001f\u007f]/.test(decoded)
  ) {
    return null;
  }

  return path;
}
