/**
 * lib/dial-complete.ts
 *
 * Logic of the <Dial> action webhook (audit fix #31). The call row is closed
 * (ended_at set) as soon as the dial leg is over, so a trusted or verified call
 * does not look active on /live until the 15 minute window runs out.
 *
 * The state and outcome already stored are kept (see lib/voice-status.ts). A
 * dial that was not answered (busy, no-answer, failed, canceled) gets the
 * "leave a message" reply instead of a silent hang-up.
 */
import { handleCallStatus } from "@/lib/voice-status";
import { hangupTwiml, messageTwiml } from "@/lib/twiml";

const ANSWERED = ["completed", "answered"];

export async function handleDialComplete(callSid: string, dialStatus: string): Promise<string> {
  // Unknown CallSids (no row) are ignored by handleCallStatus.
  if (callSid) await handleCallStatus(callSid, "completed");
  return ANSWERED.includes(dialStatus.toLowerCase()) ? hangupTwiml() : messageTwiml();
}