-- ============================================================
-- 063_self_heal_redeem.sql — redeem_invitation heals a missing profile
--
-- Symptom this fixes: clicking "Accept invitation" on /join/<token>
-- failed with "Caller has no profile" (SQLSTATE 42501 from 019's
-- redeem_invitation).
--
-- Cause: an authenticated caller whose auth.users row has NO profiles
-- row. That state is not supposed to exist — handle_new_user creates
-- the profile at sign-up — but the trigger's EXCEPTION handler
-- deliberately swallows failures (RAISE WARNING + RETURN NEW) so a
-- broken bootstrap can never block sign-up itself, leaving an auth
-- user with no profile and no account. Production had four such
-- orphans from a Dec 1–5 window; the two with confirmed emails could
-- sign in, open an invite link, and hit this error on Accept.
--
-- Fix: when the caller has no usable profile, redeem_invitation now
-- bootstraps the personal account + owner profile their sign-up was
-- supposed to create (same columns/fallbacks as handle_new_user),
-- and then continues through the existing safety checks. A freshly
-- healed account is empty and solely owned, so the redeem proceeds
-- normally: the profile moves into the inviter's account with the
-- invited role and the empty personal account is cleaned up.
--
-- The heal is race-safe: a concurrent redeem healing the same caller
-- collides on idx_accounts_one_per_owner; the EXCEPTION handler
-- re-reads the profile the winner created and carries on. Only a
-- still-missing profile after that re-read (caller not in auth.users
-- at all) re-raises the original 42501.
--
-- Idempotent — CREATE OR REPLACE on the 019 function; grants and the
-- refusal contract (42501/22023/23505 → 401/400/409) are unchanged.
-- ============================================================

CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID  -- the joined account_id
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  -- Caller's current account + its owner.
  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id;

  -- 063 self-heal: the caller authenticated but has no profile (a
  -- sign-up whose bootstrap trigger failed). Rebuild what sign-up
  -- should have created, then keep going — an invite link must not
  -- dead-end because of it.
  IF v_old_account_id IS NULL THEN
    BEGIN
      INSERT INTO accounts (name, owner_user_id)
      SELECT COALESCE(
               NULLIF(u.raw_user_meta_data->>'full_name', ''),
               NULLIF(u.email, ''),
               'My account'),
             u.id
      FROM auth.users u
      WHERE u.id = v_caller_id
      RETURNING id INTO v_old_account_id;

      INSERT INTO profiles (user_id, full_name, email, account_id, account_role)
      SELECT u.id,
             COALESCE(u.raw_user_meta_data->>'full_name', ''),
             COALESCE(u.email, ''),
             v_old_account_id,
             'owner'
      FROM auth.users u
      WHERE u.id = v_caller_id;

      v_old_account_owner := v_caller_id;
    EXCEPTION WHEN OTHERS THEN
      -- Concurrent redeem healed this caller first and we lost the
      -- race on idx_accounts_one_per_owner: re-read what it made.
      SELECT p.account_id, a.owner_user_id
      INTO v_old_account_id, v_old_account_owner
      FROM profiles p
      JOIN accounts a ON a.id = p.account_id
      WHERE p.user_id = v_caller_id;

      IF v_old_account_id IS NULL THEN
        RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
      END IF;
    END;
  END IF;

  -- Edge case: the inviter sent themselves a link, or the
  -- caller is somehow already in the inviter's account.
  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  -- Safety: the caller must be the SOLE OWNER of their current
  -- account (i.e. their fresh personal account from signup or a
  -- prior removal). Any other state means they're either:
  --   - a member of another shared account (joining a second
  --     would silently orphan their access to the first), or
  --   - the owner of an account with teammates (they'd abandon
  --     their team to join the inviter's).
  -- Either way, the safe answer is "make a different login".
  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Belt: even if they own their account, refuse if it has any
  -- domain data — joining would orphan their contacts, deals,
  -- broadcasts, automations, flows, templates, etc.
  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Move the profile first so the cascade-on-delete of the old
  -- account doesn't try to nuke this user's profile too.
  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  -- Clean up the orphan personal account. Empty by the checks
  -- above, so this is purely housekeeping — no cascades fire
  -- because no other rows reference it.
  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
