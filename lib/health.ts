/**
 * lib/health.ts
 *
 * Logic of GET /api/health: one cheap read from Supabase, so a scheduled ping
 * (.github/workflows/keepalive.yml) keeps the free-tier project from pausing
 * after a week without traffic.
 *
 * Public on purpose (no passcode), so it returns nothing but { ok: true } or
 * { ok: false }: no data, no row counts, no error text, no configuration. The
 * read is a HEAD request for one row of `households`, so no row is sent back.
 *
 * Because anyone can call it, a good answer is remembered for 10 seconds per
 * server instance: a burst of requests costs one database read.
 */
import { adminDb } from "@/lib/db";

export interface HealthResult {
  status: 200 | 503;
  body: { ok: boolean };
}

export const HEALTH_TIMEOUT_MS = 5000;
export const HEALTH_CACHE_MS = 10_000;

export interface HealthDeps {
  /** One cheap read. Resolves when the database answered; rejects or returns an error if not. */
  ping(): Promise<{ error: unknown }>;
  now(): number;
  timeoutMs?: number;
}

const defaultDeps: HealthDeps = {
  ping: async () => {
    const { error } = await adminDb().from("households").select("id", { head: true }).limit(1);
    return { error };
  },
  now: () => Date.now(),
};

let okUntil = 0;

/** Test helper: forget the remembered good answer. */
export function resetHealthCache(): void {
  okUntil = 0;
}

export async function checkHealth(deps: HealthDeps = defaultDeps): Promise<HealthResult> {
  const now = deps.now();
  if (now < okUntil) return { status: 200, body: { ok: true } };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      deps.ping(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), deps.timeoutMs ?? HEALTH_TIMEOUT_MS);
      }),
    ]);
    if (result.error) throw new Error("database error");
    okUntil = now + HEALTH_CACHE_MS;
    return { status: 200, body: { ok: true } };
  } catch (err) {
    // Name only: never the message, which could carry a URL or a key fragment.
    console.error("[health] failed:", err instanceof Error ? err.name : "error");
    return { status: 503, body: { ok: false } };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
