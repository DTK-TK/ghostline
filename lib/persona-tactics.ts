/**
 * lib/persona-tactics.ts
 *
 * The time-waster grandmother's stalling tactics, and the rules that keep her
 * from repeating herself. Pure; no I/O.
 *
 * Problem this fixes: the persona prompt asked for a mishearing, the glasses
 * and the cat every turn, so every reply read "Did you say X? Marmalade...".
 *
 * Rules, enforced in code (the AI prompt only suggests):
 *   - the tactic changes every turn: a reply never uses a tactic the previous
 *     reply used
 *   - the opening words (first two) never repeat within three consecutive
 *     replies, so the same opening is never heard three turns running (it is
 *     in fact never heard twice in a row)
 *   - an exact line is not said twice while an unused one exists
 * An AI reply that breaks a rule is replaced by a scripted line for the next
 * tactic in the rotation.
 *
 * Every scripted line is under 20 words, at most 2 sentences, free of the
 * words the persona never says, and passes the household reply guard.
 */

export const TACTICS = [
  "mishear",
  "glasses",
  "cat",
  "kettle",
  "spell_name",
  "long_story",
  "put_phone_down",
] as const;
export type Tactic = (typeof TACTICS)[number];

export const TACTIC_LINES: Record<Tactic, readonly string[]> = {
  mishear: [
    "Could you speak up a little? I'm a bit hard of hearing.",
    "Pardon, dear? I thought you said something about a parade.",
    "What did you say? It sounded like pickles.",
    "Sorry, the line is crackly. Did you say banana bread?",
  ],
  // The entry line "Oh my, hold on dear, I can't find my glasses." (lib/time-waster.ts) is also a
  // glasses line; it is said once, on entry, so it is not repeated here.
  glasses: [
    "Goodness, I can't read a thing without my glasses. Are they on my head?",
    "Wait, my glasses were right here a moment ago. Silly me!",
    "Oh bother, where did I leave my glasses? They were just on my nose.",
  ],
  cat: [
    "Now where did I put that? Marmalade, get off the phone table!",
    "I'm sorry, what was that? I was just feeding the cat.",
    "Marmalade just knocked over my plant. Oh, that naughty cat!",
  ],
  kettle: [
    "Oh, that's my kettle whistling. Just one moment, dear.",
    "I put the kettle on ages ago. Do you take sugar in your tea?",
    "The kettle is boiling over! Goodness, give me a moment.",
  ],
  spell_name: [
    "Could you spell your name for me, dear? I'm writing it down.",
    "How do you spell that? My pencil is awfully dull.",
    "Was that with a K or a C? I never hear names right.",
  ],
  long_story: [
    "That reminds me of a picnic by the lake years ago. It rained all afternoon!",
    "My late husband once told a story just like that. Now, where was I?",
    "Oh, I must tell you about the pie I baked for the church sale.",
  ],
  put_phone_down: [
    "Just a moment, dear, I'm putting the phone down. Don't go anywhere.",
    "I'll set the phone down while I fetch a pencil. Stay right there, dear!",
    "Hold on, I need to find my slippers. I'll put the phone down.",
  ],
};

/** Every scripted persona line, for callers that need the flat list. */
export const ALL_TACTIC_LINES: readonly string[] = TACTICS.flatMap((t) => TACTIC_LINES[t]);

/** One instruction per tactic, used in the AI prompt for the chosen tactic. */
export const TACTIC_INSTRUCTION: Record<Tactic, string> = {
  mishear: "Mishear one word the caller said, replacing it with a similar-sounding word.",
  glasses: "Say you cannot find or read without your glasses.",
  cat: "Mention your cat, Marmalade, doing something silly.",
  kettle: "Say your kettle is whistling or boiling and you need a moment.",
  spell_name: "Ask the caller to spell their name slowly, because you are writing it down.",
  long_story: "Start a short, cheerful story from long ago, then lose your train of thought.",
  put_phone_down: "Say you are putting the phone down for a moment to fetch something harmless.",
};

// ---------------------------------------------------------------------------
// Classifying a reply
// ---------------------------------------------------------------------------

const EXACT = new Map<string, Tactic>(
  TACTICS.flatMap((t) => TACTIC_LINES[t].map((line): [string, Tactic] => [norm(line), t])),
);

