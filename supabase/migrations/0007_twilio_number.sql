-- 0007_twilio_number.sql
-- Audit fix #1: store the Ghostline (Twilio) number separately from the
-- senior's real phone.
--
--   households.twilio_number  the number callers dial. /api/voice/incoming
--                             finds the household by it (unique).
--   households.senior_phone   the real phone a call is put through to.
--
-- Before this, both jobs used senior_phone, so a real call either found no
-- household or dialled the Twilio number itself.
--
-- Audit fix #4: unique keys so supabase/seeds/demo.sql can use
-- ON CONFLICT DO NOTHING and be run more than once.
--
-- Safe to run twice.

ALTER TABLE households ADD COLUMN IF NOT EXISTS twilio_number text;

-- NULLs are distinct, so households without a number yet do not clash.
CREATE UNIQUE INDEX IF NOT EXISTS households_twilio_number_unique
  ON households (twilio_number);

-- Remove duplicate rows (keep one) before the unique indexes are built.
DELETE FROM contacts a
  USING contacts b
  WHERE a.household_id = b.household_id
    AND a.phone = b.phone
    AND a.id > b.id;

DELETE FROM family_members a
  USING family_members b
  WHERE a.household_id = b.household_id
    AND a.phone = b.phone
    AND a.id > b.id;

CREATE UNIQUE INDEX IF NOT EXISTS contacts_household_phone_unique
  ON contacts (household_id, phone);

CREATE UNIQUE INDEX IF NOT EXISTS family_members_household_phone_unique
  ON family_members (household_id, phone);
