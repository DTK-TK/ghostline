/**
 * lib/providers/select.ts
 *
 * Which AI provider AI_PROVIDER selects: "gemini" (also when unset), "ollama",
 * "mock", or the unknown value as given. Pure and dependency-free, so the
 * startup log can use it without loading Twilio or Supabase, and the factory in
 * lib/providers/index.ts uses the same function, so the two always agree.
 */
export function selectedAIProviderName(env: Record<string, string | undefined> = process.env): string {
  return (env.AI_PROVIDER ?? "").trim().toLowerCase() || "gemini";
}