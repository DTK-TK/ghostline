/**
 * lib/scoring/ai.ts
 *
 * Thin adapter between lib/conversation.ts and the AI provider layer.
 *
 * Previously contained a direct Gemini call; now delegates to getAI() from
 * lib/providers so the app can run with Gemini, Ollama, or MockAI without
 * changing any call sites.
 *
 * The types (GeminiResponse, ConversationTurn, GeminiUnavailableError) and
 * the callGemini() signature are preserved so lib/conversation.ts requires
 * no changes.
 */

import type { Tactic } from "@/lib/persona-tactics";
import { getAI, AIUnavailableError } from "@/lib/providers";
import type { AITurnResponse, AITrace, ConversationTurn, PersonaContext } from "@/lib/providers";
import { z } from "zod";
import { AI_HARD_LIMIT_MS, withTimeout } from "@/lib/deadline";

// ---------------------------------------------------------------------------
// Re-export schema under the legacy name so callers still validate the same way
// ---------------------------------------------------------------------------

export const GeminiResponseSchema = z.object({
  reply:             z.string().min(1),
  risk_score:        z.number().int().min(0).max(100),
  flags:             z.array(z.string()),
  claimed_identity:  z.string().nullable(),
  claims_family:     z.boolean(),
  requested_amount:  z.string().nullable(),
  payment_method:    z.string().nullable(),
  summary:           z.string(),
});

export type GeminiResponse = AITurnResponse;

// ---------------------------------------------------------------------------
// Re-export types so lib/conversation.ts import sites still resolve
// ---------------------------------------------------------------------------

export type { ConversationTurn };

// ---------------------------------------------------------------------------
// Error type (re-exported from provider layer under the legacy name)
// ---------------------------------------------------------------------------

export { AIUnavailableError as GeminiUnavailableError };

// ---------------------------------------------------------------------------
// callGemini — now delegates to the active AI provider
// ---------------------------------------------------------------------------

/**
 * Call the active AI provider with the conversation history.
 *
 * The function signature is preserved from the original Gemini-only
 * implementation so lib/conversation.ts requires no changes.
 *
 * @throws GeminiUnavailableError (= AIUnavailableError) on failure.
 */
export async function callGemini(
  familyName: string,
  history: ConversationTurn[],
  latestSpeech: string,
  inTimeWaster = false,
  trace?: AITrace,
  /** The stalling tactic for this persona turn (lib/persona-tactics.ts). */
  tactic?: Tactic,
): Promise<GeminiResponse> {
  const context: PersonaContext = { familyName, inTimeWaster, ...(tactic ? { tactic } : {}) };
  // getAI() / new GeminiAI() throw a plain Error when GEMINI_API_KEY is
  // missing. Convert that into AIUnavailableError so engine() falls back to
  // rules-only scoring instead of dropping the call.
  let provider: ReturnType<typeof getAI>;
  try {
    provider = getAI();
  } catch (err) {
    throw err instanceof AIUnavailableError ? err : new AIUnavailableError(err);
  }
  // The provider keeps its requests (primary and one retry) inside AI_BUDGET_MS;
  // this is the hard stop if the SDK does not honour the abort
  // (a hung SDK call must not hold the webhook). Either way: rules-only fallback.
  try {
    return await withTimeout(provider.generateTurn(history, latestSpeech, context, trace), AI_HARD_LIMIT_MS, "ai");
  } catch (err) {
    throw err instanceof AIUnavailableError ? err : new AIUnavailableError(err);
  }
}
