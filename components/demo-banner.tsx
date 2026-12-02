import { DEMO_BANNER_TEXT, isDemoMode } from "@/lib/demo-mode";

/**
 * Shown above every page when DEMO_MODE=true, nothing otherwise. Rendered by the
 * root layout. DEMO_MODE is set on the deployment, so Vercel has it at build
 * time too.
 */
export function DemoBanner() {
  if (!isDemoMode()) return null;
  return (
    <div
      role="note"
      data-testid="demo-banner"
      className="border-b border-amber-500/40 bg-amber-950 px-4 py-2 text-center text-base font-medium text-amber-100"
    >
      {DEMO_BANNER_TEXT}
    </div>
  );
}