/**
 * lib/scam-type.ts
 *
 * The one place that names the kind of scam. The fraud report, the Calls list
 * and the alert SMS all call scamTypeFor(), so they always agree.
 *
 * Rule that matters most: an emergency story from someone claiming to be
 * family (grandchild, grandson, ...) is a "grandparent scam", whatever else the
 * caller also asked for. A fee or payment request in the same call (bail,
 * gift cards) must not turn it into an "upfront fee scam".
 *
 * Pure; no I/O.
 */
import type { CallEventRow, CallRow } from "@/lib/db";
import { claimsFamilyByPattern } from "@/lib/family-claim";
import { isChallengeLine } from "@/lib/safe-word-phase";

export const GRANDPARENT_SCAM = "grandparent scam";

/** Claimed identities that are a relationship, not a person or an organisation. */
const FAMILY_IDENTITY = /\b(?:grandson|granddaughter|grandchild|grandkid|son|daughter|child|family)\b/i;

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * True when the caller claimed to be family: the stored identity is a family
 * label, or the caller's words claim it ("Grandma, it's me"), or Ghostline
 * challenged them for the safe word or phoned a family member to check. The
 * last two only ever happen after a family claim.
 */
export function hasFamilyClaim(
  claimedIdentity: string | null | undefined,
  events: readonly Pick<CallEventRow, "type" | "payload">[],
): boolean {
  if (claimedIdentity && FAMILY_IDENTITY.test(claimedIdentity)) return true;
  return events.some((e) => {
    if (e.type === "callback_started" || e.type === "safe_word_attempt") return true;
    if (e.type !== "transcript") return false;
    const text = str(e.payload["text"]);
    return e.payload["speaker"] === "system" ? isChallengeLine(text) : claimsFamilyByPattern(text);
  });
}

export interface ScamTypeInput {
  /** Red flag ids found on the call. */
  flags: readonly string[];
  claimedIdentity: string | null | undefined;
  paymentMethod?: string | null;
  familyClaim: boolean;
}

/** The scam type label. "suspicious call" when nothing more specific fits. */
export function scamType(input: ScamTypeInput): string {
  const { flags, familyClaim } = input;
  const identity = (input.claimedIdentity ?? "").toLowerCase();
  if (flags.includes("emergency_story") && familyClaim) return GRANDPARENT_SCAM;
  if (/\b(?:cra|irs|revenue|tax agency)\b/.test(identity)) return "CRA / IRS impersonation";
  if (/\b(?:police|rcmp|sheriff|court|marshal|officer)\b/.test(identity)) return "law enforcement impersonation";
  if (/\b(?:microsoft|apple|google|tech support|helpdesk)\b/.test(identity)) return "tech support scam";
  if (/\b(?:bank|visa|mastercard|credit union)\b/.test(identity)) return "bank / card fraud";
  if (flags.includes("government_agency") || flags.includes("legal_threat")) return "government / police impersonation";
  if (flags.includes("credential_request")) return "card, PIN or code request";
  if (flags.includes("too_good_offer")) return "prize or investment scam";
  if (flags.includes("remote_access")) return "remote access scam";
  if (flags.includes("upfront_fee")) return "upfront fee scam";
  if (flags.includes("payment_method")) return "payment / gift card scam";
  if (flags.includes("emergency_story")) return "emergency story scam";
  return "suspicious call";
}

/** Red flag ids in the events, in the order they were found. */
export function flagIdsFrom(events: readonly Pick<CallEventRow, "type" | "payload">[]): string[] {
  return events
    .filter((e) => e.type === "red_flag")
    .map((e) => str(e.payload["flag"]))
    .filter((f) => f !== "");
}

/** The scam type of a call, from the call row and its events. */
export function scamTypeFor(
  call: Pick<CallRow, "claimed_identity" | "payment_method">,
  events: readonly Pick<CallEventRow, "type" | "payload">[],
  claimedIdentity: string | null = call.claimed_identity,
): string {
  return scamType({
    flags: flagIdsFrom(events),
    claimedIdentity,
    paymentMethod: call.payment_method,
    familyClaim: hasFamilyClaim(claimedIdentity, events),
  });
}
