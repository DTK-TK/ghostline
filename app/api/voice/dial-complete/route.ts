/**
 * POST /api/voice/dial-complete
 *
 * The <Dial> action URL (audit fix #31). Twilio posts here when the leg to the
 * senior's phone is over (answered and finished, busy, no answer, failed).
 * Thin adapter: validates the signature and delegates to handleDialComplete()
 * (lib/dial-complete.ts). Responds with TwiML.
 */
import { validateTwilioRequest, twimlResponse } from "@/lib/twilio-validate";
import { errorFallbackTwiml } from "@/lib/twiml";
import { handleDialComplete } from "@/lib/dial-complete";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  let params: Record<string, string>;
  try {
    params = await validateTwilioRequest(req);
  } catch {
    return new Response("Forbidden", { status: 403 });
  }
  try {
    return twimlResponse(
      await handleDialComplete(params["CallSid"] ?? "", params["DialCallStatus"] ?? ""),
    );
  } catch {
    return twimlResponse(errorFallbackTwiml());
  }
}
