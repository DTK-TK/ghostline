-- =============================================================================
-- Ghostline - mock_messages.kind gains "connected_call"
-- Migration: 0009_mock_connected_call.sql
--
-- MockTelephony.connectCall() now records a row when Ghostline puts a call
-- through to the resident (safe word correct, or a known contact), so the
-- /dev/phone family phone can show it. 0002 limited kind with a CHECK.
-- Safe to run more than once.
-- =============================================================================

ALTER TABLE mock_messages DROP CONSTRAINT IF EXISTS mock_messages_kind_check;
ALTER TABLE mock_messages
  ADD CONSTRAINT mock_messages_kind_check
  CHECK (kind IN ('sms', 'callback_call', 'connected_call'));