function norm(text: string): string {
  return text.toLowerCase().replace(/[\u2019']/g, "'").replace(/\s+/g, " ").trim();
}

const KEYWORDS: ReadonlyArray<readonly [Tactic, RegExp]> = [
  ["put_phone_down", /\bphone down\b|\bset (?:the|my) phone\b/i],
  ["kettle", /\bkettle\b|\bcup of tea\b/i],
  ["spell_name", /\bspell\b|\bwith a [a-z] or (?:a )?[a-z]\b/i],
  ["cat", /\bmarmalade\b|\bcat\b|\bkitty\b/i],
  ["glasses", /\bglasses\b|\bspectacles\b/i],
  ["long_story", /\breminds me\b|\byears ago\b|\bmust tell you\b|\bremember when\b|\blate husband\b|\bthe time i\b/i],
  ["mishear", /\bdid you say\b|\bhard of hearing\b|\bspeak up\b|\bpardon\b|\bsounded like\b|\bthought you said\b|\bcome again\b|\bwhat (?:was that|did you say)\b/i],
];

/**
 * The tactics a reply uses. A scripted line has exactly one. Other text
 * (an AI reply) can match several: "Did you say X? Marmalade..." is both
 * mishear and cat. Empty when none is recognised.
 */
export function classifyTactics(text: string): Tactic[] {
  const exact = EXACT.get(norm(text));
  if (exact) return [exact];
  return KEYWORDS.filter(([, re]) => re.test(text)).map(([t]) => t);
}

/** The first two words, lower case, punctuation removed. */
export function openingWords(text: string, count = 2): string {
  return text
    .toLowerCase()
    .replace(/[^a-z'\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, count)
    .join(" ");
}

// ---------------------------------------------------------------------------
// Choosing
// ---------------------------------------------------------------------------

/**
 * The tactic planned for this turn: the next one in the rotation after the
 * tactic the previous reply used (so the sequence cycles through all seven),
 * never one the previous reply used. With no previous reply the turn number
 * picks the start.
 */
export function nextTactic(previousReply: string | null, turnIndex: number): Tactic {
  const usedList = previousReply ? classifyTactics(previousReply) : [];
  const used = new Set(usedList);
  const start =
    usedList.length > 0
      ? (Math.max(...usedList.map((t) => TACTICS.indexOf(t))) + 1) % TACTICS.length
      : (Math.max(0, turnIndex) + 1) % TACTICS.length;
  for (let k = 0; k < TACTICS.length; k++) {
    const t = TACTICS[(start + k) % TACTICS.length]!;
    if (!used.has(t)) return t;
  }
  return TACTICS[start]!;
}

export interface PersonaChoiceInput {
  /** Earlier Ghostline replies, oldest first (only the last two matter). */
  previousReplies: readonly string[];
  /** The AI's reply after length and word checks, or null to use a scripted line. */
  aiReply: string | null;
  /** 0 for the first reply after the entry line. */
  turnIndex: number;
}

/** True when `reply` may follow `previousReplies` under the variety rules. */
export function followsRules(reply: string, previousReplies: readonly string[]): boolean {
  const last = previousReplies.at(-1);
  if (last !== undefined) {
    const used = new Set(classifyTactics(last));
    if (classifyTactics(reply).some((t) => used.has(t))) return false;
  }
  const recent = previousReplies.slice(-2).map((r) => openingWords(r));
  if (recent.includes(openingWords(reply))) return false;
  if (previousReplies.some((r) => norm(r) === norm(reply))) return false;
  return true;
}

/**
 * The persona's reply: the AI's when it follows the rules, else the first
 * scripted line (starting at the planned tactic) that does.
 */
export function choosePersonaReply(input: PersonaChoiceInput): string {
  const { previousReplies, aiReply, turnIndex } = input;
  if (aiReply && followsRules(aiReply, previousReplies)) return aiReply;
  const planned = nextTactic(previousReplies.at(-1) ?? null, turnIndex);
  const start = TACTICS.indexOf(planned);
  for (let k = 0; k < TACTICS.length; k++) {
    const tactic = TACTICS[(start + k) % TACTICS.length]!;
    for (const line of TACTIC_LINES[tactic]) {
      if (followsRules(line, previousReplies)) return line;
    }
  }
  // Every line was used: allow a repeat of the line, but keep the tactic and
  // opening rules (they always have a free choice: 7 tactics, one used last).
  for (let k = 0; k < TACTICS.length; k++) {
    const tactic = TACTICS[(start + k) % TACTICS.length]!;
    for (const line of TACTIC_LINES[tactic]) {
      const last = previousReplies.at(-1);
      const clash = last !== undefined && classifyTactics(last).some((t) => classifyTactics(line).includes(t));
      if (!clash && !previousReplies.slice(-2).map((r) => openingWords(r)).includes(openingWords(line))) return line;
    }
  }
  return TACTIC_LINES[planned][0]!;
}
