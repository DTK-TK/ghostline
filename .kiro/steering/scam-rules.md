---
inclusion: fileMatch
fileMatchPattern: "lib/scoring/**"
---
Scam red flags and weights (rules layer)
| Flag id | Signals (examples) | Points |
| credential_request | asks for a card number, PIN, SIN, password or one-time code; "read the code back to me"; "the numbers on your screen"; "the digits you use at the machine / ATM" | 70 |
| remote_access | AnyDesk, TeamViewer, install/download an app or program, "see your screen", "fix it from here", give me the code | 50 |
| payment_method | gift card, iTunes, Google Play, bitcoin, crypto, prepaid card or voucher, coin ATM, digital currency, wire, Western Union, courier, "someone will pick it up", move your savings to a "safe account", money moved into a secure, safe or holding account or any wallet, "it has to be cash", a courier, driver or "someone from the bank" collecting a bank card | 40 |
| legal_threat | warrant, arrest, lawsuit, summons, court date, "in front of a judge", charged, legal or further action, officers coming | 40 |
| upfront_fee | processing, release, customs or redelivery fee; pay over the phone; settle the balance or fine; "has to be paid" | 40 |
| secrecy | don't tell mom/dad, keep this between us, don't call anyone, you cannot / must not tell your bank or family, don't discuss this | 30 |
| government_agency | CRA, RCMP, CIA, FBI, IRS, Service Canada, police, Officer/Agent/Constable/Deputy + a capitalised name | 30 |
| authority | bank, fraud department, card services, Microsoft/Windows/Apple support, lawyer, court, judge | 30 |
| too_good_offer | you've won, grand winner, sweepstakes, lottery, guaranteed returns, "30 percent a month" | 30 |
| emergency_story | jail, arrested, bail, accident, hospital, kidnapped | 25 |
| account_threat | suspended, frozen, locked, disconnected, shut off, past due, final notice, expires/lapses today, SIN flagged | 25 |
| urgency | right now, tonight, immediately, before it's too late, within the hour, end of day, don't hang up | 20 |
| safe_word_fail | wrong or refused safe word (each failure) | 50 |
| callback_denied | real family member confirms they are NOT calling | 100 |
Matching: whole words. Agency names are whole-word ("CIA" never matches inside a word). Bare "wire"
and "courier" only count with money context in the same turn. Bare "install" does not count.
A request verb (read, give, confirm, need...) must be in the same sentence as the credential, so
"call the number on the back of your card" is not a request.
Bands: LOW 0-39 (connect or take message), MEDIUM 40-69 (take message + alert),
HIGH 70+ (block, alert, report). Score = max(rules score, AI score). The AI may raise a
score, never lower it. A correct safe word subtracts 40, floor 0, but never cancels
callback_denied. A confirmed callback (press 2) also subtracts 40 and puts the caller through
(state connected, no alert), unless any callback on the call was denied: a denial always wins.
Measured: scripts/eval-detection.ts replays every fixture through the real engine
(rules-only and with Gemini). See docs/kiro-evidence/06-detection-eval.md.
