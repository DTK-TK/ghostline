/**
 * lib/dev-phone/post-turn.ts
 *
 * The one place the browser phone sends a caller turn. Typed text and
 * recognised speech both go through here, so they hit the same endpoint with
 * the same body.
 */
export const TURN_ENDPOINT = "/api/dev/phone/turn";

export interface PostTurnResult<T> {
  ok: boolean;
  status: number;
  statusText: string;
  json: T;
}

export async function postTurn<T>(
  callSid: string,
  speechResult: string,
  fetchFn: typeof fetch = fetch,
): Promise<PostTurnResult<T>> {
  const res = await fetchFn(TURN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callSid, speechResult }),
  });
  const json = (await res.json()) as T;
  return { ok: res.ok, status: res.status, statusText: res.statusText, json };
}
