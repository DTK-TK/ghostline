/**
 * lib/claimed-identity.ts
 *
 * Pulls a person's name out of what a caller says, for the claimed identity
 * and for the callback prompt ("Someone saying they are Emma ...").
 *
 * A name is taken only after one of these lead-ins: "it's", "it is",
 * "this is", "I'm", "I am", "my name is". The words that follow must look like
 * a name: "it's me, I'm in trouble" has no name, and "in trouble" must never
 * become one (audit fix #11b). Pure; no I/O.
 */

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
  if (!isNameWord(words[0]!)) return null;
  return words.join(" ");
}
