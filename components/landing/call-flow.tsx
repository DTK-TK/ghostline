import { ArrowDown, ArrowRight, BellRing, Hourglass, KeyRound, PhoneCall, Voicemail } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

export interface CallFlowStep {
  title: string;
  text: string;
  Icon: LucideIcon;
}

/** The five things that happen to a call, in order. Shown on the landing page. */
export const CALL_FLOW: readonly CallFlowStep[] = [
  {
    title: "Screen",
    text: "Ghostline answers first and asks every unknown caller who they are and why they are calling.",
    Icon: Voicemail,
  },
  {
    title: "Safe word",
    text: "Anyone who claims to be family must say the family safe word. A cloned voice cannot know it.",
    Icon: KeyRound,
  },
  {
    title: "Callback to the real grandchild",
    text: "Ghostline phones the real family member. Press 1 means it is not them. Press 2 means it is.",
    Icon: PhoneCall,
  },
  {
    title: "Time-waster grandma",
    text: "A scam call gets a slow, chatty grandmother who keeps the caller busy for up to three minutes.",
    Icon: Hourglass,
  },
  {
    title: "Family alert + fraud report",
    text: "The family gets a text with a link, and a report ready to file. Nothing is filed for them.",
    Icon: BellRing,
  },
];

export function CallFlow() {
  return (
    <ol className="grid gap-4 lg:grid-cols-5 lg:gap-8" aria-label="What happens to an unknown call">
      {CALL_FLOW.map(({ title, text, Icon }, i) => (
        <li key={title} className="relative flex flex-col items-stretch gap-2">
          <Card className="h-full">
            <CardContent className="flex h-full flex-col gap-3">
              <div className="flex items-center gap-3">
                <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-muted">
                  <Icon aria-hidden="true" className="size-6" />
                </span>
                <span className="font-mono text-base text-muted-foreground">Step {i + 1}</span>
              </div>
              <h3 className="text-lg leading-snug font-semibold">{title}</h3>
              <p className="text-base text-muted-foreground">{text}</p>
            </CardContent>
          </Card>
          {i < CALL_FLOW.length - 1 ? (
            <>
              <ArrowDown aria-hidden="true" className="mx-auto size-6 text-muted-foreground lg:hidden" />
              <ArrowRight
                aria-hidden="true"
                className="absolute top-14 -right-7 hidden size-6 text-muted-foreground lg:block"
              />
            </>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
