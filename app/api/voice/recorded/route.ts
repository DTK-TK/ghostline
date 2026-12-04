/**
 * POST /api/voice/recorded
 *
 * The voicemail <Record> action URL (lib/twiml.ts RECORDED_PATH). Twilio posts
 * here once the caller has left a message. The call is over: answer <Hangup/>.
 *
 * Without this route Twilio would use its default action, the current document
 * URL, and re-post to the webhook that asked for the message, which asked again.
 * Validates X-Twilio-Signature like every voice webhook. The recording itself
 * stays in Twilio; nothing is stored or logged here.
 */
import { validateTwilioRequest, twimlResponse } from "@/lib/twilio-validate";
import { hangupTwiml } from "@/lib/twiml";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  try {
    await validateTwilioRequest(req);
  } catch {
    return new Response("Forbidden", { status: 403 });
  }
  return twimlResponse(hangupTwiml());
}
