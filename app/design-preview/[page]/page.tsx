import { notFound } from "next/navigation";
import { AppShell } from "@/components/site/app-shell";
import { LivePreview, PhonePreview } from "../preview-client";

export const dynamic = "force-dynamic";

/** Mockup sample data for visual comparison. 404 unless DESIGN_PREVIEW=true. */
export default async function DesignPreview({ params }: { params: Promise<{ page: string }> }) {
  if (process.env.DESIGN_PREVIEW !== "true") notFound();
  const { page } = await params;
  if (page === "live") {
    return (
      <AppShell active="live">
        <LivePreview />
      </AppShell>
    );
  }
  if (page === "try") {
    return (
      <AppShell active="try">
        <PhonePreview />
      </AppShell>
    );
  }
  notFound();
}
