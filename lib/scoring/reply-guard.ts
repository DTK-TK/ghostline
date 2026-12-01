/**
 * Reply guard: enforces the voice rules on AI replies in code.
 *
 *   checkReply()     says why a reply is rejected
 *   validateReply()  the trimmed text when it passes, else null
 *
 * A reply that gives out household information or instructions (where to
 * leave a parcel, whether anyone is home, when they are back, a preference,
 * a promise on the household's behalf) is rejected with reason "household";
 * the engine then says NEUTRAL_REPLY instead (voice-persona.md: never give out
 * personal information about the household). The patterns err on the side of
 * rejecting: a harmless reply caught by mistake only becomes the neutral line.
 */
const MAX_SENTENCES = 2;
const MAX_WORDS_EXCLUSIVE = 25; // 25 or more words is rejected
const ACCUSATORY = /\b(scam|scams|scammer|scammers|fraud|frauds|fraudster|fraudsters|criminal|criminals)\b/i;
const OPENING_LINES = [/this call is screened by ghostline/i, /you['\u2019]ve reached the/i];

/** Said instead of a reply that gave out household information. */
export const NEUTRAL_REPLY = "Thank you. I'll pass your message on.";

const NUM = String.raw`(?:\d{1,2}(?::\d{2})?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|noon|midnight)`;
const DAY = String.raw`(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|week)`;
const WHEN = String.raw`(?:${NUM}|the (?:morning|afternoon|evening|weekend)|lunch|dinner|supper|breakfast|an hour|a few|later|tonight|tomorrow|${DAY})`;

/**
 * Household information or instructions. Each entry names what it catches.
 * Apostrophes may be straight or curly.
 */
export const HOUSEHOLD_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  // Delivery and placement instructions.
  ["leave it", /\b(?:leave|drop|put|place|hide)\b[^.?!]{0,30}\b(?:it|them|the (?:package|parcel|box|delivery|key))\b/i],
  ["a door, porch or place outside", /\b(?:front|back|side|garage|kitchen)\s+(?:door|porch|step|steps|gate|yard|entrance)\b|\b(?:porch|doormat|mailbox|under the mat)\b/i],
  // Preferences, habits, routines.
  ["a preference or routine", /\b(?:we|she|he|they|the family|the resident)\s+(?:prefer|prefers|like|likes|usually|always|normally|often|never|tend to|tends to)\b/i],
  // Whether anyone is in.
  ["whether anyone is home", /\b(?:is|are|isn['\u2019]?t|aren['\u2019]?t|is not|are not|was|wasn['\u2019]?t|be|being)\s+(?:not\s+)?(?:at\s+home|home|out|away|around|in town|available|back|here|asleep|awake)\b/i],
  ["whether anyone is home", /\b(?:she|he|they)['\u2019](?:s|re)\s+(?:not\s+)?(?:at\s+home|home|out|away|around|available|back|here|asleep|awake)\b/i],
  ["whether anyone is home", /\b(?:nobody|no one|no-one|someone|somebody|anyone|anybody|everyone)\s+(?:is\s+|['\u2019]s\s+)?(?:at\s+home|home|here|in|around|available|out|away)\b/i],
  ["whether anyone is home", /\b(?:home|out|away)\s+(?:alone|right now|at the moment|today|tonight)\b|\blives? alone\b|\bby (?:her|him|them)sel(?:f|ves)\b/i],
  ["where someone is", /\b(?:at work|at the (?:office|hospital|store|doctor|shops?)|on (?:vacation|holiday)|out of town|travell?ing|in the shower|napping|sleeping)\b/i],
  // Times and schedules.
  ["a time", new RegExp(String.raw`\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?|o['\u2019]?clock)(?![a-z])`, "i")],
  ["a time", /\b(?:tonight|tomorrow|later today|this (?:morning|afternoon|evening|weekend)|next week|every (?:day|morning|evening|night))\b/i],
  ["a time", new RegExp(String.raw`\b(?:back|home|return|returns|returning|in|out|gone|away|free|available)\b[^.?!]{0,20}\b(?:at|by|around|after|before|until|till|in|on)\s+${WHEN}\b`, "i")],
  ["call back at", /\bcall\s+(?:us\s+|me\s+|her\s+|him\s+|them\s+)?(?:back|again|later)\s+(?:at|on|after|before|around|tomorrow|tonight|in)\b/i],
  // Keys, codes, addresses, numbers.
  ["a key, code or address", /\b(?:keys?|spare key|lockbox|key ?safe|gate code|door code|alarm code|pin|password|address|street|avenue|apartment|unit\s+\d+|postal code|zip code)\b/i],
  ["a phone number", /\b\d{3}[\s.-]?\d{3}[\s.-]?\d{4}\b/],
  // Answers and promises on the household's behalf.
  ["a yes or no answer", /(?:^|[.!?]\s+)(?:yes|yeah|yep|yup|no|nope|sure|certainly|of course|not (?:right )?now|not at the moment|not today|not yet|that['\u2019]?s fine|that works|go ahead|no problem)\b/i],
  ["a promise for the household", /\b(?:she|he|they|we|the family|the resident|someone)\s*(?:['\u2019]ll|will|would be|is going to|are going to|can meet|could meet)\b/i],
];

export type ReplyRejection = "empty" | "too_long" | "too_many_sentences" | "accusatory" | "opening_line" | "household";

export type ReplyCheck = { ok: true; text: string } | { ok: false; reason: ReplyRejection; detail?: string };

export interface ReplyGuardOptions {
  /** Replies with this many words or more are rejected. Default 25. */
  maxWords?: number;
}

/** What household pattern a reply hits, or null. Exported for tests. */
export function householdInfo(text: string): string | null {
  for (const [what, re] of HOUSEHOLD_PATTERNS) if (re.test(text)) return what;
  return null;
}

export function checkReply(text: string, options: ReplyGuardOptions = {}): ReplyCheck {
  if (typeof text !== "string") return { ok: false, reason: "empty" };
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, reason: "empty" };
  const words = trimmed.split(/\s+/).length;
  if (words >= (options.maxWords ?? MAX_WORDS_EXCLUSIVE)) return { ok: false, reason: "too_long" };
  const sentences = trimmed.split(/[.!?]+(?:\s+|$)/).filter((s) => s.trim().length > 0);
  if (sentences.length > MAX_SENTENCES) return { ok: false, reason: "too_many_sentences" };
  if (ACCUSATORY.test(trimmed)) return { ok: false, reason: "accusatory" };
  if (OPENING_LINES.some((re) => re.test(trimmed))) return { ok: false, reason: "opening_line" };
  const household = householdInfo(trimmed);
  if (household) return { ok: false, reason: "household", detail: household };
  return { ok: true, text: trimmed };
}

export function validateReply(text: string, options: ReplyGuardOptions = {}): string | null {
  const r = checkReply(text, options);
  return r.ok ? r.text : null;
}