/**
 * lib/claimed-identity.ts
 *
 * Pulls a person's name out of what a caller says, for the claimed identity
 * and for the callback prompt ("Someone saying they are Emma ...").
 *
 * Claimed identity comes only from an explicit claim in what the caller said:
 *   - a relationship: "this is your grandson" gives "grandson", "it's me,
 *     grandma" gives "grandchild"
 *   - an organisation: "calling from the CRA" gives "CRA agent"
 *   - a name: "it's Emma", "this is Maple Clinic"
 * Anything else ("I am still waiting", "I'm in trouble", "I'm calling about")
 * gives null, shown as "Unknown".
 *
 * A name is taken only after one of these lead-ins: "it's", "it is",
 * "this is", "I'm", "I am", "my name is". The words that follow must look like
 * a name: "it's me, I'm in trouble" has no name, and "in trouble" must never
 * become one (audit fix #11b). Pure; no I/O.
 */

import { claimsFamilyByPattern } from "@/lib/family-claim";

/** Words that follow a lead-in but are not part of a name. */
const NOT_A_NAME = new Set(
  (
    "me myself you your yours he she they we us them him her his hers its it i " +
    "in at on to of for from with by about into onto out up down off over under here there now then " +
    "trouble sorry calling call okay ok fine scared afraid worried hurt sick safe lost stuck alright good well " +
    "bad sad glad happy sure ready late early back home outside inside away so very really just not no yes " +
    "the a an and or but if as is am are was be been being going coming trying needing getting " +
    "who what why how when where this that these those something someone anyone nobody " +
    "emergency urgent important serious jail arrested hospital accident police " +
    "calling phoning ringing speaking talking " +
    "still also only already always never currently actually finally simply definitely probably maybe perhaps " +
    "waiting looking hoping wondering wanting doing feeling sitting standing having getting working living staying " +
    "holding thinking asking telling hearing seeing letting making taking giving paying sending receiving following " +
    "checking reaching expecting praying begging crying shaking driving walking running need needs want wants have " +
    "has had could should would might must does did got get let make take give send pay come came gone went " +
    "here's there's what's that's who's " +
    "grandson granddaughter grandchild grandkid son daughter grandma grandpa grandmother grandfather " +
    "nana nan gran granny mom mum dad mother father"
  )
    .split(/\s+/)
    .filter(Boolean),
);

const WORD = String.raw`[A-Za-z][A-Za-z'\u2019-]{0,19}`;
const LEAD_IN = String.raw`(?:my\s+name\s+is|this\s+is|it\s+is|it['\u2019]?s|i\s+am|i['\u2019]?m)`;
/** Lead-in, then one or two name words. A comma or full stop ends the name. */
const NAME_AFTER_LEAD_IN = new RegExp(String.raw`\b${LEAD_IN}\s+(${WORD})(?:[ \t]+(${WORD}))?`, "gi");

function isNameWord(word: string): boolean {
  return /^[\p{L}][\p{L}'\u2019-]*$/u.test(word) && !NOT_A_NAME.has(word.toLowerCase().replace(/['\u2019]s$/, ""));
}

