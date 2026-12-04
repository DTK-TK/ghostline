/**
 * POST /api/voice/incoming
 *
 * First webhook Twilio hits when a call arrives on the Ghostline number.
 *
 * Fast path  - From is a trusted contact: <Dial> senior immediately.
 * Screen path - unknown caller: create calls row, speak opening line,
 *               open <Gather> pointing at /api/voice/turn.
 *
 * Must respond within 10 seconds (Twilio hard timeout): the work races an
 * 8 second deadline (lib/deadline.ts, audit fix #5).
 * On any error or timeout: return errorFallbackTwiml() so the caller never
 * hears silence.
 */
import { validateTwilioRequest, twimlResponse } from "@/lib/twilio-validate";
import { errorFallbackTwiml, greetingTwiml, connectTwiml } from "@/lib/twiml";
import { recordConnectedCall } from "@/lib/connected-call";
import {
  getHouseholdByPhone,
  isTrustedContact,
  upsertCall,
} from "@/lib/db";
import { answerWithin } from "@/lib/deadline";

export const runtime = "nodejs";
// after() work (alerts, report) may run past the reply, up to this many seconds (audit fix #5).
export const maxDuration = 30;

export async function POST(req: Request): Promise<Response> {
  let params: Record<string, string>;
  try {
    params = await validateTwilioRequest(req);
  } catch {
    // Reject invalid signatures with 403, no TwiML body needed.
    return new Response("Forbidden", { status: 403 });
  }

  try {
    return await answerWithin(
      () => answerIncoming(params),
      () => twimlResponse(errorFallbackTwiml()),
      "voice incoming",
    );
  } catch {
    return twimlResponse(errorFallbackTwiml());
  }
}

async function answerIncoming(params: Record<string, string>): Promise<Response> {
  const callSid = params["CallSid"] ?? "";
  const from = params["From"] ?? "";
  const to = params["To"] ?? "";
  const baseUrl = process.env.PUBLIC_BASE_URL ?? "";
  const twilioNumber = process.env.TWILIO_PHONE_NUMBER ?? to;

  // Look up the household by the Ghostline number that was dialled (households.twilio_number).
  // The call is put through to households.senior_phone, a different column.
  const household = await getHouseholdByPhone(to);
  if (!household) {
    // No household configured for this number: take a message silently.
    return twimlResponse(errorFallbackTwiml());
  }

  // Trusted contact? Ring straight through, no screening.
  const trusted = await isTrustedContact(household.id, from);
  if (trusted) {
    await upsertCall({
      household_id: household.id,
      call_sid: callSid,
      from_number: from,
      state: "completed",
      outcome: "transferred",
    });
    // A no-op on Twilio (<Dial> connects); recorded by the mock. Runs after the response.
    await recordConnectedCall({
      callSid,
      seniorPhone: household.senior_phone,
      reason: "known_contact",
      contact: { householdId: household.id, phone: from },
    });
    return twimlResponse(connectTwiml(household.senior_phone, twilioNumber, baseUrl));
  }

  // Unknown caller: create the call record (idempotent on Twilio retries, so a retry
  // gets the same greeting, not the voicemail fallback) and start screening.
  await upsertCall({
    household_id: household.id,
    call_sid: callSid,
    from_number: from,
    state: "screening",
  });

  return twimlResponse(greetingTwiml(household.family_name, baseUrl));
}