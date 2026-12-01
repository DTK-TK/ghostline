/**
 * lib/defer.ts
 *
 * deferWork(): run slow side effects (alert SMS, fraud report) after the
 * webhook has answered Twilio (audit fix #5).
 *
 * Inside a request it uses after() from next/server, so the response goes out
 * first and the work keeps running until the route's max duration. Outside a
 * request scope (a script, or a unit test of a lib function) after() throws;
 * then the work runs inline so callers still get a finished result.
 *
 * The work never throws into the caller. A failure is logged by name only (no
 * phone numbers, no message text).
 */
import { after } from "next/server";

export async function deferWork(label: string, work: () => Promise<unknown>): Promise<void> {
  const safe = async (): Promise<void> => {
    try {
      await work();
    } catch (err) {
      console.error(`[defer] ${label} failed:`, err instanceof Error ? err.name : "error");
    }
  };
  try {
    after(safe);
    return;
  } catch {
    // No request scope: fall through and run it here.
  }
  await safe();
}