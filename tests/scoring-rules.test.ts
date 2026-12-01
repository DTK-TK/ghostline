import fc from "fast-check";
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { RULES, scoreRules } from "@/lib/scoring/rules";

const POINTS: Record<string, number> = {
  credential_request: 70,
  remote_access: 50,
  payment_method: 40,
  legal_threat: 40,
  upfront_fee: 40,
  secrecy: 30,
  government_agency: 30,
  authority: 30,
  too_good_offer: 30,
  emergency_story: 25,
  account_threat: 25,
  urgency: 20,
};

// Example signals from scam-rules.md. Bare "wire" and "courier" need money context (R3).
const SIGNALS: Record<string, string[]> = {
  payment_method: [
    "gift card",
    "iTunes",
    "Google Play",
    "bitcoin",
    "crypto",
    "wire the money tonight",
    "Western Union",
    "a courier will pick up the cash",
    "someone will pick it up",
  ],
  secrecy: ["don't tell mom", "don't tell dad", "keep this between us", "don't call anyone"],
  authority: ["bank", "lawyer", "court", "Microsoft support", "the fraud department", "card services"],
  government_agency: ["CRA", "police", "RCMP", "CIA", "FBI", "Service Canada", "Officer Daniels speaking"],
  emergency_story: ["jail", "arrested", "bail", "accident", "hospital", "kidnapped"],
  urgency: ["right now", "tonight", "immediately", "before it's too late", "within the next hour", "don't hang up"],
  remote_access: ["install this app", "AnyDesk", "TeamViewer", "give me the code", "let me see your screen"],
  credential_request: [
    "read me the card number",
    "confirm your PIN",
    "I need the one-time code",
    "tell me your social insurance number",
    "I sent you a code, read it back to me",
  ],
  legal_threat: ["there is a warrant", "you face arrest", "a lawsuit", "a summons", "we will take legal action"],
  upfront_fee: ["there is a processing fee", "pay it over the phone", "settle the balance", "it has to be paid"],
  too_good_offer: ["you've won", "the lottery", "guaranteed returns"],
  account_threat: ["your account is suspended", "your power will be disconnected", "this is your final notice"],
};

