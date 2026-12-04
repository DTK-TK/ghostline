/**
 * lib/alerts.ts
 *
 * SMS alert delivery for MEDIUM and HIGH risk calls.
 *
 * sendAlerts() is at-most-once: it inserts the alert_sent row first (unique
 * index call_events_alert_once) and sends the SMS only if the insert
 * succeeded, so it is safe to call more than once per call. The row records
 * the result ("sent" or "failed"); a failed send may be retried once by a later
 * trigger (audit fix #14).
 *
 * Two messages per call (both idempotent, keyed by channel + recipient):
 *
 *   1. RISK ALERT - sent to every family_members row with gets_alerts=true.
 *      Max 320 characters (two SMS segments, within carrier limits).
 *
 *   2. MONEY-MOVE CHECKLIST - sent to the same recipients when
 *      payment_method is set on the call. Reminds the senior of safe
 *      practices without accusing anyone.
 *
 * Both messages include the PUBLIC_BASE_URL dashboard link.
 *
 *   3. MESSAGE RELAY - sendMessageRelay(): a LOW or MEDIUM caller left a
 *      message. Same recipients, same at-most-once claim (alert_type
 *      "message"). lib/alert-call.ts never sends it and a risk alert for the
 *      same call.
 */

import { getTelephony } from "@/lib/providers";
import {
  getAlertRecipients,
  getHousehold,
  claimAlertEvent,
  setAlertStatus,
  getCallbackTargets,
} from "@/lib/db";
import { maskPhone } from "@/lib/phone";
import { publicBaseUrl } from "@/lib/base-url";
import { fitFields, fieldForSms, capSmsText, cleanSmsText, SMS_MAX } from "@/lib/sms-text";
import { safeWordSmsWord } from "@/lib/live-format";
import type { SafeWordResult } from "@/lib/live-status";
import type { AlertType, CallRow, RiskLevel } from "@/lib/db";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AlertContext {
  call: CallRow;
  /** Risk level at time of alert (medium or high). */
  level: RiskLevel;
  /** What the caller claimed their identity was, or null. */
  claimedIdentity: string | null;
  /** The kind of scam (lib/scam-type.ts), or absent. Said in the SMS as "Looks like a ...". */
  scamType?: string | null;
  /** Dollar / other amount mentioned, verbatim, or null. */
  requestedAmount: string | null;
  /** Payment method mentioned (e.g. "gift card"), or null. */
  paymentMethod: string | null;
  /** The safe word state, from safeWordResultFrom (lib/live-status.ts): the same one /live and the report show. */
  safeWordResult: SafeWordResult;
  /** "denied" | "confirmed" | "no_answer" | "pending" | "not initiated" */
  callbackResult: "denied" | "confirmed" | "no_answer" | "pending" | "not initiated";
}

// ---------------------------------------------------------------------------
// Message builders
// ---------------------------------------------------------------------------

/**
 * Build the primary risk-alert SMS body.
 * Kept to <= 320 characters for predictable two-segment delivery.
 */
export function buildAlertSms(
  context: AlertContext,
  dashboardUrl: string,
): string {
  const { level, claimedIdentity, requestedAmount, paymentMethod, safeWordResult, callbackResult } = context;
  // Our own fixed wording (ASCII), never caller text. "suspicious call" adds nothing, so it is left out.
  const type =
    context.scamType && context.scamType !== "suspicious call" ? `Looks like a ${context.scamType}. ` : "";
  const tag = level === "critical" ? "HIGH" : level.toUpperCase();

  // The SIMULATED prefix and the link count toward the limit. Only the
  // caller-derived fields shrink; the link goes last and is never cut.
  const prefix = context.call.is_simulated ? "SIMULATED: " : "";
  const suffix = ` ${dashboardUrl}`;

  const text = fitFields(
    { who: claimedIdentity, amount: requestedAmount, payment: paymentMethod },
    (f) =>
      `${prefix}GHOSTLINE ${tag}: ${type}Caller claims to be ${f.who}. ` +
      `Amount: ${f.amount}. Payment: ${f.payment}. ` +
      `Safe word: ${safeWordSmsWord(safeWordResult)}. Callback: ${callbackResult}.`,
    suffix.length,
  );
  return text + suffix;
}

export type PaymentBranch = "gift_card" | "transfer" | "courier" | "other";

