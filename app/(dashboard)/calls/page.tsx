import type { Metadata } from "next";
import { loadCallsPage } from "@/lib/calls-list";
import { getFamilyMembers, getHousehold, getServedHouseholdId } from "@/lib/db";
import { weekRows } from "@/lib/calls-summary";
import { CallsTable } from "./calls-table";
import { CallsSummary } from "./calls-summary";
export const metadata: Metadata = { title: "Calls | Ghostline" };
export const dynamic = "force-dynamic";
export default async function CallsPage() {
  // Serves the demo household (is_demo), else the oldest household.
  const initial = await loadCallsPage();

  // For the summary's subtitle ("Sun residence") and for naming who answered a
  // callback. Read only; only first names and the last four digits leave the server.
  const householdId = await getServedHouseholdId().catch(() => null);
  const [household, members] = householdId
    ? await Promise.all([getHousehold(householdId).catch(() => null), getFamilyMembers(householdId).catch(() => [])])
    : [null, []];
  const memberHints = members.map((m) => ({ first: m.name.trim().split(/\s+/)[0] ?? m.name, last4: m.phone.replace(/\D/g, "").slice(-4) }));

  // Only sizes the loading placeholders; the browser works out the real numbers.
  const week = weekRows(initial.rows, Date.now());
  const hint = { anyThisWeek: week.length > 0, scamThisWeek: week.some((r) => r.level === "high") };

  return (
    <div className="space-y-4">
      <h1 className="m-0 text-[28px] font-semibold tracking-[-0.03em]">Calls</h1>
      <CallsSummary initial={initial} household={household?.family_name ?? null} members={memberHints} hint={hint} />
      <CallsTable initial={initial} />
    </div>
  );
}