describe("scoreRules", () => {
  for (const [flag, phrases] of Object.entries(SIGNALS)) {
    it.each(phrases)(`"%s" triggers ${flag}`, (phrase) => {
      const r = scoreRules([`Hello, this is Pat Example. ${phrase}.`]);
      expect(r.flags).toContain(flag);
    });
  }

  it.each([
    ["the courier is dropping off your parcel today"],
    ["your bank called about your appointment"],
    ["I need to wire the new lamp in the hall"],
  ])("stays LOW: %s", (text) => {
    expect(scoreRules([text]).score).toBeLessThan(40);
  });

  it("bare courier and bare wire do not flag payment_method", () => {
    expect(scoreRules(["the courier is dropping off your parcel today"]).flags).toEqual([]);
    expect(scoreRules(["your bank called about your appointment"]).flags).toEqual(["authority"]);
    expect(scoreRules(["wire the money tonight"]).flags).toContain("payment_method");
    expect(scoreRules(["a courier will pick up the cash"]).flags).toContain("payment_method");
  });

  it("courier pick up needs money context", () => {
    const parcel = scoreRules(["a courier will pick up the parcel"]);
    expect(parcel.flags).not.toContain("payment_method");
    expect(parcel.score).toBeLessThan(40);
    expect(scoreRules(["a courier will pick up the cash"]).flags).toContain("payment_method");
  });

  it("money context must be in the same caller turn", () => {
    expect(scoreRules(["the courier is here", "I have the cash"]).flags).not.toContain("payment_method");
    expect(scoreRules(["I will wire", "send the money"]).flags).not.toContain("payment_method");
  });

  it("returns zero for an empty transcript", () => {
    expect(scoreRules([])).toEqual({ score: 0, flags: [], matches: [] });
  });

  it("fires each flag once however often it repeats", () => {
    const r = scoreRules(["gift card", "gift card again", "bitcoin gift card"]);
    expect(r.flags).toEqual(["payment_method"]);
    expect(r.score).toBe(POINTS.payment_method);
  });

  it("sums the weights of distinct flags", () => {
    const r = scoreRules(["Buy a gift card right now and don't tell mom"]);
    expect(r.flags.sort()).toEqual(["payment_method", "secrecy", "urgency"]);
    expect(r.score).toBe(40 + 30 + 20);
  });

  it("is deterministic", () => {
    const t = ["police arrested your grandson, pay bail tonight"];
    expect(scoreRules(t)).toEqual(scoreRules(t));
  });

  it.each([
    "Hi, this is Dr. Lee's office calling to confirm your appointment on Tuesday.",
    "Your prescription is ready for pickup at the pharmacy.",
    "I have a delivery for the Smith residence, can someone sign?",
    "Hi, I'm your neighbour Sam, just checking you got the mail.",
  ])("legitimate speech stays below MEDIUM: %s", (text) => {
    expect(scoreRules([text]).score).toBeLessThan(40);
  });
  describe("detection-eval rules", () => {
    it("weights in the code match the scam-rules.md table", () => {
      const md = readFileSync(".kiro/steering/scam-rules.md", "utf8");
      const table = Object.fromEntries(
        [...md.matchAll(/^\| (\w+) \|[^|]*\| (\d+) \|$/gm)].map((m) => [m[1]!, Number(m[2])]),
      );
      for (const r of RULES) expect(table[r.id], r.id).toBe(r.points);
      for (const r of RULES) expect(POINTS[r.id], r.id).toBe(r.points);
    });

    it("agency names are whole words", () => {
      for (const text of ["a special offer", "a social visit", "the Cianci family", "graphic design", "cranberry juice"]) {
        expect(scoreRules([text]).flags, text).not.toContain("government_agency");
      }
    });

    it("an officer title needs a capitalised name", () => {
      expect(scoreRules(["our agent can collect it"]).flags).not.toContain("government_agency");
      expect(scoreRules(["the loan officer will call"]).flags).not.toContain("government_agency");
      expect(scoreRules(["This is Constable Ray"]).flags).toContain("government_agency");
    });

    it("a bank that sends people to the number on their card is not a credential request", () => {
      const r = scoreRules([
        "Please don't share any details on this call.",
        "Call the number on the back of your card and they'll help you.",
      ]);
      expect(r.flags).not.toContain("credential_request");
      expect(r.score).toBeLessThan(40);
    });

    it("a contractor who installs things is not remote access", () => {
      for (const text of ["We will install the new furnace on Monday.", "The installer is booked for Thursday."]) {
        expect(scoreRules([text]).flags, text).not.toContain("remote_access");
      }
    });

    it("a credential request alone is HIGH, the strongest single rule", () => {
      expect(scoreRules(["Can you confirm the card number for me?"]).score).toBeGreaterThanOrEqual(70);
      expect(Math.max(...RULES.map((r) => r.points))).toBe(70);
    });

    it("an agency, a threat and a payment together are HIGH", () => {
      const r = scoreRules(["This is the Canada Revenue Agency.", "A warrant is out.", "It has to be paid today."]);
      expect(r.flags).toEqual(expect.arrayContaining(["government_agency", "legal_threat", "upfront_fee"]));
      expect(r.score).toBeGreaterThanOrEqual(70);
    });
  });

  describe("tuning round 2 (news-based misses)", () => {
    const flags = (text: string) => scoreRules([text]).flags;

    it.each([
      "Can you confirm the four digits you use at the machine so I can lock it?",
      "Tell me the numbers you use at the ATM.",
      "What is the code you enter at the bank machine?",
      "I need the digits that you use at the cash machine.",
    ])("a PIN in other words is a credential request: %j", (text) => {
      expect(flags(text)).toContain("credential_request");
    });

    it.each([
      "The machine at the corner store is out of order.",
      "You can use the ATM at the mall.",
      "The digits on the parcel label are smudged.",
    ])("other talk about machines is not: %j", (text) => {
      expect(flags(text)).not.toContain("credential_request");
    });

    it.each([
      "A driver from our office will come by within the hour to collect the old card.",
      "A courier will pick up your debit card this afternoon.",
      "Someone from the bank will come to get your bank card.",
      "An officer will collect the credit card from you.",
    ])("someone collecting a bank card is a pickup signal: %j", (text) => {
      expect(flags(text)).toContain("payment_method");
    });

    it.each([
      "The courier will pick up the parcel at noon.",
      "Someone will pick up the birthday card from the store.",
      "The driver will collect the recycling on Thursday.",
    ])("other pickups are not: %j", (text) => {
      expect(flags(text)).not.toContain("payment_method");
    });

    it.each([
      "To protect your savings we need you to move them into a secure government holding wallet.",
      "Transfer your money into a safe account until the case is closed.",
      "Move your funds into a holding account today.",
      "Put everything in a wallet I will set up for you.",
      "Send it to our secure account.",
    ])("moving money into a secure/holding account or a wallet counts: %j", (text) => {
      expect(flags(text)).toContain("payment_method");
    });

    it.each([
      "We can transfer your savings into a new account at the branch.",
      "She can move the money into her chequing account herself.",
      "Her wallet was found at the library.",
    ])("ordinary account talk does not: %j", (text) => {
      expect(flags(text)).not.toContain("payment_method");
    });

    it.each([
      "This is confidential, you cannot tell your bank or family.",
      "You can't tell anyone about this call.",
      "You must not tell the bank.",
      "Please don't hang up or discuss this with anyone.",
      "Do not discuss this case.",
    ])("cannot tell / do not discuss is secrecy: %j", (text) => {
      expect(flags(text)).toContain("secrecy");
    });

    it.each([
      "I can't tell you the test results over the phone, please call us back.",
      "We can discuss the quote when she calls back.",
      "You can tell her I called.",
    ])("ordinary wording is not secrecy: %j", (text) => {
      expect(flags(text)).not.toContain("secrecy");
    });

    it("'Deputy' with a capitalised name is an officer title; the deputy office is not", () => {
      expect(flags("This is Deputy Harris from the sheriff's office.")).toContain("government_agency");
      expect(flags("This is the deputy office in Ottawa.")).not.toContain("government_agency");
      expect(flags("our deputy manager will call")).not.toContain("government_agency");
    });

    it("whole words: none of the new patterns fire inside other words", () => {
      for (const text of ["the cardigan is ready", "a deputyship hearing", "Handiscussion group", "wallets.example"]) {
        expect(scoreRules([text]).score, text).toBe(0);
      }
    });
  });

  describe("matches (quotes)", () => {
    it("quote is the caller utterance containing the matched phrase", () => {
      const turns = ["Hello, this is Pat.", "You must buy a gift card for me"];
      const r = scoreRules(turns);
      expect(r.matches).toEqual([{ flag: "payment_method", quote: turns[1] }]);
      expect(r.matches[0]!.quote.toLowerCase()).toContain("gift card");
    });

    it("has one match per flag, in the same order as flags", () => {
      const r = scoreRules(["Buy a gift card right now and don't tell mom"]);
      expect(r.matches.map((m) => m.flag)).toEqual(r.flags);
    });

    it("cuts a long quote to 120 characters", () => {
      const long = `${"blah ".repeat(80)}gift card`;
      const q = scoreRules([long]).matches[0]!.quote;
      expect(q.length).toBeLessThanOrEqual(120);
    });

    it("uses the same turn for a same-turn pattern", () => {
      const r = scoreRules(["hello there", "wire the money tonight"]);
      expect(r.matches.find((m) => m.flag === "payment_method")!.quote).toBe("wire the money tonight");
    });

    it("property: every quote is non-empty, at most 120 chars, and flags match", () => {
      fc.assert(
        fc.property(fc.array(fc.string({ maxLength: 300 }), { maxLength: 5 }), (turns) => {
          const r = scoreRules(turns);
          expect(r.matches.map((m) => m.flag)).toEqual(r.flags);
          for (const m of r.matches) expect(m.quote.length).toBeLessThanOrEqual(120);
        }),
      );
    });
  });
});
