/**
 * POST /api/voice/hold-check?n=1..4
 *
 * The caller-side hold loop. While the family member's phone rings, the turn
 * route sends the caller here (Pause 10, then Redirect). Each pass either waits
 * again, gives up after four passes (about 45 s), or moves on with the result.
 * Signature validated; logic in lib/callback.ts; any error or an 8 second
 * deadline (audit fix #5) returns safe TwiML.
 */
import { validateTwilioRequest, twimlResponse } from "@/lib/twilio-validate";
import { errorFallbackTwiml } from "@/lib/twiml";
import { handleHoldCheck } from "@/lib/callback";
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
      async () => {
        const xml = await handleHoldCheck({
          callSid: params["CallSid"] ?? "",
          n: new URL(req.url).searchParams.get("n"),
          baseUrl: process.env.PUBLIC_BASE_URL ?? "",
          twilioNumber: process.env.TWILIO_PHONE_NUMBER ?? params["To"] ?? "",
        });
        return twimlResponse(xml ?? errorFallbackTwiml());
      },
      () => twimlResponse(errorFallbackTwiml()),
      "voice hold-check",
    );
  } catch {
    return twimlResponse(errorFallbackTwiml());
  }
}