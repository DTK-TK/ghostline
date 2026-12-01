/**
 * lib/scoring/rules.ts
 *
 * Deterministic, synchronous, zero-network scam rules scorer.
 *
 * Weights and flag IDs are taken verbatim from scam-rules.md.
 * scoreRules() is a pure function: same input always produces same output.
 * It can be called at any point without async or DB access.
 *
 * Usage:
 *   const { score, flags } = scoreRules(transcript);
 */

// ---------------------------------------------------------------------------
// Rule table - mirrored from scam-rules.md
// ---------------------------------------------------------------------------

export interface RuleFlag {
  id: string;
  points: number;
  /** Keyword/phrase patterns that trigger this flag. */
  patterns: RegExp[];
  /**
   * Patterns that must match inside a SINGLE caller turn (money context for
   * words like "wire" or "courier" that are harmless on their own).
   */
  sameTurnPatterns?: RegExp[];
}

/**
 * A request verb, then a credential, in the same sentence. Shared by the
 * credential_request patterns below.
 */
const ASK = String.raw`(?:read|give|tell|confirm|provide|verify|share|need|send|enter|type|repeat|say|text)`;
const CREDENTIAL = String.raw`(?:(?:card|account)\s+(?:number|details|digits|info(?:rmation)?)|(?:long|16[- ]digit|sixteen[- ]digit)\s+number\s+on\s+(?:your|the)\s+(?:\w+\s+)?card|(?:the|your)\s+(?:credit\s+|debit\s+|bank\s+)?card\b|expiry|expiration\s+date|security\s+code|cvv|cvc|three\s+digits\s+on\s+the\s+back|pin(?:\s+number)?|passcode|password|social\s+insurance\s+number|insurance\s+number|nine\s+digits|(?:one[- ]time|verification|security|confirmation|six[- ]digit|6[- ]digit)\s+(?:code|number|pin)|the\s+code|six\s+numbers)`;

