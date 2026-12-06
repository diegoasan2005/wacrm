-- ============================================================
-- 064_contact_ids_with_appointments.sql — account-wide
-- "has appointments" set for Agenda Historial
--
-- The historial endpoint now also lists contacts that have never
-- booked any appointment, so they can be recontacted via WhatsApp
-- from the same table. Classifying "never booked" must be true at
-- ACCOUNT level, but the appointments RLS only shows agents their
-- OWN appointments — classifying from what the caller can see
-- would wrongly list other specialists' clients as "sin citas".
--
-- contact_ids_with_appointments(p_account_id uuid)
--   SECURITY DEFINER for that reason: returns the account-wide
--   distinct contact_id set from appointments (ALL time — the
--   endpoint's own query is bounded to the last 2 years, which is
--   NOT the same question). The RLS bypass stays scoped: the
--   function self-checks that the caller is a member of the
--   requested account before returning anything.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE OR REPLACE FUNCTION public.contact_ids_with_appointments(
  p_account_id UUID
) RETURNS TABLE (contact_id UUID)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_account_member(p_account_id) THEN
    RAISE EXCEPTION 'Not a member of this account' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT DISTINCT a.contact_id
    FROM appointments a
    WHERE a.account_id = p_account_id;
END;
$$;

REVOKE ALL ON FUNCTION public.contact_ids_with_appointments(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.contact_ids_with_appointments(UUID) TO authenticated;