function titleCase(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/**
 * The first clean name in the speech, or null. "it's Emma" gives "Emma",
 * "I'm Emma Sun and" gives "Emma Sun", "it's me, I'm in trouble" gives null.
 */
export function extractClaimedName(speech: string | null | undefined): string | null {
  if (typeof speech !== "string" || speech.trim() === "") return null;
  for (const m of speech.matchAll(NAME_AFTER_LEAD_IN)) {
    const [, first, second] = m;
    if (!first || !isNameWord(first)) continue;
    const words = [first, ...(second && isNameWord(second) ? [second] : [])];
    return words.map(titleCase).join(" ");
  }
  return null;
}

/**
 * Checks a name that came from elsewhere (the AI). Returns it trimmed, or null
 * when it is empty or made of words that are not names ("in trouble", "me").
 * Organisations such as "CRA" or "Maple Clinic" pass.
 */
export function cleanClaimedName(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const words = raw.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  // "grandson", "family member": a relationship, not a name (it is stored, never spoken as a name).
  if (RELATION_LABELS.has(words.join(" ").toLowerCase())) return null;
  if (!isNameWord(words[0]!)) return null;
  return words.join(" ");
}
// ---------------------------------------------------------------------------
// Explicit identity claims
// ---------------------------------------------------------------------------

/** The relationship labels (not organisations). */
const RELATION_LABELS = new Set(["grandson", "granddaughter", "grandchild", "son", "daughter", "child", "family member"]);

/** Labels this module itself produces. They are not names, but they are valid stored values. */
export const IDENTITY_LABELS: readonly string[] = [
  "grandson",
  "granddaughter",
  "grandchild",
  "son",
  "daughter",
  "child",
  "family member",
  "CRA agent",
  "Police officer",
  "Bank agent",
  "Service Canada agent",
];

const SELF = String.raw`(?:i['\u2019]?m|i\s+am|this\s+is|it['\u2019]?s|it\s+is)`;
const RELATIVE = String.raw`(grandson|granddaughter|grandchild|grandkid|son|daughter)`;
/** Not followed by "'s": "your grandson's prescription" is about the relative, not a claim. */
const NOT_POSSESSIVE = String.raw`(?!['\u2019]?s\b)`;

const RELATION_PATTERNS: RegExp[] = [
  // "this is your grandson", "I'm your daughter", "it's my own son"
  new RegExp(String.raw`\b${SELF}\s+(?:your|my\s+own)\s+${RELATIVE}\b${NOT_POSSESSIVE}`, "i"),
  // "I'm a grandson", "I am the granddaughter"
  new RegExp(String.raw`\b(?:i['\u2019]?m|i\s+am)\s+(?:the\s+|a\s+)?${RELATIVE}\b${NOT_POSSESSIVE}`, "i"),
  // "your grandson here", "your son calling"
  new RegExp(String.raw`\byour\s+${RELATIVE}\s+(?:here|calling)\b`, "i"),
];

const GRANDPARENT_ADDRESS = /\b(?:grand(?:ma|mother|pa|father|mom|mommy|dad|daddy)|gran|granny|grammy|grampy|nana|nan|nonna|nonno|oma|opa|abuela|abuelo)\b/i;
const PARENT_ADDRESS = /\b(?:mom|mum|mama|dad|papa)\b/i;

/** The relationship the caller states: "grandson", or from the way they address you: "grandchild". */
export function extractRelationClaim(speech: string | null | undefined): string | null {
  if (typeof speech !== "string" || speech.trim() === "") return null;
  for (const re of RELATION_PATTERNS) {
    const word = re.exec(speech)?.[1]?.toLowerCase();
    if (word) return word === "grandkid" ? "grandchild" : word;
  }
  return null;
}

/** "it's me, grandma": no stated relationship, but a family claim to a grandparent or parent. */
function addressedRelation(speech: string): string | null {
  if (!claimsFamilyByPattern(speech)) return null;
  if (GRANDPARENT_ADDRESS.test(speech)) return "grandchild";
  if (PARENT_ADDRESS.test(speech)) return "child";
  return "family member";
}

const FROM = String.raw`(?:from|with|at|this\s+is|calling\s+from|i['\u2019]?m\s+(?:with|from)|i\s+am\s+(?:with|from))`;
const ORG_CLAIMS: ReadonlyArray<readonly [RegExp, string]> = [
  [new RegExp(String.raw`\b${FROM}\s+(?:the\s+)?(?:cra|canada\s+revenue(?:\s+agency)?|revenue\s+canada)\b`, "i"), "CRA agent"],
  [new RegExp(String.raw`\b${FROM}\s+(?:the\s+)?(?:rcmp|royal\s+canadian\s+mounted\s+police|police(?:\s+department)?)\b`, "i"), "Police officer"],
  [new RegExp(String.raw`\b${FROM}\s+(?:the\s+|your\s+)?bank\b`, "i"), "Bank agent"],
  [new RegExp(String.raw`\b${FROM}\s+(?:the\s+)?service\s+canada\b`, "i"), "Service Canada agent"],
];

/** The organisation the caller says they are from, as a short label, or null. */
export function extractOrgClaim(speech: string | null | undefined): string | null {
  if (typeof speech !== "string" || speech.trim() === "") return null;
  for (const [re, label] of ORG_CLAIMS) if (re.test(speech)) return label;
  return null;
}

/**
 * The identity the caller claims in this line, or null ("Unknown").
 * Order: a stated relationship, an organisation, a name, then a family claim
 * made only by the way the caller addresses you ("it's me, grandma").
 */
export function extractClaimedIdentity(speech: string | null | undefined): string | null {
  if (typeof speech !== "string" || speech.trim() === "") return null;
  return (
    extractRelationClaim(speech) ??
    extractOrgClaim(speech) ??
    extractClaimedName(speech) ??
    addressedRelation(speech)
  );
}

/** True for a stored or AI value that may be kept: a clean name or one of our labels. */
export function isValidIdentity(raw: string | null | undefined): boolean {
  if (typeof raw !== "string") return false;
  return IDENTITY_LABELS.includes(raw) || cleanClaimedName(raw) !== null;
}

/**
 * A stored claimed_identity as it may be shown or sent: itself when it is a
 * clean name or one of our labels, else null ("Unknown"). Rows written before
 * the stricter rules (for example "Still Waiting") are hidden this way.
 */
export function safeClaimedIdentity(raw: string | null | undefined): string | null {
  return isValidIdentity(raw) ? (raw as string).trim() : null;
}

/**
 * An identity from the AI, accepted only when the caller actually said it:
 * a clean name or organisation whose every word appears in the caller's own
 * words. "Still Waiting" from "I am still waiting" is dropped by the stop
 * words; an invented "Grandson" for "it's me, grandma" is dropped here.
 */
export function aiIdentityFromSpeech(
  raw: string | null | undefined,
  callerLines: readonly string[],
): string | null {
  const name = cleanClaimedName(raw);
  if (!name) return null;
  const said = callerLines.join(" ").toLowerCase();
  const words = name.toLowerCase().split(/\s+/);
  const allSaid = words.every((w) => new RegExp(String.raw`(?<![\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\p{L}])`, "u").test(said));
  return allSaid ? name : null;
}