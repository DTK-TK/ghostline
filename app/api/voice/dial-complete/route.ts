/**
 * POST /api/voice/dial-complete
 *
 * The <Dial> action URL (audit fix #31). Twilio posts here when the leg to the
 * senior's phone is over (answered and finished, busy, no answer, failed).
 * Thin adapter: validates the signature and delegates to handleDialComplete()
 * (lib/dial-complete.ts). Responds with TwiML. Any error or an 8 second
 * deadline (audit fix #5) returns errorFallbackTwiml.
 */
import { validateTwilioRequest, twimlResponse } from "@/lib/twilio-validate";
import { errorFallbackTwiml } from "@/lib/twiml";
import { handleDialComplete } from "@/lib/dial-complete";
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
      async () =>
        twimlResponse(await handleDialComplete(params["CallSid"] ?? "", params["DialCallStatus"] ?? "")),
      () => twimlResponse(errorFallbackTwiml()),
      "voice dial-complete",
    );
  } catch {
    return twimlResponse(errorFallbackTwiml());
  }
}