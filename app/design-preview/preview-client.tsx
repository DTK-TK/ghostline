"use client";

/**
 * Design preview: the redesigned views filled with the exact sample data of the
 * mockups in docs/design/redesign, for side-by-side comparison. Only reachable
 * with DESIGN_PREVIEW=true (see page.tsx). No database, no real data.
 */
import { LiveView } from "@/app/(dashboard)/live/live-view";
import { SimulateButton } from "@/app/(dashboard)/live/simulate-button";
import { InputBar } from "@/app/dev/phone/input-bar";
import { PhoneView } from "@/app/dev/phone/phone-view";
import type { LiveViewModel } from "@/lib/live-view-model";
import type { SmsView } from "@/lib/sms-view";

const LIVE: LiveViewModel = {
  claim: "her grandson",
  level: "high",
  levelLabel: "High risk",
  levelColor: "#f87171",
  barColor: "#ef4444",
  score: 100,
  timeWasted: "00:32",
  statusLine: "In progress \u00B7 simulated \u00B7 \u00B7\u00B7\u00B7\u00B7 0000",
  live: true,
  simulated: true,
  reasonsTitle: "Why it's high risk",
  steps: [
    { id: "a", title: "Screened", detail: "Unknown number claiming to be family", state: "done" },
    { id: "b", title: "Safe word asked", detail: "No answer given", state: "done" },
    { id: "c", title: "Callback: \u201Cnot me\u201D", detail: "The real grandchild pressed 1", state: "failed" },
    { id: "d", title: "Grandma is stalling", detail: "Ends politely at 3:00", state: "current" },
    { id: "e", title: "Family alert", detail: "Sends when the call ends", state: "pending" },
  ],
  lines: [
    { id: "1", speaker: "caller", text: "Grandma it's me, I'm in trouble. I was in an accident and I'm in jail." },
    { id: "2", speaker: "ghostline", text: "What's the family word?" },
    { id: "3", speaker: "caller", text: "I need bail money right now. Please buy gift cards and don't tell mom or dad." },
    { id: "4", speaker: "ghostline", text: "Oh dear, hold on, I can't find my glasses. Marmalade, get off the phone table!" },
    { id: "5", speaker: "caller", text: "Hello? Are you still there? I need your help right now." },
    { id: "6", speaker: "ghostline", text: "Oh goodness, that kettle is boiling right over. Hold on a tiny second, dear." },
  ],
  reasons: [
    { id: "1", label: "Emergency story", detail: "\u201CI was in an accident and I'm in jail.\u201D" },
    { id: "2", label: "Family says no", detail: "Callback: the real grandchild pressed 1" },
    { id: "3", label: "Gift cards", detail: "\u201CPlease buy gift cards\u2026\u201D" },
    { id: "4", label: "Secrecy", detail: "\u201C\u2026don't tell mom or dad.\u201D" },
  ],
};

const SCENARIOS = [
  { id: "grandparent", label: "Grandparent scam" },
  { id: "cra", label: "CRA tax scam" },
  { id: "bank", label: "Bank and tech support scam" },
  { id: "doctor", label: "Legitimate doctor's office" },
  { id: "real", label: "Real grandchild with the safe word" },
];

export function LivePreview() {
  return (
    <LiveView
      vm={LIVE}
      staggerCount={6}
      reportHref="/reports/preview"
      controls={<SimulateButton scenarios={SCENARIOS} />}
    />
  );
}

const base = { simulated: true, level: null, title: null, lines: [] as string[], link: null };
const ALERT: SmsView = {
  ...base,
  kind: "alert",
  level: "HIGH",
  headline: "High-risk call to Grandma.",
  text: "Looks like a grandparent scam: caller says he's her grandson and wants bail money in gift cards.",
  link: "#",
};
const STEPS: SmsView = {
  ...base,
  kind: "steps",
  headline: null,
  title: "What to do now",
  text: "",
  lines: [
    "1. Call Grandma first.",
    "2. Send no more money.",
    "3. Gift card bought? Keep the card and receipt, call the issuer.",
    "4. Keep this link for the report.",
  ],
};

export function PhonePreview() {
  const noop = () => undefined;
  return (
    <PhoneView
      family="Sun"
      subLine={"00:41 \u00B7 screened by Ghostline"}
      inCall
      risk={{ label: "High risk \u00B7 100", color: "#f87171" }}
      onHangUp={noop}
      staggerCount={5}
      emptyHint=""
      messages={[
        { id: "1", speaker: "ghostline", text: "You've reached the Sun residence. This call is screened by Ghostline. Please say your name and why you're calling." },
        { id: "2", speaker: "caller", text: "Hi grandma, it's your grandson. I got arrested and I need bail money tonight. Please don't tell mom." },
        { id: "3", speaker: "ghostline", text: "Oh, my kettle is whistling loudly on the stove, dear." },
        { id: "4", speaker: "caller", text: "Grandma please, I need you to go buy gift cards right now." },
        { id: "5", speaker: "ghostline", text: "Could you spell your name slowly for me, please? I am writing it down." },
      ]}
      input={
        <InputBar
          text=""
          onTextChange={noop}
          onSend={noop}
          sending={false}
          voiceSupported
          listening={false}
          onToggleTalk={noop}
          interim=""
          note=""
        />
      }
      alertName="Alex"
      sms={[
        { id: "s1", view: ALERT },
        { id: "s2", view: STEPS },
      ]}
      smsStamp={"Today 9:04 PM \u00B7 simulated"}
      smsStagger
    />
  );
}
