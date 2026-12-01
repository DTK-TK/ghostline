-- =============================================================================
-- Ghostline - demo seed
-- One household (family Sun, is_demo = true) with a bcrypt-hashed safe word,
-- two family members and one trusted contact.
--
-- Needs migrations 0001-0007 (0007 adds households.twilio_number and the
-- unique keys this file relies on).
--
-- Safe to run more than once (audit fix #4): every insert uses
-- ON CONFLICT DO NOTHING on a unique key, so a second run changes nothing.
--
-- Values come from Postgres settings, not environment variables. Set them in
-- the same script, before the DO block, for example in the SQL Editor:
--
--   SELECT set_config('app.seed_twilio_number',  '+1...', false);
--   SELECT set_config('app.seed_senior_phone',   '+1...', false);
--   SELECT set_config('app.seed_member1_name',   'Alex Sun', false);
--   SELECT set_config('app.seed_member1_phone',  '+1...', false);
--   SELECT set_config('app.seed_member2_name',   'Jordan Sun', false);
--   SELECT set_config('app.seed_member2_phone',  '+1...', false);
--   SELECT set_config('app.seed_contact_name',   'Dr. Rivera', false);
--   SELECT set_config('app.seed_contact_phone',  '+1...', false);
--   SELECT set_config('app.seed_safe_word_hash', '$2...', false);  -- optional
--
-- Every value is read with NULLIF(..., ''), so an unset OR empty setting
-- falls back to the fake placeholder below. Use only teammates' verified
-- numbers for real values.
--
-- Safe word: app.seed_safe_word_hash, if set, must be a bcryptjs hash of the
-- normalised word (lib/safe-word.ts hashSafeWord). Otherwise the demo word
-- 'pumpkin' is hashed here with pgcrypto (cost 12).
-- =============================================================================

DO $$
DECLARE
  v_household_id  uuid;
  v_twilio        text := COALESCE(NULLIF(current_setting('app.seed_twilio_number',  true), ''), '+15555550100');
  v_senior        text := COALESCE(NULLIF(current_setting('app.seed_senior_phone',   true), ''), '+15550000000');
  v_member1_name  text := COALESCE(NULLIF(current_setting('app.seed_member1_name',   true), ''), 'Alex Sun');
  v_member1_phone text := COALESCE(NULLIF(current_setting('app.seed_member1_phone',  true), ''), '+15550100001');
  v_member2_name  text := COALESCE(NULLIF(current_setting('app.seed_member2_name',   true), ''), 'Jordan Sun');
  v_member2_phone text := COALESCE(NULLIF(current_setting('app.seed_member2_phone',  true), ''), '+15550100002');
  v_contact_name  text := COALESCE(NULLIF(current_setting('app.seed_contact_name',   true), ''), 'Dr. Rivera');
  v_contact_phone text := COALESCE(NULLIF(current_setting('app.seed_contact_phone',  true), ''), '+15550100003');
  v_hash          text := NULLIF(current_setting('app.seed_safe_word_hash', true), '');
BEGIN
  IF v_hash IS NULL THEN
    v_hash := crypt('pumpkin', gen_salt('bf', 12));
  END IF;

  -- Household, keyed by the Ghostline number callers dial.
  INSERT INTO households (family_name, senior_phone, twilio_number, safe_word_hash, time_waster_enabled, is_demo)
  VALUES ('Sun', v_senior, v_twilio, v_hash, true, true)
  ON CONFLICT (twilio_number) DO NOTHING;

  SELECT id INTO v_household_id FROM households WHERE twilio_number = v_twilio;

  -- Family members (both get alerts; member 1 is the callback target).
  INSERT INTO family_members (household_id, name, phone, gets_alerts, is_callback_target)
  VALUES
    (v_household_id, v_member1_name, v_member1_phone, true, true),
    (v_household_id, v_member2_name, v_member2_phone, true, false)
  ON CONFLICT (household_id, phone) DO NOTHING;

  -- A trusted contact that rings straight through.
  INSERT INTO contacts (household_id, name, phone, relationship)
  VALUES (v_household_id, v_contact_name, v_contact_phone, 'doctor')
  ON CONFLICT (household_id, phone) DO NOTHING;

  RAISE NOTICE 'Demo household "Sun" ready (id %)', v_household_id;
END;
$$;