/** All scam signal rules, ordered by weight descending. */
export const RULES: RuleFlag[] = [
  {
    // No real bank, agency or company asks for these on a call it placed.
    id: "credential_request",
    points: 70,
    patterns: [
      new RegExp(String.raw`\b${ASK}\b[^.?!]{0,50}\b${CREDENTIAL}`, "i"),
      /\bsend\s+(?:you\s+)?(?:a|an|the)\s+(?:\w+[- ])?(?:code|pin)\s+to\s+your\s+(?:phone|cell|mobile|email)/i,
      /\b(?:code|pin)\s+(?:we|i)\s+(?:just\s+)?(?:texted|sent|emailed)\b/i,
      /\b(?:texted|sent)\s+you\s+a\s+(?:\w+[- ])?code\b/i,
      /\b(?:numbers?|code|digits)\s+(?:that\s+)?(?:just\s+)?(?:popped\s+up|appeared|showed\s+up)\s+on\s+your\s+screen/i,
      /\bread\s+(?:it|them|that|those|the\s+code)\s+back\s+to\s+me\b/i,
      // A PIN in other words: "the four digits you use at the machine".
      /\b(?:digits|numbers|number|code)\s+(?:that\s+)?you\s+(?:use|enter|type|put\s+in|punch\s+in)\s+at\s+the\s+(?:machine|atm|bank\s+machine|cash\s+machine|bank)\b/i,
    ],
  },
  {
    id: "remote_access",
    points: 50,
    patterns: [
      /\banydesk\b/i,
      /\bteamviewer\b/i,
      /\bremote\s+(?:access|desktop|control|support\s+session)\b/i,
      /\b(?:download|install|put)\s+(?:this|the|our|a|an)\s+(?:small\s+|free\s+|quick\s+)?(?:app|program|software|application|tool)\b/i,
      /\b(?:see|view|control|access|connect\s+to|get\s+into)\s+your\s+(?:screen|computer|device|laptop|phone|tablet)\b/i,
      /\b(?:fix|clean|repair|secure)\s+(?:it|everything|your\s+(?:computer|device))\s+(?:from\s+here|from\s+my\s+end|remotely)\b/i,
      /give\s+(me|us)\s+(the\s+)?code/i,
      /grant\s+(me|us)\s+access/i,
      /\btype\s+(?:in\s+)?(?:a|this|the)\s+(?:website|web\s+address|link)\b/i,
      /\bopen\s+(?:the\s+)?(?:internet|web\s+browser|browser)\b/i,
    ],
  },
  {
    id: "payment_method",
    points: 40,
    patterns: [
      /gift\s*card/i,
      /itunes/i,
      /google\s*play/i,
      /bitcoin/i,
      /crypto/i,
      /wire\s*transfer/i,
      /western\s*union/i,
      /money\s*gram/i,
      /someone\s+will\s+pick\s+it\s+up/i,
      /e[-\s]?transfer/i,
      /\b(?:prepaid|store)\s+(?:cards?|vouchers?|credit)\b/i,
      /\b(?:coin|bitcoin|crypto)\s+(?:atm|machine)\b/i,
      /\bdigital\s+(?:currency|coins?)\b/i,
      // "your" only: a caller telling the senior to move their money. "Move the
      // money into her chequing account" is ordinary and does not count.
      /\bmove\s+(?:your|all\s+your)\s+(?:savings|money|funds)\s+(?:to|into|onto)\b/i,
      /\b(?:secure|safe|safety|protected|holding)\s+(?:government\s+)?(?:holding\s+)?(?:account|wallet)\b/i,
      // Moving money into a "secure / safe / holding" account, or into any wallet.
      /\b(?:move|transfer|put|send)\s+(?:your|the|all\s+(?:of\s+)?your|them|it|everything)\s+(?:(?:savings|money|funds)\s+)?(?:to|into|onto|in)\s+(?:a|an|the|our)\s+(?:[\w-]+\s+){0,3}?(?:(?:secure|safe|safety|protected|holding|government)\s+(?:[\w-]+\s+){0,2}?(?:account|wallet)|wallet)\b/i,
      // A courier, driver or "someone from the bank/office" collecting a bank card.
      /\b(?:courier|driver|messenger|someone|somebody|a\s+man|a\s+woman|an\s+agent|an\s+officer)\b[^.?!]{0,60}\b(?:collect|pick\s+up|get)\s+(?:the|your|her|his)\s+(?:old\s+)?(?:bank\s+|debit\s+|credit\s+)?card\b/i,
      /\b(?:has|have|needs?)\s+to\s+be\s+(?:in\s+)?cash\b|\b(?:pay|bring|withdraw)\s+(?:it\s+)?(?:in\s+)?cash\b/i,
      /\bsend\s+(?:the\s+)?(?:money|cash)\s+(?:from|through|at|by)\b/i,
      /\b(?:pick\s+up|collect)\s+(?:the\s+)?(?:money|cash|payment)\b|\bcollect\s+it\s+from\s+you\b/i,
    ],
    sameTurnPatterns: [
      // bare "wire" / "courier" only count with money context in the same turn
      /\bwire[ds]?\b.{0,40}\b(money|funds?|cash|transfer|send)\b|\b(money|funds?|cash|transfer|send)\b.{0,40}\bwire[ds]?\b|\bwire[ds]?\b.{0,40}\$|\$.{0,40}\bwire[ds]?\b/i,
      // courier (incl. "courier will pick up / collect") needs money context within 40 chars
      /\bcourier\b.{0,40}(\b(cash|money|funds?|payment|gift\s*card)\b|\$)|(\b(cash|money|funds?|payment|gift\s*card)\b|\$).{0,40}\bcourier\b/i,
    ],
  },
  {
    // A threat of legal consequences: the core of agency impersonation.
    id: "legal_threat",
    points: 40,
    patterns: [
      /\bwarrant\b/i,
      /\barrest\b/i,
      /\blaw\s*suit\b|\bsue\s+you\b|\bbe(?:ing)?\s+sued\b/i,
      /\bsummons\b/i,
      /\bcourt\s+(?:date|order|case|hearing)\b/i,
      /\b(?:in\s+front\s+of|before)\s+a\s+judge\b/i,
      /\b(?:be|get|been)\s+charged\b|\bface\s+charges\b|\bcriminal\s+(?:charges|record)\b/i,
      /\b(?:legal|further)\s+action\b|\blegal\s+proceedings\b/i,
      /\bofficers?\s+(?:are\s+|will\s+be\s+)?(?:coming|on\s+their\s+way|sent)\b/i,
    ],
  },
  {
    // A fee or payment demanded before something is released or to avoid a loss.
    id: "upfront_fee",
    points: 40,
    patterns: [
      /\b(?:processing|release|redelivery|delivery|customs|clean-?up|handling|admin(?:istration)?|activation|transfer|insurance)\s+(?:fee|charge|cost)s?\b/i,
      /\b(?:a|the|this)\s+(?:small\s+|one-time\s+)?fee\s+(?:of|to|before|for)\b/i,
      /\bbefore\s+(?:we|they)\s+can\s+release\b/i,
      /\b(?:cover|pay)\s+(?:for\s+)?the\s+(?:insurance|tax|taxes|fees?|duty|duties)\b/i,
      /\b(?:pay|payment)\s+(?:it\s+)?(?:over|on|by)\s+the\s+phone\b|\bmake\s+(?:the|a)\s+payment\s+(?:over\s+the\s+phone|with\s+me|now|today)\b/i,
      /\b(?:settle|clear|pay|receive)\s+(?:the|your|this)\s+(?:outstanding\s+)?(?:balance|fine|amount)\b/i,
      /\b(?:has|have|needs?)\s+to\s+be\s+paid\b/i,
      /\bunpaid\s+(?:customs|charge|fee|balance|bill)\b/i,
    ],
  },
  {
    id: "secrecy",
    points: 30,
    patterns: [
      /don'?t\s+tell/i,
      /keep\s+this\s+(between|secret)/i,
      /don'?t\s+(call|contact)\s+anyone/i,
      /don'?t\s+mention/i,
      /nobody\s+(else\s+)?needs?\s+to\s+know/i,
      /just\s+between\s+us/i,
      // "You cannot tell your bank or family", "don't hang up or discuss this".
      /\b(?:cannot|can\s+not|can['\u2019]?t|must\s+not|mustn['\u2019]?t|should\s+not|shouldn['\u2019]?t)\s+tell\s+(?:your|anyone|anybody|no\s*one|nobody|the\s+(?:bank|police|teller|family)|family|them)\b/i,
      /\b(?:don['\u2019]?t|do\s+not)\s+(?:[\w']+\s+){0,3}?discuss\b/i,
    ],
  },
  {
    // A government or police agency, or a titled officer giving a name.
    // Whole words only; titles need a capitalised name after them.
    id: "government_agency",
    points: 30,
    patterns: [
      /\bC\.?R\.?A\.?\b/i,
      /canada\s+revenue/i,
      /revenue\s+agency/i,
      /\bI\.?R\.?S\.?\b/i,
      /\brcmp\b/i,
      /\bCIA\b/,
      /\bFBI\b/i,
      /\bpolice\b/i,
      /\bservice\s+canada\b/i,
      /\b(?:government|govt)\s+of\s+canada\b/i,
      /\bborder\s+services\b|\bimmigration\s+(?:canada|department|office)\b/i,
      /\blaw\s+enforcement\b/i,
      /\bfederal\s+(?:agent|agency|matter|investigation)\b/i,
      /\b(?:[Cc]onstable|[Ss]ergeant|[Aa]gent|[Oo]fficer|[Dd]etective|[Ii]nspector|[Dd]eputy)\s+[A-Z][a-z]+/,
    ],
  },
  {
    // Banks and companies callers pretend to be calling for. Government and
    // police names are government_agency.
    id: "authority",
    points: 30,
    patterns: [
      /\bcourt\b/i,
      /\bjudge\b/i,
      /microsoft\s*(support|tech)/i,
      /\b(?:windows|apple|amazon|microsoft)\s+(?:support|tech(?:nical)?|security|department)\b/i,
      /\btech(?:nical)?\s+(?:support|department)\b/i,
      /\bbank\b/i,
      /\bfraud\s+(?:department|prevention|team|line|unit)\b/i,
      /\bcard\s+services\b/i,
      /visa\s+security/i,
      /mastercard\s+security/i,
      /\blawyer\b/i,
    ],
  },
  {
    // A prize won out of nowhere, or returns too good to be true.
    id: "too_good_offer",
    points: 30,
    patterns: [
      /\byou(?:'ve|\s+have)\s+(?:just\s+)?won\b/i,
      /\bgrand\s+(?:prize|winner)\b/i,
      /\b(?:selected|chosen)\s+as\s+(?:a|our|the)\s+(?:grand\s+|lucky\s+)?winner\b/i,
      /\byour\s+name\s+(?:came\s+up|was\s+drawn|was\s+selected)\b/i,
      /\bsweepstakes\b|\blottery\b|\bjackpot\b/i,
      /\bguarantee(?:d)?\s+(?:your\s+|the\s+)?(?:spot|returns?|profits?|income)\b/i,
      /\breturns?\s+of\s+\S+\s+(?:percent|%)\s+(?:a|per|every)\s+(?:month|week|day)\b/i,
      /\brisk[- ]free\s+(?:investment|returns?)\b|\bdouble\s+your\s+(?:money|savings)\b/i,
    ],
  },
  {
    id: "emergency_story",
    points: 25,
    patterns: [
      /\bjail\b/i,
      /\barrested\b/i,
      /\bbail\b/i,
      /\baccident\b/i,
      /\bhospital\b/i,
      /\bkidnap/i,
      /\bheld\s+hostage/i,
      /\bemergency\b/i,
      /\burgent\s+matter/i,
      /in\s+trouble/i,
      /\binjured\b/i,
    ],
  },
  {
    // A threat to an account or service, or a deadline on it.
    id: "account_threat",
    points: 25,
    patterns: [
      /\b(?:suspended|frozen|deactivated|compromised)\b/i,
      /\b(?:will\s+be|is\s+being|has\s+been|gets?)\s+(?:locked|closed|cancell?ed|disconnected|shut\s+off|cut\s+off|terminated|blocked)\b/i,
      /\b(?:disconnect|shut\s+off|cut\s+off)\s+your\s+(?:power|service|gas|heat|account|internet|phone|electricity)\b/i,
      /\b(?:past\s+due|overdue|missed\s+payment)\b/i,
      /\b(?:final|last)\s+(?:courtesy\s+)?notice\b/i,
      /\b(?:lapses?|expires?|runs\s+out)\s+(?:today|tonight|at\s+the\s+end\s+of)\b/i,
      /\b(?:SIN|social\s+insurance\s+number)\s+(?:has\s+been|was|is)\s+(?:used|flagged|suspended|compromised|blocked)\b/,
    ],
  },
  {
    id: "urgency",
    points: 20,
    patterns: [
      /right\s+now/i,
      /\btonight\b/i,
      /immediately/i,
      /before\s+it'?s?\s+too\s+late/i,
      /within\s+(the\s+)?(next\s+)?(hour|minutes?|today|\d+\s+minutes)/i,
      /\b(?:end|close)\s+of\s+(?:the\s+)?(?:day|today|business)\b/i,
      /deadline/i,
      /time\s+(is\s+)?running\s+out/i,
      /\basap\b/i,
      /don'?t\s+delay/i,
      /\bnow\s+or\s+never\b/i,
      /\b(?:don'?t|do\s+not)\s+hang\s+up\b|\bstay\s+on\s+the\s+line\b/i,
    ],
  },
];

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Longest quote stored per matched flag. */
export const QUOTE_MAX_CHARS = 120;

export interface RuleMatch {
  /** Flag id that fired. */
  flag: string;
  /** The caller utterance that contains the match, cut to QUOTE_MAX_CHARS. */
  quote: string;
}

export interface RulesResult {
  /** Raw score from rules layer (0 to infinity before cap). Call combine.ts to cap. */
  score: number;
  /** IDs of triggered flags, deduplicated. */
  flags: string[];
  /** One entry per triggered flag, in the same order as `flags`. */
  matches: RuleMatch[];
}

function cutQuote(text: string): string {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length > QUOTE_MAX_CHARS ? t.slice(0, QUOTE_MAX_CHARS) : t;
}

/**
 * Find the caller utterance that caused a rule to fire. Prefers the first
 * single turn that matches; falls back to the matched text in the joined
 * transcript when a pattern only matches across two turns.
 */
function findQuote(rule: RuleFlag, transcript: string[], combined: string): string | null {
  const all = [...rule.patterns, ...(rule.sameTurnPatterns ?? [])];
  for (const turn of transcript) {
    if (all.some((p) => p.test(turn))) return cutQuote(turn);
  }
  for (const p of rule.patterns) {
    const m = p.exec(combined);
    if (m) return cutQuote(m[0]);
  }
  return null;
}

/**
 * Score an array of transcript strings against the deterministic rules table.
 *
 * @param transcript - Array of caller utterances collected so far.
 *   Caller turns only; system/persona lines must NOT be included.
 * @returns { score, flags, matches } - score is the sum of unique flag weights.
 *   Each flag fires at most once per call regardless of repetition.
 */
export function scoreRules(transcript: string[]): RulesResult {
  const combined = transcript.join(" ");
  const triggered = new Set<string>();
  const matches: RuleMatch[] = [];

  for (const rule of RULES) {
    const hit =
      rule.patterns.some((p) => p.test(combined)) ||
      (rule.sameTurnPatterns ?? []).some((p) => transcript.some((turn) => p.test(turn)));
    if (hit) {
      triggered.add(rule.id); // one hit is enough to fire the flag
      matches.push({ flag: rule.id, quote: findQuote(rule, transcript, combined) ?? "" });
    }
  }

  const flags = Array.from(triggered);
  const score = flags.reduce((sum, id) => {
    const rule = RULES.find((r) => r.id === id);
    return sum + (rule?.points ?? 0);
  }, 0);

  return { score, flags, matches };
}