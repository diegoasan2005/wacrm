-- ============================================================
-- 061_agenda_message_templates
--
-- Bind agenda WhatsApp messages to Meta-approved templates,
-- per ACCOUNT (one binding covers every member — agents included;
-- templates themselves are account-scoped since migration 017).
--
--   reminder_template_id   → the Utility template for "you have an
--                            upcoming appointment" messages.
--   invitation_template_id → the Marketing template for come-back
--                            invitations (no date by design — see
--                            docs/plantillas-whatsapp-agenda.md).
--
-- Nullable: with no binding the agenda history falls back to the
-- free-text templates (which only deliver inside Meta's 24h window).
-- ON DELETE SET NULL: deleting a template clears the binding and the
-- flow degrades gracefully.
--
-- RLS: no change needed — accounts_update (017) already restricts
-- writes to admins+, which is who should choose the templates.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS reminder_template_id UUID
    REFERENCES message_templates(id) ON DELETE SET NULL;

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS invitation_template_id UUID
    REFERENCES message_templates(id) ON DELETE SET NULL;
