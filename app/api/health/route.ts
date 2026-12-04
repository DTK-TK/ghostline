/**
 * GET /api/health
 *
 * Public (excluded from the passcode gate in proxy.ts). One cheap Supabase read
 * so the free-tier project never pauses; returns {"ok":true} or 503 {"ok":false}
 * and nothing else. Logic in lib/health.ts.
 */
import { checkHealth } from "@/lib/health";

export const runtime = "nodejs";
// Must run on every request: a prerendered answer would not touch the database.
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const result = await checkHealth();
  return Response.json(result.body, {
    status: result.status,
    headers: { "Cache-Control": "no-store" },
  });
}
