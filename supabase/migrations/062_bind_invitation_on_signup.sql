-- ============================================================
-- 062_bind_invitation_on_signup.sql — bind the invite at sign-up
--
-- Before this migration the invitee's role was applied in a SECOND
-- step: every sign-up created a personal account with role 'owner'
-- (017's handle_new_user), and the invited role (agent/admin/viewer)
-- only landed when the user came back to /join/<token> *authenticated*
-- and clicked "Accept" (redeem_invitation, 019). Any break in that
-- chain — confirmation email template with a fixed destination, email
-- verification opened on another browser (PKCE verifier cookie lives
-- in the requesting browser), "Confirm email" turned off in Supabase,
-- or simply not clicking — left the invitee as the owner of an orphan
-- personal account forever.
--
-- Now the sign-up form carries the SHA-256 of the invite token in the
-- user metadata (`invite_token_hash`, set client-side via WebCrypto —
-- the plaintext token never reaches the wire as metadata). This
-- replacement of handle_new_user consumes it atomically at sign-up:
--
--   1. Look up the invitation by token_hash with FOR UPDATE, so two
--      concurrent sign-ups with the same link can't both bind (the
--      loser sees accepted_at already set and falls back below).
--   2. If the invite exists, is unused and unexpired, create the
--      profile DIRECTLY in the inviter's account with the invite's
--      role, stamp the invitation accepted, and skip the personal
--      account entirely. The invitee is never an owner.
--   3. Any other case (no metadata, stale/expired/used link, unexpected
--      error) falls back to 017's behaviour: personal account + owner.
--      A dead link must not break sign-up.
--
-- Security notes
--   - The role never travels from the client: it is read from the
--     account_invitations row, whose CHECK (role <> 'owner') (017)
--     makes a privilege escalation to owner impossible. The client
--     only ever supplies an irreversible SHA-256 hex digest.
--   - account_invitations.account_id has an FK to accounts, so a
--     found invitation always points at a live account.
--
-- Companion code change: the sign-up page redirects to /dashboard
-- after verification (no /join round-trip) and forwards to /dashboard
-- immediately when Supabase returns a session ("Confirm email" off).
-- /join + "Accept" remain for users who already have an account.
--
-- Idempotent — CREATE OR REPLACE on a function the 017 trigger
-- (on_auth_user_created) already executes; the trigger itself is
-- untouched.
-- ============================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name TEXT;
  v_account_id UUID;
  v_invite_hash TEXT;
  v_inv account_invitations%ROWTYPE;
BEGIN
  v_full_name := COALESCE(NEW.raw_user_meta_data->>'full_name', '');
  v_invite_hash := NEW.raw_user_meta_data->>'invite_token_hash';

  -- ----------------------------------------------------------
  -- Invite-bound sign-up: profile born in the inviter's account.
  -- ----------------------------------------------------------
  IF v_invite_hash IS NOT NULL AND v_invite_hash <> '' THEN
    BEGIN
      SELECT * INTO v_inv
      FROM account_invitations
      WHERE token_hash = v_invite_hash
      FOR UPDATE;

      IF FOUND
         AND v_inv.accepted_at IS NULL
         AND v_inv.expires_at > NOW() THEN
        INSERT INTO public.profiles
          (user_id, full_name, email, account_id, account_role)
        VALUES
          (NEW.id, v_full_name, NEW.email, v_inv.account_id, v_inv.role);

        UPDATE account_invitations
        SET accepted_at = NOW(),
            accepted_by_user_id = NEW.id
        WHERE id = v_inv.id;

        RETURN NEW;
      END IF;
      -- Not found / used / expired → fall through to a personal
      -- account; the stale link must not block sign-up.
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Invitation binding failed for user %: %',
        NEW.id, SQLERRM;
      -- Fall through to a personal account as well.
    END;
  END IF;

  -- ----------------------------------------------------------
  -- Default (unchanged 017 behaviour): personal account + owner.
  -- ----------------------------------------------------------
  INSERT INTO public.accounts (name, owner_user_id)
  VALUES (COALESCE(NULLIF(v_full_name, ''), NEW.email, 'My account'), NEW.id)
  RETURNING id INTO v_account_id;

  INSERT INTO public.profiles (user_id, full_name, email, account_id, account_role)
  VALUES (NEW.id, v_full_name, NEW.email, v_account_id, 'owner');

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to bootstrap account/profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user() OWNER TO postgres;
