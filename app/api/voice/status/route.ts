/**
 * POST /api/voice/status
 *
 * Twilio StatusCallback webhook, fired when a call leg reaches a terminal
 * status (completed, busy, failed, no-answer, canceled).
 *
 * Thin adapter: validates the Twilio signature and delegates to
 * handleCallStatus() (lib/voice-status.ts). Responds 204 with no body.
 * On error it returns 500 so Twilio retries the status callback. Past the
 * 8 second deadline (audit fix #5) it also returns 500: the update is not
 * known to have finished, and handleCallStatus is safe to repeat.
 */
import { validateTwilioRequest } from "@/lib/twilio-validate";
import { handleCallStatus } from "@/lib/voice-status";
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
        // Unknown SIDs (trusted-contact calls have no row) are ignored.
        await handleCallStatus(params["CallSid"] ?? "", params["CallStatus"] ?? "completed");
        return new Response(null, { status: 204 });
      },
      () => new Response("Internal Server Error", { status: 500 }),
      "voice status",
    );
  } catch {
    return new Response("Internal Server Error", { status: 500 });
  }
}