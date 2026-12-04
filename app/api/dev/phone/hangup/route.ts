/**
 * POST /api/dev/phone/hangup
 *
 * Dev-only. The caller hung up on /dev/phone: end the call on the server now,
 * through the same path as Twilio's status webhook (handleCallStatus with
 * "completed" -> finalizeCall), so the message SMS or scam alert goes out
 * within seconds instead of waiting for the stale-call sweep.
 *
 * Idempotent: a second hang-up, or one after the call already ended, only
 * re-runs finalizeCall, and every SMS is claimed at most once per recipient.
 * Only browser-phone calls (DEV_ sids) can be ended here, never a real Twilio
 * call or a simulation.
 *
 * Returns 404 unless devToolsEnabled() and 401 without the passcode cookie
 * (devAccessDenied). Body: { callSid }. Response: { ended: boolean }
 */
import { devAccessDenied } from "@/lib/dev-gate";
import { handleCallStatus } from "@/lib/voice-status";

export const runtime = "nodejs";
// after() work (alerts, report) may run past the reply, up to this many seconds (audit fix #5).
export const maxDuration = 30;

const DEV_SID = /^DEV_\d+_[A-Z0-9]{1,12}$/;

export async function POST(req: Request): Promise<Response> {
  const denied = devAccessDenied(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as { callSid?: unknown };
    const callSid = typeof body.callSid === "string" ? body.callSid.trim() : "";
    if (!DEV_SID.test(callSid)) {
      return Response.json({ error: "A /dev/phone callSid is required" }, { status: 400 });
    }
    const ended = await handleCallStatus(callSid, "completed");
    if (!ended) return Response.json({ error: "Call not found" }, { status: 404 });
    return Response.json({ ended: true });
  } catch (err) {
    console.error("[dev/phone/hangup] error:", err instanceof Error ? err.name : "error");
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
}
