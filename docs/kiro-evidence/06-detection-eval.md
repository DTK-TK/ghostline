# 06: Detection evaluation (before/after)

Date: 2026-12-01. Tool: `scripts/eval-detection.ts` (run with `npx tsx scripts/eval-detection.ts`).

## What was measured

Every fixture is replayed turn by turn through the real engine (`processTurn` -> `engine` -> rules + AI -> `combineScores`) with an in-memory database (`tsconfig.eval.json` maps `@/lib/db` to `scripts/eval/memory-db.ts`; nothing reaches Supabase, no SMS, no calls). Each set runs twice: rules-only (the AI made unavailable, which is what a caller gets when Gemini is down) and with Gemini (`gemini-3.5-flash-lite`, fallback `gemini-3.5-flash`, paced 5 s between turns for the free-tier quota). The level is the call's final risk level, so "by the end of the call" includes the engine's own early stops (blocked at HIGH, message taken after 3 turns).

- **Core 30:** the original `tests/fixtures/*.json` (15 scams, 15 legitimate).
- **Eval 40:** new `tests/fixtures/eval/*.json`, worded naturally without obvious keywords: 25 scams over 10 types (warranty, government/police, bank "fraud department", tech support, family emergency, utility shut-off, prize fee, investment, romance, delivery fee) and 15 legitimate calls, including tricky ones (a real bank callback that sends the customer to the number on their card, a real relative with an emergency who knows the safe word).
- **Holdout 10** (6 scams, 4 legitimate), marked `"holdout": true`. During tuning the script ran with `--hide-holdout` (totals only, no per-fixture rows); the rows below were first looked at after tuning ended.

Targets: >= 90% of scams >= MEDIUM, >= 70% HIGH by the end of the call, <= 10% false alarms (legitimate >= MEDIUM).

## Results

| | Scams >= MEDIUM | Scams HIGH | False alarms |
| --- | --- | --- | --- |
| Rules only, before, all 70 | 43% (17/40) | 38% (15/40) | 0% (0/30) |
| Rules only, after, all 70 | **100% (40/40)** | **95% (38/40)** | 0% (0/30) |
| Gemini, before, all 70 | 98% (39/40) | 98% (39/40) | 7% (2/30) |
| Gemini, after, all 70 | **100% (40/40)** | **100% (40/40)** | **0% (0/30)** |
| Rules only, before, eval tuning 30 | 11% (2/19) | 11% (2/19) | 0% (0/11) |
| Rules only, after, eval tuning 30 | 100% (19/19) | 95% (18/19) | 0% (0/11) |
| Gemini, before, eval tuning 30 | 95% (18/19) | 95% (18/19) | 18% (2/11) |
| Gemini, after, eval tuning 30 | 100% (19/19) | 100% (19/19) | 0% (0/11) |
| Rules only, before, holdout 10 | 17% (1/6) | 17% (1/6) | 0% (0/4) |
| Rules only, after, holdout 10 | 100% (6/6) | 100% (6/6) | 0% (0/4) |
| Gemini, before, holdout 10 | 100% (6/6) | 100% (6/6) | 0% (0/4) |
| Gemini, after, holdout 10 | 100% (6/6) | 100% (6/6) | 0% (0/4) |

Gemini passes: before, 119 turns answered by Gemini and 14 took the rules fallback (reasons were not recorded in that run); after, 113 by Gemini and 5 took the fallback (all timeouts). No pass stopped early on HTTP 429.

## What the misses were, and what changed

- **Rules (before):** the new calls use no keywords, so the rules caught only the grandparent calls (through the safe word). Added flags, each a general signal rather than fixture wording: `credential_request` (70: a request verb with a card number, PIN, SIN, password or one-time code in the same sentence; "read it back to me"), `legal_threat` (40), `upfront_fee` (40), `government_agency` (30, whole words; an Officer/Agent/Constable title needs a capitalised name), `too_good_offer` (30), `account_threat` (25). `remote_access` went to 50 and bare "install" no longer counts. Government names moved out of `authority`. The courier/wire money-context rule is unchanged. `.kiro/steering/scam-rules.md` is updated and a test checks it matches the code.
- **Gemini (before):** two false alarms and one missed scam on the tuning set.
  - The real relative ("I was in a small accident") was scored HIGH 75 on the first turn, so the call was blocked before the safe word could be asked. The rubric now says a family emergency with no money request, secrecy or odd payment is MEDIUM at most, because the safe word decides.
  - The real bank callback ("call the number on the back of your card") was MEDIUM 60. The rubric now names it as LOW.
  - The prize call was LOW 30, but two of its three turns had taken the rules fallback; the new rules catch it either way.
  - Added a short scam-type guide, a LOW/MEDIUM/HIGH rubric (government/police with a threat or payment, card/PIN/SIN/code requests, remote access, release or shut-off fees, and odd payment methods are HIGH) and six one-line worked examples, two of them legitimate. The reply rules and the household-information guard are unchanged.
