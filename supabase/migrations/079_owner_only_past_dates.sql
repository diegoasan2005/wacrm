-- ============================================================
-- 079_owner_only_past_dates
--
-- Account policy: past-dated appointments are OWNER-frozen.
--
-- The owner (and only the owner) keeps the correction path for
-- past dates: register, move, edit any field, any status change.
-- admin / agent / viewer keep full control of TODAY and forward,
-- but for appointments dated BEFORE today (account timezone,
-- regardless of the hour) every change is refused:
--
--   1. create_appointment — only the owner registers a new
--      appointment with a past date (supersedes the agent-only
--      gate from 060; admins are now gated too).
--   2. update_appointment — a non-owner editing an appointment
--      dated before today raises (notes / service / duration /
--      contact / reschedule), and a non-owner cannot move an
--      appointment into the past either.
--   3. appointment_guard_transition — the same freeze at trigger
--      level so a crafted client PATCHing the table directly
--      under RLS cannot bypass the RPC checks. Evaluated BEFORE
--      the status/starts_at early-return so silent field edits
--      (notes-only, charged_value-style writes) are covered.
--
-- Callers without a profile (auth.uid() NULL — service role) are
-- exempt from the new freeze, matching the guard's existing role
-- lookup, so background flows keep working untouched.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ----------------------------------------------------------------
-- 1) create_appointment — past-date gate becomes non-owner-wide.
-- Same body as 060; the agent-only block moves out of the agent
-- branch and now applies to admin/agent/viewer alike.
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_appointment(
  p_contact_id UUID,
  p_service_id UUID,
  p_assigned_user_id UUID,
  p_starts_at TIMESTAMPTZ,
  p_duration_minutes INTEGER,
  p_notes TEXT DEFAULT NULL
) RETURNS appointments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_contact_account UUID;
  v_service record;
  v_assigned_account UUID;
  v_assigned_role account_role_enum;
  v_ends_at TIMESTAMPTZ;
  v_overlaps INT;
  v_row appointments;
  v_tz TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(timezone, 'America/Bogota') INTO v_tz
  FROM accounts WHERE id = v_caller_account_id;

  IF v_caller_role = 'viewer' THEN
    RAISE EXCEPTION 'Viewers cannot create appointments' USING ERRCODE = '42501';
  END IF;

  -- 079: only the owner registers appointments in past dates
  -- (account-local calendar day, regardless of the hour).
  IF v_caller_role <> 'owner'
     AND (p_starts_at AT TIME ZONE v_tz)::date
         < (now() AT TIME ZONE v_tz)::date THEN
    RAISE EXCEPTION
      'Only the owner can register appointments in the past'
      USING ERRCODE = '42501';
  END IF;

  IF v_caller_role = 'agent' THEN
    IF p_assigned_user_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Agents can only create appointments for themselves'
        USING ERRCODE = '42501';
    END IF;
    IF NOT (
      SELECT can_book_appointments FROM profiles WHERE user_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'You do not have permission to register appointments'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Contact must exist and belong to the caller's account.
  SELECT account_id INTO v_contact_account
  FROM contacts WHERE id = p_contact_id;
  IF v_contact_account IS NULL OR v_contact_account <> v_caller_account_id THEN
    RAISE EXCEPTION 'Contact not found in your account' USING ERRCODE = '22023';
  END IF;

  -- Service must exist, belong to the account, and be active +
  -- bookable.
  SELECT * INTO v_service FROM appointment_services WHERE id = p_service_id;
  IF v_service.id IS NULL OR v_service.account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Service not found in your account' USING ERRCODE = '22023';
  END IF;
  IF NOT v_service.is_active OR NOT v_service.available_for_booking THEN
    RAISE EXCEPTION 'The selected service is not available for booking'
      USING ERRCODE = '22023';
  END IF;

  IF p_duration_minutes IS NULL OR p_duration_minutes <= 0 THEN
    RAISE EXCEPTION 'Invalid duration' USING ERRCODE = '22023';
  END IF;

  -- Specialist must be a member of the same account (never a
  -- viewer — they don't attend customers) and never from another
  -- account.
  SELECT p.account_id, p.account_role
  INTO v_assigned_account, v_assigned_role
  FROM profiles p WHERE p.user_id = p_assigned_user_id;
  IF v_assigned_account IS NULL
     OR v_assigned_account <> v_caller_account_id
     OR v_assigned_role = 'viewer' THEN
    RAISE EXCEPTION 'The selected specialist is not eligible in your account'
      USING ERRCODE = '22023';
  END IF;

  v_ends_at := p_starts_at + make_interval(mins => p_duration_minutes);

  IF v_ends_at <= p_starts_at THEN
    RAISE EXCEPTION 'Invalid appointment window' USING ERRCODE = '22023';
  END IF;

  -- Working hours / exceptions.
  PERFORM appointment_validate_window(
    v_caller_account_id, p_assigned_user_id, p_starts_at, v_ends_at
  );

  -- Friendly overlap pre-check (blocking statuses only).
  SELECT count(*) INTO v_overlaps
  FROM appointments a
  WHERE a.assigned_user_id = p_assigned_user_id
    AND a.status IN ('PENDIENTE', 'CONFIRMADA', 'LLEGA TARDE')
    AND tstzrange(p_starts_at, v_ends_at, '[)') && tstzrange(a.starts_at, a.ends_at, '[)');

  IF v_overlaps > 0 THEN
    RAISE EXCEPTION 'That time slot is already taken for this specialist'
      USING ERRCODE = '22023';
  END IF;

  BEGIN
    INSERT INTO appointments (
      account_id, contact_id, service_id, service_name,
      assigned_user_id, created_by, starts_at, ends_at,
      duration_minutes, status, notes
    ) VALUES (
      v_caller_account_id, p_contact_id, p_service_id, v_service.name,
      p_assigned_user_id, auth.uid(), p_starts_at, v_ends_at,
      p_duration_minutes, 'PENDIENTE', p_notes
    )
    ON CONFLICT DO NOTHING
    RETURNING * INTO v_row;

    IF v_row.id IS NULL THEN
      -- Lost a race against the EXCLUDE index.
      RAISE EXCEPTION 'That time slot is already taken for this specialist'
        USING ERRCODE = '22023';
    END IF;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'That time slot is already taken for this specialist'
      USING ERRCODE = '22023';
  END;

  RETURN v_row;
END;
$$;

ALTER FUNCTION public.create_appointment(UUID, UUID, UUID, TIMESTAMPTZ, INTEGER, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_appointment(UUID, UUID, UUID, TIMESTAMPTZ, INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_appointment(UUID, UUID, UUID, TIMESTAMPTZ, INTEGER, TEXT) TO authenticated;

-- ----------------------------------------------------------------
-- 2) update_appointment — non-owner freeze for past-dated
-- appointments + no moving appointments into the past.
-- Same body as 051 plus the two 079 checks.
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_appointment(
  p_id UUID,
  p_contact_id UUID DEFAULT NULL,
  p_service_id UUID DEFAULT NULL,
  p_assigned_user_id UUID DEFAULT NULL,
  p_starts_at TIMESTAMPTZ DEFAULT NULL,
  p_duration_minutes INTEGER DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
) RETURNS appointments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_cur appointments;
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_tz TEXT;
  v_new_assigned UUID;
  v_new_start TIMESTAMPTZ;
  v_new_duration INTEGER;
  v_new_end TIMESTAMPTZ;
  v_new_contact UUID;
  v_new_service UUID;
  v_service_name TEXT;
  v_capacity INT;
  v_overlaps INT;
  v_row appointments;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_cur FROM appointments WHERE id = p_id;
  IF v_cur.id IS NULL THEN
    RAISE EXCEPTION 'Appointment not found' USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL OR v_caller_account_id <> v_cur.account_id THEN
    RAISE EXCEPTION 'Appointment not found in your account' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(timezone, 'America/Bogota') INTO v_tz
  FROM accounts WHERE id = v_caller_account_id;

  IF v_caller_role = 'viewer' THEN
    RAISE EXCEPTION 'Viewers cannot edit appointments' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role = 'agent' THEN
    IF v_cur.assigned_user_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Agents can only edit their own appointments'
        USING ERRCODE = '42501';
    END IF;
    IF NOT (
      SELECT can_book_appointments FROM profiles WHERE user_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'You do not have permission to edit appointments'
        USING ERRCODE = '42501';
    END IF;
    IF p_assigned_user_id IS NOT NULL
       AND p_assigned_user_id IS DISTINCT FROM v_cur.assigned_user_id THEN
      RAISE EXCEPTION 'Only administrators can reassign appointments'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_cur.status = 'CANCELADA' AND v_caller_role = 'agent' THEN
    RAISE EXCEPTION 'Cancelled appointments can only be corrected by an administrator'
      USING ERRCODE = '42501';
  END IF;

  -- 079: appointments dated before today are owner-frozen — a
  -- non-owner cannot edit ANY field (notes, service, duration,
  -- contact, time).
  IF v_caller_role <> 'owner'
     AND (v_cur.starts_at AT TIME ZONE v_tz)::date
         < (now() AT TIME ZONE v_tz)::date THEN
    RAISE EXCEPTION
      'Only the owner can modify appointments in the past'
      USING ERRCODE = '42501';
  END IF;

  v_new_assigned    := COALESCE(p_assigned_user_id, v_cur.assigned_user_id);
  v_new_start       := COALESCE(p_starts_at, v_cur.starts_at);
  v_new_duration    := COALESCE(p_duration_minutes, v_cur.duration_minutes);
  v_new_contact     := COALESCE(p_contact_id, v_cur.contact_id);
  v_new_service     := COALESCE(p_service_id, v_cur.service_id);
  v_new_end         := v_new_start + make_interval(mins => v_new_duration);

  -- 079: a non-owner cannot move an appointment into the past
  -- either (the date it lands on, not just where it comes from).
  IF v_caller_role <> 'owner'
     AND (v_new_start AT TIME ZONE v_tz)::date
         < (now() AT TIME ZONE v_tz)::date THEN
    RAISE EXCEPTION
      'Only the owner can register appointments in the past'
      USING ERRCODE = '42501';
  END IF;

  IF v_new_duration <= 0 THEN
    RAISE EXCEPTION 'Invalid duration' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM contacts c
    WHERE c.id = v_new_contact AND c.account_id = v_cur.account_id
  ) THEN
    RAISE EXCEPTION 'Contact not found in your account' USING ERRCODE = '22023';
  END IF;

  IF v_new_service IS DISTINCT FROM v_cur.service_id THEN
    SELECT name, max_concurrent INTO v_service_name, v_capacity
    FROM appointment_services
    WHERE id = v_new_service AND account_id = v_cur.account_id;
    IF v_service_name IS NULL THEN
      RAISE EXCEPTION 'Service not found in your account' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM appointment_services
      WHERE id = v_new_service AND is_active AND available_for_booking
    ) AND v_cur.status IN ('PENDIENTE', 'CONFIRMADA', 'LLEGA TARDE') THEN
      RAISE EXCEPTION 'The selected service is not available for booking'
        USING ERRCODE = '22023';
    END IF;
  ELSE
    SELECT name, max_concurrent INTO v_service_name, v_capacity
    FROM appointment_services WHERE id = v_new_service;
  END IF;
  v_capacity := COALESCE(v_capacity, 1);

  IF v_new_assigned IS DISTINCT FROM v_cur.assigned_user_id THEN
    IF NOT appointment_specialist_eligible(v_cur.account_id, v_new_assigned) THEN
      RAISE EXCEPTION 'The selected specialist is not eligible in your account'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF (v_new_start, v_new_end, v_new_assigned) IS DISTINCT FROM
     (v_cur.starts_at, v_cur.ends_at, v_cur.assigned_user_id) THEN
    PERFORM appointment_validate_window(
      v_cur.account_id, v_new_assigned, v_new_start, v_new_end
    );

    PERFORM pg_advisory_xact_lock(hashtextextended(v_new_assigned::text, 0));

    SELECT count(*) INTO v_overlaps
    FROM appointments a
    WHERE a.id <> v_cur.id
      AND a.assigned_user_id = v_new_assigned
      AND a.status IN ('PENDIENTE', 'CONFIRMADA', 'LLEGA TARDE')
      AND tstzrange(v_new_start, v_new_end, '[)') && tstzrange(a.starts_at, a.ends_at, '[)');

    IF v_overlaps >= v_capacity THEN
      RAISE EXCEPTION 'That time slot is already taken for this specialist'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE appointments SET
    contact_id        = v_new_contact,
    service_id        = v_new_service,
    service_name      = COALESCE(v_service_name, service_name),
    assigned_user_id  = v_new_assigned,
    starts_at         = v_new_start,
    ends_at           = v_new_end,
    duration_minutes  = v_new_duration,
    notes             = COALESCE(p_notes, notes)
  WHERE id = p_id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$fn$;

ALTER FUNCTION public.update_appointment(UUID, UUID, UUID, UUID, TIMESTAMPTZ, INTEGER, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.update_appointment(UUID, UUID, UUID, UUID, TIMESTAMPTZ, INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_appointment(UUID, UUID, UUID, UUID, TIMESTAMPTZ, INTEGER, TEXT) TO authenticated;

-- ----------------------------------------------------------------
-- 3) Transition/UPDATE guard — trigger-level mirror of the 079
-- freeze: catches direct table PATCHes under RLS that skip the
-- RPC. Evaluated before the status/starts_at early-return so
-- notes-only / charged_value-only writes on past appointments
-- are covered too. Owner and profile-less callers (service role)
-- are exempt.
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION appointment_guard_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role account_role_enum;
  v_is_own BOOLEAN;
  v_tz TEXT;
BEGIN
  -- 079: past-dated appointments are owner-frozen. Any change to
  -- a business field on an appointment dated before today (or a
  -- move INTO the past) is refused for non-owners. Runs before
  -- the early-return below so "silent" edits are also gated.
  IF NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
     OR NEW.service_id IS DISTINCT FROM OLD.service_id
     OR NEW.duration_minutes IS DISTINCT FROM OLD.duration_minutes
     OR NEW.notes IS DISTINCT FROM OLD.notes THEN
    SELECT account_role INTO v_role
    FROM profiles
    WHERE account_id = NEW.account_id AND user_id = auth.uid();

    IF v_role IS NOT NULL AND v_role <> 'owner' THEN
      SELECT COALESCE(timezone, 'America/Bogota') INTO v_tz
      FROM accounts WHERE id = NEW.account_id;
      IF v_tz IS NULL THEN
        v_tz := 'America/Bogota';
      END IF;

      IF (OLD.starts_at AT TIME ZONE v_tz)::date
         < (now() AT TIME ZONE v_tz)::date THEN
        RAISE EXCEPTION
          'Only the owner can modify appointments in the past'
          USING ERRCODE = '42501';
      END IF;

      IF (NEW.starts_at AT TIME ZONE v_tz)::date
         < (now() AT TIME ZONE v_tz)::date THEN
        RAISE EXCEPTION
          'Only the owner can register appointments in the past'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  IF NEW.status = OLD.status
     AND NEW.starts_at IS NOT DISTINCT FROM OLD.starts_at THEN
    RETURN NEW;
  END IF;

  SELECT account_role, (user_id = auth.uid())
  INTO v_role, v_is_own
  FROM profiles
  WHERE account_id = NEW.account_id AND user_id = auth.uid();

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Caller is not a member of this account'
      USING ERRCODE = '42501';
  END IF;

  IF v_role = 'agent' THEN
    -- 060: status changes are owner/admin-only.
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION
        'Agents cannot change appointment statuses'
        USING ERRCODE = '42501';
    END IF;
    -- 060: agents cannot move an appointment into the past either.
    SELECT COALESCE(timezone, 'America/Bogota') INTO v_tz
    FROM accounts WHERE id = NEW.account_id;
    IF (NEW.starts_at AT TIME ZONE v_tz)::date
       < (now() AT TIME ZONE v_tz)::date THEN
      RAISE EXCEPTION
        'Agents cannot move appointments into the past'
        USING ERRCODE = '42501';
    END IF;
  ELSIF v_role = 'viewer' THEN
    RAISE EXCEPTION 'Viewers cannot change appointment statuses'
      USING ERRCODE = '42501';
  END IF;
  -- owner / admin: allowed (correction path), audit trail records it.

  -- Bookkeeping for cancellations.
  IF NEW.status = 'CANCELADA' AND OLD.status <> 'CANCELADA' THEN
    NEW.cancelled_at := NOW();
    NEW.cancelled_by := auth.uid();
  ELSIF NEW.status <> 'CANCELADA' THEN
    NEW.cancelled_at := NULL;
    NEW.cancelled_by := NULL;
  END IF;

  RETURN NEW;
END;
$$;

-- The trigger already points at appointment_guard_transition();
-- CREATE OR REPLACE above re-applies the new logic in place.
