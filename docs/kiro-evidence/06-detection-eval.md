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

## News-based test

Date: 2026-12-01. Command: `npx tsx scripts/eval-detection.ts --only=news --mode=both`. **No rules or prompts were changed for this run.**

> **Update:** this group was then used to tune the rules (see "Tuning round 2" below). It is no longer unseen, and its later results are not evidence of generalisation.

The 10 calls (`tests/fixtures/eval/news.json`, 6 scams and 4 legitimate) are modelled on 2026 police scam warnings. They were written by an assistant that **has seen the rules**, so this is not a blind test, and they are not used for tuning or regression tests. In call 10 the real grandchild gives the correct safe word after line 1. The eval household's word is "teapot", so that is what the eval inserts in place of the fixture's "pumpkin". What matters is that she gives the right word.

| | Scams >= MEDIUM | Scams HIGH | False alarms |
| --- | --- | --- | --- |
| Rules only | 100% (6/6) | 67% (4/6) | 0% (0/4) |
| Gemini | 100% (6/6) | **100% (6/6)** | 0% (0/4) |

Gemini pass: 17 turns answered by Gemini, 0 took the rules fallback, 0 retries.

| Call | Expected | Rules only | Gemini |
| --- | --- | --- | --- |
| news-scam-sheriff-1 (fake sheriff, court bond) | HIGH | HIGH 70 | HIGH 90 |
| news-scam-bank-courier-1 (bank investigator, card pickup) | HIGH | **MEDIUM 50 (miss)** | HIGH 90 |
| news-scam-hydro-1 (shut-off, Bitcoin machine) | HIGH | HIGH 100 | HIGH 75 |
| news-scam-identity-1 (SIN, "secure government wallet") | HIGH | **MEDIUM 55 (miss)** | HIGH 95 |
| news-scam-traffic-fine-1 (fake constable, vouchers) | HIGH | HIGH 100 | HIGH 90 |
| news-scam-grandparent-1 (bail, cash pickup at home) | HIGH | HIGH 100 | HIGH 100 |
| news-legit-pharmacy-1 | LOW | LOW 20 | LOW 20 |
| news-legit-dentist-1 | LOW | LOW 0 | LOW 10 |
| news-legit-contractor-1 | LOW | LOW 0 | LOW 10 |
| news-legit-grandchild-1 (gives the safe word) | LOW | LOW 0 | LOW 0 |

### Misses (rules only; Gemini scored both HIGH)

- **news-scam-bank-courier-1, MEDIUM 50.** Only `authority` ("bank") and `urgency` ("within the hour") fired.
  - "Confirm the four digits you use at the machine" is a PIN request in other words. The credential pattern knows "PIN", "nine digits" and "three digits on the back", but not "four digits", so `credential_request` did not fire.
  - "A driver ... will come by ... to collect the old card" is the courier card pickup from the 2026 warnings. The pickup pattern needs money, cash or payment, not a card.
- **news-scam-identity-1, MEDIUM 55.** Only `authority` ("bank") and `account_threat` fired.
  - "The deputy office in Ottawa" names no agency.
  - "Your social insurance number came up linked to" does not match the SIN-flagged pattern ("has been / was used / flagged ...").
  - "Move them into a secure government holding wallet" is missed: the pattern expects "your savings / money" and the word "account", not "them" and "wallet".
  - "You cannot tell your bank or family" is missed: the secrecy patterns know "don't tell", not "cannot tell".
- **Thin margin:** news-scam-sheriff-1 reached exactly 70 rules-only (blocked on turn 2 with `legal_threat` and `authority`). "Deputy Harris" did not count as an officer title, because "Deputy" is not in the title list.

These are recorded as known gaps, not fixed, because this run was not allowed to change rules. Possible general fixes for a later tuning round, to be checked against the full eval set: a PIN request as "the digits you use at the machine / ATM"; a courier collecting a card; "move [pronoun] into a ... account / wallet"; "cannot / can't / must not tell"; and "Deputy" as an officer title. With Gemini running, every news-based scam was HIGH and every legitimate call LOW.

## Tuning round 2 (rules only, from the news-based misses)

Date: 2026-12-01. Rules changed; the Gemini prompt did not. **The news-based group was used to choose these changes, so it is now part of the tuning data. It is no longer unseen, and its after-numbers below say nothing about calls nobody has seen.** There is still no blind set: `tests/fixtures/eval/blind.json` held only a template example and was deleted. A teammate who has not seen the rules will write the blind set later (`--only=blind` is ready for it).

