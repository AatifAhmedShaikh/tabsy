/**
 * Invite tokens.
 *
 * A token is 32 random bytes (256 bits, comfortably above the 128-bit
 * floor) encoded base64url — 43 characters, safe in a WhatsApp message
 * and a URL path with no escaping. Only its SHA-256 hash is stored; the
 * plaintext is shown once, in the share sheet, which is why "Share
 * invite" mints a fresh link every time instead of re-displaying an old
 * one.
 */

const TOKEN_BYTES = 32;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function generateInviteToken(): string {
  const bytes = new Uint8Array(TOKEN_BYTES);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/** SHA-256 of the token, lowercase hex — the only form ever stored. */
export async function hashInviteToken(token: string): Promise<string> {
  if (token.trim() === "") {
    throw new Error("Invite token is empty.");
  }
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
