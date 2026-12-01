/**
 * POST /api/simulate/step { callSid, index }
 * Passcode-checked by proxy.ts. Logic in lib/simulator/handlers.ts.
 */

import { handleStep } from "@/lib/simulator/handlers";
import { readJson, toResponse } from "@/lib/simulator/respond";

export const runtime = "nodejs";
// after() work (alerts, report) may run past the reply, up to this many seconds (audit fix #5).
export const maxDuration = 30;

export async function POST(req: Request): Promise<Response> {
  return toResponse(await handleStep(await readJson(req)));
}
