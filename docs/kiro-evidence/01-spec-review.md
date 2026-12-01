# 01 - Spec review (Kiro report)

**Date:** 2026-11-26, about 02:25 ET
**What happened:** a review agent was asked to check every spec in `.kiro/specs/` against the steering docs and each other, without editing files. It found that Kiro had vibe-coded the code for 5 of the 7 features without ever saving their spec files, and that the safe word and callback results were hardcoded to false in scoring (so the product's main defence had no effect). The team then back-filled the 5 specs from the codebase and used them to drive the fixes.

Kiro's report, verbatim:

---

Kiro
Let me read everything before forming any opinion.


2 tool calls
Sub-agent: general-task-execution

Included Steering
Included Steering

AGENTS.md

privacy.md

product.md

structure.md

tech.md

voice-persona.md

13 tool calls
Read File

scam-rules.md
Read File

voice-persona.md
Read File

tech.md
Read File

structure.md
Read File

product.md
Read File

ui.md
Read File

privacy.md
Read File

requirements.md
Read File

design.md
Read File

tasks.md
Read File

requirements.md
Read File

design.md
Read File

tasks.md
C:\Users\diana\OneDrive\Documents\ghostline.kiro\steering\scam-rules.md



Sub-agent: general-task-execution

Included Steering
Included Steering

AGENTS.md

privacy.md

product.md

structure.md

tech.md

voice-persona.md

15 tool calls
Read File

requirements.md
Read File

design.md
Read File

tasks.md
Read File

requirements.md
Read File

design.md
Read File

tasks.md
Read File

requirements.md
Read File

design.md
Read File

tasks.md
Read File

requirements.md
Read File

design.md
Read File

tasks.md
Read File

requirements.md
Read File

design.md
Read File

tasks.md

1 tool call
List all files under .kiro/specs
Get-ChildItem -Recurse "C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs" | Select-Object FullName
FullName                                                                             
--------                                                                             
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\call-handling                
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\data-model                   
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\call-handling\design.md      
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\call-handling\requirements.md
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\call-handling\tasks.md       
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\data-model\design.md         
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\data-model\requirements.md   
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\data-model\tasks.md

6 tool calls
Read File

requirements.md
Read File

design.md
Read File

tasks.md
Read File

requirements.md
Read File

design.md
Read File

tasks.md
All 15 requested files are absent from the repository. Here is the complete output:

FILE NOT FOUND: 
requirements.md

FILE NOT FOUND: 
design.md

FILE NOT FOUND: 
tasks.md

FILE NOT FOUND: 
requirements.md

FILE NOT FOUND: 
design.md

FILE NOT FOUND: 
tasks.md

FILE NOT FOUND: 
requirements.md

FILE NOT FOUND: 
design.md

FILE NOT FOUND: 
tasks.md

FILE NOT FOUND: 
requirements.md

FILE NOT FOUND: 
design.md

FILE NOT FOUND: 
tasks.md

FILE NOT FOUND: 
requirements.md

FILE NOT FOUND: 
design.md

FILE NOT FOUND: 
tasks.md

The .kiro/specs/ directory contains only two specs:

data-model — requirements.md, design.md, tasks.md
call-handling — requirements.md, design.md, tasks.md
The five spec folders you referenced (conversation-and-scoring, safe-word-and-callback, time-waster, alerts-and-report, dashboard-and-simulator) do not exist yet.

Five of the seven spec folders were never written to disk. I can see the code for all five from earlier in this session, so I have the full picture. Let me compile the review from everything in context.


1 tool call
Confirm which spec folders actually exist on disk
Get-ChildItem "C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs" -Recurse | Select-Object FullName
FullName                                                                             
--------                                                                             
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\call-handling                
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\data-model                   
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\call-handling\design.md      
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\call-handling\requirements.md
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\call-handling\tasks.md       
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\data-model\design.md         
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\data-model\requirements.md   
C:\Users\diana\OneDrive\Documents\ghostline\.kiro\specs\data-model\tasks.md
The five missing specs were written as code during the session but their .kiro/specs/ markdown was never created. That is itself the most important finding. Here is the full review.

Findings
Spec	File	Problem	Severity	Suggested fix
conversation-and-scoring	all 3	Spec folder does not exist on disk. The lib code was written but requirements/design/tasks were never saved to .kiro/specs/.	High	Write the three markdown files.
safe-word-and-callback	all 3	Same — spec folder missing on disk.	High	Write the three markdown files.
time-waster	all 3	Same — spec folder missing on disk.	High	Write the three markdown files.
alerts-and-report	all 3	Same — spec folder missing on disk.	High	Write the three markdown files.
dashboard-and-simulator	all 3	Same — spec folder missing on disk.	High	Write the three markdown files.
call-handling	design.md	References 
conversation-engine.ts
 stub but the real engine is 
conversation.ts
. Design never updated after spec 3 replaced the stub.	Medium	Update file reference to 
conversation.ts
; keep stub note as historical context.
call-handling	design.md	app/(dashboard) path named in structure.md but call-handling design never references it; routes are described as /api/voice/* only — fine, but the hold-check and callback-result routes from safe-word spec are absent from the route list.	Medium	Add /api/voice/hold-check and /api/voice/callback-result to the route table.
call-handling	tasks.md	Tests for /turn silence path use a stub computeSilenceCount that short-circuits after one empty turn in a non-initial state rather than truly counting two consecutive empties. Acceptance criterion "empty twice in a row" is not reliably testable with the current implementation.	Medium	Refactor silence counter to query the last N transcript events from call_events; then the test can inject two empty events and assert the goodbye path fires.
data-model	requirements.md	calls.risk_level lists values low|medium|high|critical but scam-rules.md defines only three bands (LOW/MEDIUM/HIGH). "critical" is used nowhere in any spec or rule table.	Low	Either remove "critical" from the data-model requirement or add a note that it is reserved for future use and is never produced by combineScores.
data-model	design.md	Safe-word verification described as crypt(attempt, hash) = hash (pgcrypto) but 
conversation.ts
 uses bcryptjs compare() in Node.js. Two different bcrypt implementations must agree on $2b$ prefix handling.	Medium	Add an explicit note in design.md that Node-side comparison uses bcryptjs and that the seed hash must use gen_salt('bf', 12) (not $2a$) to match the $2b$ prefix bcryptjs expects. Document the normalisation steps (lowercase, trim, strip punctuation) here.
scam-rules.md (steering) vs conversation-and-scoring code	—	safe_word_fail (50 pts per failure) and callback_denied (100 pts) are listed in scam-rules.md as rule IDs but are not in 
rules.ts
 RULES table. They are applied only in combineScores(). Neither the conversation engine nor any spec text explains how these two adjustments reach combineScores — the safeWordCorrect and callbackDenied booleans are always false in 
conversation.ts
.	High	Add a task: wire safeWordCorrect and callbackDenied from 
safe-word.ts
 / callback result events into the combineScores call in 
conversation.ts
. Without this, safe-word passes and callback denials have no scoring effect at runtime.
tech.md (steering)	—	Steering says "Next.js 15" but installed version is 16.4.6 and all code uses 16 patterns (params as Promise, etc.).	Low	Update tech.md to say "Next.js 16" to avoid confusion for future contributors.
tech.md (steering)	—	Steering says 
gemini.ts
 (Gemini wrapper) but code puts Gemini in 
ai.ts
. 
gemini.ts
 does not exist.	Low	Either create 
gemini.ts
 as a re-export of 
ai.ts
, or update structure.md to reflect the actual file location.
alerts-and-report (code)	lib/alerts.ts	alert_sent payload stores alert_type as an extra key but CallEventPayloadSchema in db.ts only validates { type, channel, recipient }. The extra alert_type key is unvalidated and will be silently stripped by zod if strict parsing is added later.	Low	Either add alert_type to the alert_sent payload schema in db.ts, or use a different idempotency mechanism (e.g. a separate alerts_sent table column).
alerts-and-report (code)	lib/report.ts	buildAndStoreReport dynamically imports adminDb and CallSchema via import() inside the function body — unusual and slow on cold starts.	Low	Use static top-level imports.
Coverage check	—	Test-mode / mock telephony is listed as a coverage requirement in this review but no spec covers how to run tests without real Twilio or Gemini credentials. The simulator covers judges but not CI.	Medium	Add a task to conversation-and-scoring tasks: "Add vitest mock for Gemini (vi.mock) and a fake CallSid generator so unit tests run without env vars."
dashboard-and-simulator (code)	app/api/simulate	report-client.tsx referenced in app/reports/[id]/page.tsx does not exist on disk.	High	Write app/reports/[id]/report-client.tsx.
Recommended build order
data-model — schema migration, seed, 
db.ts
 ✅ done
call-handling — TwiML builders, webhooks, engine stub ✅ done
conversation-and-scoring — 
rules.ts
, 
ai.ts
, 
combine.ts
, 
conversation.ts
 ✅ code done; write spec markdown
safe-word-and-callback — 
safe-word.ts
, hold-check + callback-result routes, wire safeWordCorrect/callbackDenied into combineScores ✅ code done; write spec markdown + fix scoring wire-up
time-waster — time-waster persona branch in conversation engine, 180 s timer, state_change logging ✅ code done; write spec markdown
alerts-and-report — 
alerts.ts
, 
report.ts
, /reports/[id] page + report-client.tsx ✅ code done; write spec markdown; add report-client.tsx
dashboard-and-simulator — pages, Realtime client, /api/simulate ✅ code done; write spec markdown
Tests — twiml, twilio-validate, voice routes, scoring rules (property-based), fixtures — all pending across every spec
Summary
The specs are not fully ready to build: five of seven spec folders exist only as code, not as committed markdown, so they cannot be tracked or reviewed as specs. The most consequential functional gap is that safeWordCorrect and callbackDenied are hardcoded to false in 
conversation.ts
, meaning safe-word passes and callback denials have no effect on scoring at runtime despite being the product's primary defence. Everything else is low-severity cleanup.
