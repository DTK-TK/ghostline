/**
 * POST /api/voice/turn
 *
 * Twilio webhook after every <Gather> or <Redirect>. Thin adapter: validates
 * the signature, passes the speech to processTurn() (lib/turn.ts) and maps
 * the resulting state to TwiML. Any error returns errorFallbackTwiml.
 *
 * Twilio drops a webhook that takes more than 10 seconds, so the whole turn
 * races an 8 second deadline (lib/deadline.ts). Past it, the caller gets
 * errorFallbackTwiml (leave a message) instead of dead air. Alerts and the
 * fraud report are deferred with after() and never delay the reply
 * (audit fix #5).
 *
 * State-to-TwiML mapping:
 *   screening / initiated  replyTwiml (keep gathering), or holdTwiml when the
 *                          callback just started
 *   time_wasted            timeWasteTwiml
 *   verified / transferring connectTwiml
 *   connected              connectTwiml with the "putting you through" line
 *   scam_blocked           blockTwiml
 *   completed              messageTwiml (message, then end)
 */
import { validateTwilioRequest, twimlResponse } from "@/lib/twilio-validate";
import {
  replyTwiml,
  connectTwiml,
  blockTwiml,
  messageTwiml,
  timeWasteTwiml,
  silenceGoodbyeTwiml,
  errorFallbackTwiml,
  holdTwiml,
  goodbyeTwiml,
} from "@/lib/twiml";
import type { CallState } from "@/lib/db";
import { processTurn } from "@/lib/turn";
import { VERIFIED_REPLY } from "@/lib/safe-word-phase";
import { answerWithin } from "@/lib/deadline";

export const runtime = "nodejs";
// after() work (alerts, report) may run past the reply, up to this many seconds (audit fix #5).
export const maxDuration = 30;

export async function POST(req: Request): Promise<Response> {
  let params: Record<string, string>;
  try {
    params = await validateTwilioRequest(req);
  } catch {
    return new Response("Forbidden", { status: 403 });
  }

  try {
    return await answerWithin(
      () => answerTurn(params),
      () => twimlResponse(errorFallbackTwiml()),
      "voice turn",
    );
  } catch {
    return twimlResponse(errorFallbackTwiml());
  }
}

async function answerTurn(params: Record<string, string>): Promise<Response> {
  const result = await processTurn({
    callSid: params["CallSid"] ?? "",
    speech: params["SpeechResult"] ?? "",
    source: "twilio",
  });

  // Unknown CallSid or household: fail safe.
  if (result.kind === "not_found") return twimlResponse(errorFallbackTwiml());

  if (result.silenceHangup) return twimlResponse(silenceGoodbyeTwiml());

  // The engine ended the call (e.g. time-waster limit): goodbye, then hang up.
  if (result.hangup) return twimlResponse(goodbyeTwiml(result.reply));

  const baseUrl = process.env.PUBLIC_BASE_URL ?? "";
  const twilioNumber = process.env.TWILIO_PHONE_NUMBER ?? params["To"] ?? "";

  // The callback was just started: hold the caller while the family
  // member's phone rings. /api/voice/hold-check decides what happens next.
  if (result.hold && result.nextState === "screening") {
    return twimlResponse(holdTwiml(baseUrl, 1, result.reply));
  }

  return twimlResponse(
    buildTwiml(result.nextState, result.reply, baseUrl, result.household.senior_phone, twilioNumber),
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Map a call state to the correct TwiML response.
 * Terminal states (scam_blocked, completed, time_wasted) do not re-gather.
 */
function buildTwiml(
  state: CallState,
  reply: string,
  baseUrl: string,
  seniorPhone: string,
  twilioNumber: string,
): string {
  switch (state) {
    case "connected":
      // A confirmed callback put the caller through: its stored line, then the dial.
      return connectTwiml(seniorPhone, twilioNumber, baseUrl, { say: reply });

    case "verified":
    case "transferring":
      // Audit fix #29: the caller hears the verified line before the dial.
      return connectTwiml(seniorPhone, twilioNumber, baseUrl, { say: VERIFIED_REPLY });

    case "scam_blocked":
      return blockTwiml();

    case "completed":
      return messageTwiml();

    case "time_wasted":
      return timeWasteTwiml(reply, baseUrl);

    // All screening states: continue the conversation.
    case "initiated":
    case "screening":
    case "failed":
    default:
      return replyTwiml(reply, baseUrl);
  }
}
