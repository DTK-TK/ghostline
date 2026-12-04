/**
 * app/dev/phone/page.tsx
 *
 * Dev-only server wrapper. 404 unless devToolsEnabled() (local development,
 * ENABLE_DEV_TOOLS=true, or DEMO_MODE=true), and a redirect to /unlock without
 * the dashboard passcode cookie. The senior's number is masked before it is
 * passed to the browser.
 * Renders the browser phone client component.
 */

import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import PhoneClient from "./phone-client";
import { AppShell } from "@/components/site/app-shell";
import { devPageAccess } from "@/lib/dev-gate";
import { DASHBOARD_COOKIE, UNLOCK_PATH } from "@/lib/dashboard-auth";
import { maskPhone } from "@/lib/phone";
import { adminDb } from "@/lib/db";
import { HouseholdSchema } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function DevPhonePage() {
  const access = devPageAccess((await cookies()).get(DASHBOARD_COOKIE)?.value);
  if (access === "not_found") notFound();
  if (access === "unlock") redirect(`${UNLOCK_PATH}?next=${encodeURIComponent("/dev/phone")}`);

  // Load households so the user can pick one from a dropdown.
  const { data, error } = await adminDb()
    .from("households")
    .select("id, family_name, senior_phone")
    .order("created_at", { ascending: true })
    .limit(20);

  if (error) {
    return (
      <AppShell active="try">
        <p style={{ color: "#f87171" }}>Database error: {error.message}</p>
      </AppShell>
    );
  }

  // Who gets the alerts per household, for the family phone and its person switch.
  // Numbers are masked here exactly like the inbox masks to_number, so the
  // browser can match each text to its recipient without the full number.
  const { data: members } = await adminDb()
    .from("family_members")
    .select("household_id, name, phone, gets_alerts")
    .eq("gets_alerts", true)
    .order("name", { ascending: true });
  const alertMembers = new Map<string, { name: string; phone: string }[]>();
  for (const m of members ?? []) {
    if (typeof m.household_id !== "string" || typeof m.name !== "string" || typeof m.phone !== "string") continue;
    const list = alertMembers.get(m.household_id) ?? [];
    list.push({ name: m.name, phone: maskPhone(m.phone) });
    alertMembers.set(m.household_id, list);
  }

  // Mask on the server: the full number never reaches the browser.
  const households = (data ?? []).map((row) => {
    const h = HouseholdSchema.pick({ id: true, family_name: true, senior_phone: true }).parse(row);
    return { ...h, senior_phone: maskPhone(h.senior_phone), alert_members: alertMembers.get(h.id) ?? [] };
  });
  return (
    <AppShell active="try">
      <PhoneClient households={households} />
    </AppShell>
  );
}