/** Pick the step set from the payment method (whole-word match). */
export function paymentBranch(paymentMethod: string | null | undefined): PaymentBranch {
  const p = ` ${(paymentMethod ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  if (/ (gift cards?|giftcards?|itunes|steam|google play) /.test(p)) return "gift_card";
  if (/ (crypto|cryptocurrency|bitcoin|btc|ethereum|wire|wires|transfer|etransfer|interac|zelle|venmo) /.test(p) || / e transfer /.test(p)) {
    return "transfer";
  }
  if (/ (courier|pickup|runner|driver|cash) /.test(p)) return "courier";
  return "other";
}

const STEP_3: Record<PaymentBranch, string> = {
  gift_card: "Gift card: keep the card and receipt, call the issuer now.",
  transfer: "If money moved, ask the bank to stop or recall it now.",
  courier: "Hand nothing to any courier or driver.",
  other: "If money moved, call the bank or card issuer now.",
};

/**
 * Build the money-move checklist SMS (numbered steps chosen by payment method).
 * Contains no caller-derived text: the payment method only selects a branch.
 * Names come from the household and are cleaned and capped anyway. The link
 * is appended last and never cut. At most SMS_MAX characters when the link
 * itself fits.
 */
export function buildChecklistSms(
  familyName: string,
  contactName: string | null | undefined,
  paymentMethod: string | null | undefined,
  link: string,
  opts: { simulated?: boolean } = {},
): string {
  const branch = paymentBranch(paymentMethod);
  // Audit fix #12: the same marker as the risk alert; it counts toward the limit.
  const prefix = opts.simulated ? "SIMULATED: " : "";
  const family = fieldForSms(familyName, 20, "");
  const suffix = ` ${link}`;
  let max = 30;
  let text = "";
  for (;;) {
    const contact = fieldForSms(contactName, max, "a family member");
    text =
      `${prefix}GHOSTLINE STEPS${family ? ` (${family} home)` : ""}: ` +
      `1) Call ${contact} first. 2) Send no more money. ` +
      `3) ${STEP_3[branch]} 4) Keep receipts and this link.`;
    if (text.length + suffix.length <= SMS_MAX || max <= 6) break;
    max -= 1;
  }
  return text + suffix;
}

// ---------------------------------------------------------------------------
// Message relay (LOW / MEDIUM caller left a message)
// ---------------------------------------------------------------------------

export interface MessageContext {
  call: CallRow;
  /** "low" or "medium". Anything else is reported as LOW. */
  level: RiskLevel | null;
  /** Who the caller said they are (already validated), or null. */
  claimedIdentity: string | null;
  /** 1-2 sentences of what they said. Caller-derived: cleaned and capped here. */
  summary: string;
}

/** Titles whose full stop does not end a sentence. */
const TITLE = /\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|Prof)\.$/;

/** The first one or two sentences of `text`. "Dr. Lee" and "Mrs. Whitfield" are not split. */
export function firstSentences(text: string, count = 2): string {
  const parts = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [];
  const sentences: string[] = [];
  for (const part of parts) {
    const last = sentences.length - 1;
    if (last >= 0 && TITLE.test(sentences[last]!.trimEnd())) sentences[last] += part;
    else sentences.push(part);
  }
  return sentences.slice(0, count).join(" ").replace(/\s+/g, " ").trim();
}

/**
 * GHOSTLINE MESSAGE for Grandma from <who> (<***1234>): "<summary>". Risk: LOW. <link>
 * ASCII only, at most SMS_MAX characters, the link appended last and never cut,
 * SIMULATED: prefix for simulated calls. The summary shrinks first, then the name.
 * Carries nothing about the safe word.
 */
export function buildMessageSms(context: MessageContext, dashboardUrl: string): string {
  const prefix = context.call.is_simulated ? "SIMULATED: " : "";
  const risk = context.level === "medium" ? "MEDIUM" : "LOW";
  const masked = maskPhone(context.call.from_number);
  const suffix = ` ${dashboardUrl}`;
  // A closing full stop is dropped: the template adds its own after the quote.
  const summaryText = cleanSmsText(firstSentences(context.summary)).replace(/\.+$/, "") || "No details given";
  let whoMax = 40;
  let summaryMax = summaryText.length;
  for (;;) {
    const who = fieldForSms(context.claimedIdentity, whoMax, "unknown caller");
    const summary = cleanSmsText(capSmsText(summaryText, summaryMax)) || "...";
    const text = `${prefix}GHOSTLINE MESSAGE for Grandma from ${who} (${masked}): "${summary}". Risk: ${risk}.`;
    if (text.length + suffix.length <= SMS_MAX) return text + suffix;
    if (summaryMax > 20) summaryMax -= 1;
    else if (whoMax > 6) whoMax -= 1;
    else return text.slice(0, Math.max(0, SMS_MAX - suffix.length)) + suffix;
  }
}

/** Send the message SMS to every family member who gets alerts. Once per recipient. */
export async function sendMessageRelay(context: MessageContext): Promise<void> {
  const recipients = await getAlertRecipients(context.call.household_id);
  if (recipients.length === 0) return;
  const body = buildMessageSms(context, `${publicBaseUrl()}/calls/${context.call.id}`);
  const telephony = getTelephony();
  const level: RiskLevel = context.level === "medium" ? "medium" : "low";
  for (const member of recipients) {
    try {
      await sendOnce(telephony, { call: context.call, level }, member, "message", body);
    } catch (err) {
      console.error("[alerts] message recipient failed:", maskPhone(member.phone), err instanceof Error ? err.name : "error");
    }
  }
}
// ---------------------------------------------------------------------------
// Main function
// ---------------------------------------------------------------------------

/**
 * Send SMS alerts for a completed MEDIUM or HIGH call.
 * Safe to call multiple times - already-sent alerts are skipped.
 */
export async function sendAlerts(context: AlertContext): Promise<void> {
  const { call, paymentMethod } = context;

  const household = await getHousehold(call.household_id);
  if (!household) throw new Error(`Household not found: ${call.household_id}`);

  const recipients = await getAlertRecipients(call.household_id);
  if (recipients.length === 0) return;

  const baseUrl = publicBaseUrl();
  const dashboardUrl = `${baseUrl}/calls/${call.id}`;

  const telephony = getTelephony();

  const alertBody    = buildAlertSms(context, dashboardUrl);
  let contactName: string | null = null;
  if (paymentMethod) {
    try {
      contactName = (await getCallbackTargets(household.id))[0]?.name ?? null;
    } catch {
      console.error("[alerts] could not load callback targets");
    }
  }
  const checklistBody = paymentMethod
    ? buildChecklistSms(household.family_name, contactName, paymentMethod, dashboardUrl, {
        simulated: call.is_simulated,
      })
    : null;

  for (const member of recipients) {
    // The two messages are independent: one failing must not skip the other,
    // and one recipient failing must not stop the others. Log nothing sensitive.
    const messages: Array<["risk" | "checklist", string]> = [["risk", alertBody]];
    if (checklistBody) messages.push(["checklist", checklistBody]);
    for (const [alertType, body] of messages) {
      try {
        await sendOnce(telephony, context, member, alertType, body);
      } catch (err) {
        console.error(
          "[alerts] recipient failed:",
          maskPhone(member.phone),
          alertType,
          err instanceof Error ? err.name : "error",
        );
      }
    }
  }
}
/**
 * Claim the alert (insert alert_sent as "sending"), then send the SMS only if
 * the claim succeeded, and record the result (audit fix #14):
 *   sent    the SMS was handed to the provider
 *   failed  the provider threw. The row stays, marked "failed", and the next
 *           trigger (another HIGH turn, the end of the call) may claim it for
 *           one retry. A second failure is final.
 * A claim that already exists as sending or sent means: skip.
 */
async function sendOnce(
  telephony: ReturnType<typeof getTelephony>,
  context: Pick<AlertContext, "call" | "level">,
  member: { id: string; phone: string },
  alertType: AlertType,
  body: string,
): Promise<void> {
  const claimed = await claimAlertEvent({
    call_id: context.call.id,
    type: "alert_sent",
    payload: {
      type: "alert_sent",
      channel: "sms",
      recipient: maskPhone(member.phone),
      recipient_id: member.id,
      alert_type: alertType,
      level: context.level,
      status: "sending",
      attempts: 1,
    },
  });
  if (!claimed) return;
  try {
    await telephony.sendSms(member.phone, body);
  } catch (err) {
    await recordStatus(context.call.id, alertType, member.id, "failed");
    throw err;
  }
  await recordStatus(context.call.id, alertType, member.id, "sent");
}

/** Best effort: a status that cannot be written must not undo or repeat a send. */
async function recordStatus(
  callId: string,
  alertType: AlertType,
  recipientId: string,
  status: "sent" | "failed",
): Promise<void> {
  try {
    await setAlertStatus(callId, alertType, recipientId, status);
  } catch (err) {
    console.error("[alerts] could not record alert status:", status, err instanceof Error ? err.name : "error");
  }
}