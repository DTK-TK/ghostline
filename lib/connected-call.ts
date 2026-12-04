/**
 * lib/connected-call.ts
 *
 * recordConnectedCall(): tell the telephony provider a call was put through to
 * the resident. Twilio does nothing (the <Dial> TwiML connects the call);
 * MockTelephony writes a "connected_call" row that /dev/phone shows.
 *
 * Called from processTurn (safe word correct) and the two trusted-contact
 * paths (/api/voice/incoming and /api/dev/phone/start). Best effort and after
 * the response: it never fails or slows the call.
 */
import { getContactsForHousehold } from "@/lib/db";
import { getTelephony } from "@/lib/providers";
import { cleanClaimedName, safeClaimedIdentity } from "@/lib/claimed-identity";
import { deferWork } from "@/lib/defer";
import type { ConnectInfo } from "@/lib/providers/telephony";

const RELATIONS = new Set(["grandson", "granddaughter", "grandchild", "son", "daughter", "child"]);

/** "Emma", "her grandson", or null (shown as "a family member"). */
export function connectedName(claimedIdentity: string | null | undefined): string | null {
  const name = cleanClaimedName(claimedIdentity);
  if (name) return name;
  const label = safeClaimedIdentity(claimedIdentity);
  return label && RELATIONS.has(label) ? `her ${label}` : null;
}

export async function recordConnectedCall(args: {
  callSid: string;
  seniorPhone: string;
  reason: ConnectInfo["reason"];
  /** Safe word path: the caller's claim. */
  claimedIdentity?: string | null;
  /** Known-contact path: the contact's name is looked up from this. */
  contact?: { householdId: string; phone: string };
}): Promise<void> {
  await deferWork("connected call", async () => {
    let name = connectedName(args.claimedIdentity);
    if (args.contact) {
      const contacts = await getContactsForHousehold(args.contact.householdId);
      name = contacts.find((c) => c.phone === args.contact!.phone)?.name ?? null;
    }
    await getTelephony().connectCall(args.callSid, args.seniorPhone, { name, reason: args.reason });
  });
}
