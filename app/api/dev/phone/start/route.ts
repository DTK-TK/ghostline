/**
 * POST /api/dev/phone/start
 *
 * Dev-only. Creates a calls row and returns the initial Ghostline greeting,
 * replicating the logic of /api/voice/incoming without Twilio signature
 * validation or TwiML.
 *
 * Returns 404 unless devToolsEnabled() (lib/dev-gate.ts), and 401 without the
 * dashboard passcode cookie (devAccessDenied).
 *
 * Body: { fromNumber: string, householdId: string (uuid) }
 * The household is picked by id (the dev phone dropdown), not by a phone number.
 * Response: { callSid: string; callId: string; reply: string; state: string }
 */

import { devAccessDenied } from "@/lib/dev-gate";
import {
  getHousehold,
  isTrustedContact,
  createCall,
} from "@/lib/db";
import { recordConnectedCall } from "@/lib/connected-call";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request): Promise<Response> {
  const denied = devAccessDenied(req);
  if (denied) return denied;

  try {
    const body = await req.json() as { fromNumber?: string; householdId?: string };
    const fromNumber = (body.fromNumber ?? "").trim();
    const householdId = (body.householdId ?? "").trim();

    if (!fromNumber || !UUID.test(householdId)) {
      return Response.json(
        { error: "fromNumber and a valid householdId are required" },
        { status: 400 },
      );
    }

    const household = await getHousehold(householdId);
    if (!household) {
      return Response.json(
        { error: "No household found for that id" },
        { status: 404 },
      );
    }

    const trusted = await isTrustedContact(household.id, fromNumber);

    // Generate a fake CallSid that is locally unique and clearly not real.
    const callSid = `DEV_${Date.now()}_${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

    if (trusted) {
      await createCall({
        household_id: household.id,
        call_sid: callSid,
        from_number: fromNumber,
        state: "completed",
        outcome: "transferred",
      });
      await recordConnectedCall({
        callSid,
        seniorPhone: household.senior_phone,
        reason: "known_contact",
        contact: { householdId: household.id, phone: fromNumber },
      });

      return Response.json({
        callSid,
        callId: null,     // will be re-read on first turn
        reply: `Trusted contact recognised. Connecting directly to the ${household.family_name} residence.`,
        state: "completed",
        trusted: true,
      });
    }

    const call = await createCall({
      household_id: household.id,
      call_sid: callSid,
      from_number: fromNumber,
      state: "screening",
    });

    const greeting =
      `You've reached the ${household.family_name} residence. ` +
      "This call is screened by Ghostline. " +
      "Please say your name and why you're calling.";

    return Response.json({
      callSid,
      callId: call.id,
      reply: greeting,
      state: "screening",
      trusted: false,
    });
  } catch (err) {
    console.error("[dev/phone/start] error:", err instanceof Error ? err.message : err);
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
}
