/**
 * lib/base-url.ts
 *
 * One place that turns PUBLIC_BASE_URL into a usable base: trimmed, with no
 * trailing slash. Without this a value like "https://x.example/" produced
 * "//api/voice/turn" in TwiML and a different URL from the one Twilio signed,
 * so every webhook failed the signature check.
 */
export function normaliseBaseUrl(raw: string | null | undefined): string {
  return (raw ?? "").trim().replace(/\/+$/, "");
}

/** PUBLIC_BASE_URL, normalised. Empty string when unset. */
export function publicBaseUrl(env: Record<string, string | undefined> = process.env): string {
  return normaliseBaseUrl(env.PUBLIC_BASE_URL);
}