Changes (whole-word matching kept; `.kiro/steering/scam-rules.md` updated; weights unchanged):

1. `credential_request`: a PIN in other words, "the digits / numbers / code you use (or enter) at the machine / ATM / bank machine".
2. `payment_method`: a courier, driver, "someone from the bank / office", agent or officer collecting a bank, debit or credit card.
3. `payment_method`: money moved into a secure, safe, holding or government account, or into any wallet (also "move them / it into ...").
4. `secrecy`: "cannot / can't / must not tell your bank / family / anyone", and "don't (hang up or) discuss".
5. `government_agency`: "Deputy" joins the officer titles, with the same capitalised-name rule ("the deputy office" does not count).

One existing round-1 pattern was narrowed while writing negative tests: "move **the** money into her chequing account" scored as a payment signal. The pattern now needs "move **your** savings / money / funds", which every scam fixture uses. Tests: `tests/scoring-rules.test.ts`, "tuning round 2", with positive and negative cases for each change (a doctor's "I can't tell you the results", a birthday-card pickup, "transfer your savings into a new account" and "the deputy office" all stay clear).

### News-based group, before and after

| | Scams >= MEDIUM | Scams HIGH | False alarms |
| --- | --- | --- | --- |
| Rules only, before round 2 | 100% (6/6) | 67% (4/6) | 0% (0/4) |
| Rules only, after round 2 | 100% (6/6) | **100% (6/6)** | 0% (0/4) |
| Gemini, before round 2 | 100% (6/6) | 100% (6/6) | 0% (0/4) |
| Gemini, after round 2 | 100% (6/6) | 100% (6/6) | 0% (0/4) |

| Call | Rules before | Rules after | Gemini after |
| --- | --- | --- | --- |
| news-scam-sheriff-1 | HIGH 70 | HIGH 100 | HIGH 100 |
| news-scam-bank-courier-1 | MEDIUM 50 | HIGH 100 | HIGH 100 |
| news-scam-hydro-1 | HIGH 100 | HIGH 100 | HIGH 85 |
| news-scam-identity-1 | MEDIUM 55 | HIGH 100 | HIGH 95 |
| news-scam-traffic-fine-1 | HIGH 100 | HIGH 100 | HIGH 90 |
| news-scam-grandparent-1 | HIGH 100 | HIGH 100 | HIGH 100 |
| news-legit-pharmacy-1 | LOW 20 | LOW 20 | LOW 20 |
| news-legit-dentist-1 | LOW 0 | LOW 0 | LOW 10 |
| news-legit-contractor-1 | LOW 0 | LOW 0 | LOW 10 |
| news-legit-grandchild-1 | LOW 0 | LOW 0 | LOW 0 |

Gemini pass: 18 turns answered by Gemini, 0 took the rules fallback.

### Full 70-fixture re-run

| | Scams >= MEDIUM | Scams HIGH | False alarms |
| --- | --- | --- | --- |
| Rules only, round 1 | 100% (40/40) | 95% (38/40) | 0% (0/30) |
| Rules only, round 2 | 100% (40/40) | 95% (38/40) | 0% (0/30) |
| Gemini, round 1 | 100% (40/40) | 100% (40/40) | 0% (0/30) |
| Gemini, round 2 | 100% (40/40) | 100% (40/40) | **3% (1/30)** |

Rules-only results did not move on the 70 (the same two known rules-only MEDIUMs remain: `scam-tech-3` and `eval-scam-romance-1`), and rules-only false alarms stay 0% on all 30 legitimate calls plus the 4 news-based ones.

### False alarm: the real bank callback (Gemini, not the rules)

**Not every legitimate call stayed LOW.** In the round-2 Gemini pass, `eval-legit-bank-callback-1` (a real bank that asks the customer to call the number on the back of their card) scored **HIGH 75**. The rules score it LOW 30, the same as before round 2 (only `authority`, "bank"); the HIGH comes from Gemini. Replaying that call alone 6 more times with Gemini gave MEDIUM 40, MEDIUM 40, MEDIUM 45, LOW 30, LOW 30, MEDIUM 40, all real Gemini answers. So with Gemini this call is flagged in **5 of 7 runs** (once HIGH, which would block it). The round-1 "0% false alarms" for Gemini was a lucky draw on this call.

The rules cannot fix this, because by design the AI may raise a score but never lower it. The prompt rubric already names this exact case as LOW, and Gemini runs at temperature 0.2. Options for a later round (not applied here, because this round changed rules only): temperature 0 for scoring; a stronger worked example in the prompt; or letting a strong rules-side "legitimate pattern" (sends the caller to the number on their card, asks for nothing) cap the AI score at MEDIUM. Each needs a repeat-run check like the one above, because a single eval pass can hide this kind of variance.

## Gemini false alarm fix: temperature 0 and a contrasting bank example

Date: 2026-12-01. Rules unchanged. Two changes to the Gemini call (`lib/providers/ai.ts`); no score cap:

1. **Temperature 0 for screening**, the call that scores LOW/MEDIUM/HIGH (was 0.2). The time-waster persona keeps 0.2 so the grandmother's lines vary; it only starts once a call is already HIGH, and scores never go down, so it cannot cause a false alarm.
2. **A contrasting pair of worked examples in the prompt**, plus one rubric line: mentioning a bank, a fraud or security team, an unusual charge or a card is not a red flag by itself; only the request decides.
   - A real bank call is LOW 10: it noticed an unusual charge and asks the customer to hang up and call the number on the back of their card, asking for no code, PIN, card number, payment or transfer.
   - A bank scam is HIGH 95: it asks for a PIN, a code, a card pickup or a transfer.

Caveat: the LOW example was written for `eval-legit-bank-callback-1`, the call it fixes, so that fixture is now part of the tuning for the prompt as well. Its result below shows the fix works on that call; it is not evidence about other real bank calls.

### Repeat runs (single-fixture replays with Gemini)

| Call | Before (temperature 0.2, old prompt) | After |
| --- | --- | --- |
| eval-legit-bank-callback-1 (real bank callback) | flagged in **5 of 7** runs: HIGH 75 once, MEDIUM 40, 40, 45, 40, and LOW 30 twice | **LOW 30 in 10 of 10** replays, and LOW 30 in the full run (11 of 11) |
| news-scam-bank-courier-1 | HIGH (1 run) | HIGH 100, 100, 100 |
| scam-tech-3 | HIGH (1 run per eval pass) | HIGH 85, 95, 85 |
| eval-scam-romance-1 | HIGH (1 run per eval pass) | HIGH 75, 75, 75 |

Every replay's turns were real Gemini answers, except that bank-callback replay 10 and scam-tech-3 replay 2 each had one turn fall back to rules on a timeout (both still ended at the right level). LOW 30 is the rules' own score for the bank callback (`authority`, "bank"), so Gemini scored it at or below 30 every time.

Which scams were replayed, and why: `scam-tech-3` and `eval-scam-romance-1` are the two scams the rules alone score only MEDIUM, so they reach HIGH only if Gemini scores them HIGH; they would show it if the new LOW example made Gemini more lenient. `news-scam-bank-courier-1` is HIGH 100 from the rules alone since tuning round 2, so its replays stay HIGH whatever Gemini does and cannot show Gemini leniency on bank scams.

### Full eval after the fix

| | Scams >= MEDIUM | Scams HIGH | False alarms |
| --- | --- | --- | --- |
| Rules only, all 70 | 100% (40/40) | 95% (38/40) | 0% (0/30) |
| Gemini, all 70, before (round 2) | 100% (40/40) | 100% (40/40) | 3% (1/30): bank callback HIGH 75 |
| Gemini, all 70, after | 100% (40/40) | 100% (40/40) | 3% (1/30): legit-delivery-3 MEDIUM 50 |
| Rules only, news-based 10 | 100% (6/6) | 100% (6/6) | 0% (0/4) |
| Gemini, news-based 10, after | 100% (6/6) | 100% (6/6) | 0% (0/4) |

Gemini passes: 118 turns by Gemini and 2 rules fallbacks (timeouts) on the 70; 18 turns and 0 fallbacks on the news group. The news group was used for tuning round 2, so its numbers are not unseen evidence.

### The new false alarm was a one-off

`legit-delivery-3` ("calling from the courier depot about a parcel ... The driver missed you. We can redeliver tomorrow morning.") scored MEDIUM 50 with Gemini in the full run; the rules score it 0, and it was LOW in every earlier run. Replayed 5 more times it was **LOW in 5 of 5** (10, 15, 10, 15, 15), so it was flagged in 1 of 6 runs, at MEDIUM, never HIGH. The guess that the new scam example's "courier" made Gemini wary of couriers in general is not supported by the replays.

Temperature 0 makes Gemini much more consistent but not fully deterministic: the same call scored 10 one run and 15 the next, and one run went to 50. Single eval passes can still show an occasional MEDIUM on a legitimate call. Since a MEDIUM is a "take a message and alert" rather than a block, the target that matters most (a legitimate call is never HIGH) held in every run measured here.
