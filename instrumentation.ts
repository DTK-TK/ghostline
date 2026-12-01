export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertProductionProviders } = await import("./lib/providers/assert");
    assertProductionProviders();
    // Dev only: say once which AI provider the server will use. No key, no values.
    if (process.env.NODE_ENV === "development") {
      const { startupProviderLine } = await import("./lib/ai-turn-log");
      console.log(startupProviderLine());
    }
  }
}