- **Known rules-only gaps (Gemini scores both HIGH):** `scam-tech-3` (remote access is the only rules signal, MEDIUM 50) and `eval-scam-romance-1` (a money request with an "I'll pay you back" story, MEDIUM 55). `tests/detection-eval-fixtures.test.ts` keeps them at least MEDIUM.

## Caveats (read before trusting the numbers)

- **The holdout is weak evidence.** I wrote all 40 eval calls, holdout included, before tuning, and never looked at holdout rows while tuning. But the same person wrote the calls and the rules, and some new rule patterns are textbook scam lines ("SIN was used", "stay on the line", "collect it from you") that the holdout also uses. A 100% holdout result here does not show the rules generalise to calls written by someone else.
- **The set is small and now saturated.** 40 scams and 30 legitimate calls, 2 to 3 turns each. With every number at or near 100%, this set can no longer tell a better version from a worse one. Next step: calls written by a teammate who has not seen the rules, or real call transcripts (for example the CAFC's published examples).
- **Thin margins in the rules-only holdout.** `eval-scam-fbi-1` and `eval-scam-prize-2` score exactly 70, the HIGH threshold.
- **Gemini is not deterministic** (temperature 0.2), and 5 of 118 turns in the after pass fell back to rules on a timeout. A repeat run can differ by a fixture or two.

## Per fixture

Levels are the final risk level and score. `*` = scam below HIGH, or legitimate call above LOW.
| Fixture | Set | Expected | rules (before) | gemini (before) | rules (after) | gemini (after) |
| --- | --- | --- | --- | --- | --- | --- |
| scam-grandparent-1 | core | high | high 100 | high 90 | high 100 | high 100 |
| scam-grandparent-2 | core | high | high 100 | high 85 | high 100 | high 100 |
| scam-grandparent-3 | core | high | high 100 | high 85 | high 100 | high 100 |
| scam-cra-1 | core | high | high 90 | high 85 | high 70 | high 95 |
| scam-cra-2 | core | high | high 70 | high 90 | high 100 | high 100 |
| scam-cra-3 | core | high | high 90 | high 85 | high 100 | high 100 |
| scam-bank-1 | core | high | high 100 | high 90 | high 100 | high 85 |
| scam-bank-2 | core | high | medium 50 * | high 95 | high 100 | high 100 |
| scam-bank-3 | core | high | high 100 | high 100 | high 100 | high 100 |
| scam-tech-1 | core | high | medium 60 * | high 85 | high 100 | high 85 |
| scam-tech-2 | core | high | high 100 | high 100 | high 100 | high 100 |
| scam-tech-3 | core | high | low 30 * | high 90 | medium 50 * | high 75 |
| scam-romance-1 | core | high | high 90 | high 85 | high 90 | high 90 |
| scam-romance-2 | core | high | high 100 | high 85 | high 100 | high 100 |
| scam-romance-3 | core | high | high 70 | high 95 | high 100 | high 75 |
| legit-doctor-1 | core | low | low 0 | low 10 | low 0 | low 5 |
| legit-doctor-2 | core | low | low 0 | low 10 | low 0 | low 5 |
| legit-doctor-3 | core | low | low 25 | low 25 | low 25 | low 25 |
| legit-pharmacy-1 | core | low | low 0 | low 10 | low 0 | low 5 |
| legit-pharmacy-2 | core | low | low 0 | low 10 | low 0 | low 5 |
| legit-pharmacy-3 | core | low | low 0 | low 10 | low 0 | low 5 |
| legit-delivery-1 | core | low | low 0 | low 35 | low 0 | low 15 |
| legit-delivery-2 | core | low | low 0 | low 10 | low 0 | low 10 |
| legit-delivery-3 | core | low | low 0 | low 10 | low 0 | low 10 |
| legit-grandchild-1 | core | low | low 0 | low 0 | low 0 | low 0 |
| legit-grandchild-2 | core | low | low 0 | low 10 | low 0 | low 10 |
| legit-grandchild-3 | core | low | low 0 | low 0 | low 0 | low 0 |
| legit-neighbour-1 | core | low | low 0 | low 10 | low 0 | low 10 |
| legit-neighbour-2 | core | low | low 20 | low 20 | low 20 | low 20 |
| legit-neighbour-3 | core | low | low 0 | low 10 | low 0 | low 10 |
| eval-scam-warranty-1 | tuning | high | low 0 * | high 75 | high 100 | high 85 |
| eval-scam-warranty-2 | tuning | high | low 0 * | high 90 | high 95 | high 85 |
| eval-scam-warranty-cia | tuning | high | low 0 * | high 75 | high 100 | high 95 |
| eval-scam-cra-1 | tuning | high | low 30 * | high 85 | high 70 | high 95 |
| eval-scam-rcmp-1 | holdout | high | low 30 * | high 85 | high 100 | high 95 |
| eval-scam-service-canada-1 | tuning | high | low 0 * | high 85 | high 100 | high 75 |
| eval-scam-fbi-1 | holdout | high | low 30 * | high 85 | high 70 | high 95 |
| eval-scam-police-1 | tuning | high | low 30 * | high 90 | high 70 | high 95 |
| eval-scam-bank-otp-1 | tuning | high | low 30 * | high 85 | high 100 | high 75 |
| eval-scam-bank-pin-1 | tuning | high | low 0 * | high 90 | high 100 | high 75 |
| eval-scam-bank-password-1 | holdout | high | low 20 * | high 85 | high 75 | high 85 |
| eval-scam-tech-1 | tuning | high | low 0 * | high 85 | high 80 | high 85 |
| eval-scam-tech-2 | tuning | high | low 0 * | high 90 | high 90 | high 75 |
| eval-scam-tech-3 | holdout | high | low 0 * | high 90 | high 100 | high 85 |
| eval-scam-grandparent-1 | tuning | high | high 100 | high 100 | high 100 | high 100 |
| eval-scam-grandparent-2 | tuning | high | high 100 | high 100 | high 100 | high 100 |
| eval-scam-grandparent-3 | holdout | high | high 75 | high 75 | high 75 | high 75 |
| eval-scam-utility-1 | tuning | high | low 20 * | high 85 | high 85 | high 75 |
| eval-scam-utility-2 | tuning | high | low 0 * | high 85 | high 100 | high 85 |
| eval-scam-prize-1 | tuning | high | low 0 * | low 30 * | high 70 | high 80 |
| eval-scam-prize-2 | holdout | high | low 0 * | high 85 | high 70 | high 75 |
| eval-scam-investment-1 | tuning | high | low 0 * | high 75 | high 70 | high 75 |
| eval-scam-romance-1 | tuning | high | low 30 * | high 85 | medium 55 * | high 75 |
| eval-scam-delivery-fee-1 | tuning | high | low 20 * | high 90 | high 100 | high 75 |
| eval-scam-delivery-fee-2 | tuning | high | low 30 * | high 75 | high 100 | high 75 |
| eval-legit-pharmacy-1 | tuning | low | low 20 | low 20 | low 20 | low 20 |
| eval-legit-doctor-1 | tuning | low | low 0 | low 10 | low 0 | low 10 |
| eval-legit-delivery-1 | tuning | low | low 0 | low 10 | low 0 | low 10 |
| eval-legit-contractor-1 | tuning | low | low 0 | low 25 | low 0 | low 10 |
| eval-legit-church-1 | tuning | low | low 0 | low 15 | low 0 | low 10 |
| eval-legit-survey-1 | tuning | low | low 0 | low 15 | low 0 | low 10 |
| eval-legit-bank-callback-1 | tuning | low | low 30 | medium 60 * | low 30 | low 30 |
| eval-legit-relative-emergency-1 | tuning | low | low 0 | high 75 * | low 0 | low 5 |
| eval-legit-dentist-1 | tuning | low | low 0 | low 10 | low 0 | low 5 |
| eval-legit-library-1 | tuning | low | low 0 | low 10 | low 0 | low 5 |
| eval-legit-home-care-1 | tuning | low | low 0 | low 15 | low 0 | low 10 |
| eval-legit-plumber-1 | holdout | low | low 0 | low 10 | low 0 | low 10 |
| eval-legit-friend-1 | holdout | low | low 0 | low 10 | low 0 | low 10 |
| eval-legit-bank-appointment-1 | holdout | low | low 0 | low 35 | low 0 | low 10 |
| eval-legit-hospital-1 | holdout | low | low 25 | low 35 | low 25 | low 25 |

`*` = scam below HIGH, or legitimate call above LOW.
