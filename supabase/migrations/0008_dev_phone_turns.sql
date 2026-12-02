-- 0008_dev_phone_turns.sql
-- DEMO_MODE: per-session rate limit on POST /api/dev/phone/turn.
--
-- One row per accepted browser-phone turn. session_id is a random id kept in
-- an httpOnly cookie (no personal data). The route counts the rows of one
-- session in the last 10 minutes and refuses past 30, so a judge cannot burn
-- the Gemini free quota. State is in the database because serverless
-- functions do not share memory.
--
-- Row level security is on with no policies: only the service role (server
-- code) can read or write the table; the browser's anon key cannot.
--
-- Safe to run twice.
CREATE TABLE IF NOT EXISTS dev_phone_turns (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dev_phone_turns_session_created_idx
  ON dev_phone_turns (session_id, created_at DESC);
ALTER TABLE dev_phone_turns ENABLE ROW LEVEL SECURITY;