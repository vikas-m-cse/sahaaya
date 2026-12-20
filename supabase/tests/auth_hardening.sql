-- Run only in an isolated/staging Supabase project after applying all migrations.
-- No network requests are made by these assertions. Disable outbound webhooks
-- on staging before running. All database changes are rolled back.
BEGIN;

-- Validate grants, independent of UI route guards.
DO $$
BEGIN
  IF has_table_privilege('authenticated', 'public.profiles', 'INSERT')
    OR has_column_privilege('authenticated', 'public.profiles', 'role', 'UPDATE')
    OR has_column_privilege('authenticated', 'public.profiles', 'email', 'UPDATE')
    OR has_table_privilege('authenticated', 'public.old_age_homes', 'INSERT')
    OR has_table_privilege('authenticated', 'public.notifications', 'INSERT')
    OR has_function_privilege('authenticated', 'public.enqueue_sahaaya_email(uuid,text,jsonb)', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'Unsafe client permissions remain';
  END IF;
  IF NOT has_column_privilege('authenticated', 'public.profiles', 'full_name', 'UPDATE') THEN
    RAISE EXCEPTION 'Normal profile edit permission missing';
  END IF;
END
$$;

-- Synthetic Auth users; trigger must provision only permissible public roles.
INSERT INTO auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
VALUES
  ('cbe5ad46-9d1c-4def-8e5c-000000000001', 'authenticated', 'authenticated',
   'auth-regression-volunteer@example.invalid', now(), '{"full_name":"Regression volunteer","role":"admin"}', now(), now()),
  ('cbe5ad46-9d1c-4def-8e5c-000000000002', 'authenticated', 'authenticated',
   'auth-regression-home@example.invalid', now(), '{"full_name":"Regression coordinator","role":"home","home_name":"Regression home","resident_capacity":10}', now(), now());
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles
    WHERE id = 'cbe5ad46-9d1c-4def-8e5c-000000000001' AND role = 'volunteer')
    OR NOT EXISTS (SELECT 1 FROM public.volunteers
    WHERE profile_id = 'cbe5ad46-9d1c-4def-8e5c-000000000001')
    OR NOT EXISTS (SELECT 1 FROM public.old_age_homes
    WHERE profile_id = 'cbe5ad46-9d1c-4def-8e5c-000000000002'
      AND verification_status = 'pending' AND resident_capacity = 10) THEN
    RAISE EXCEPTION 'Signup provisioning regression';
  END IF;
END
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'cbe5ad46-9d1c-4def-8e5c-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000001","role":"authenticated"}', true);
DO $$
BEGIN
  IF public.is_admin() OR public.get_user_home_id() IS NOT NULL
     OR public.get_user_volunteer_id() IS NULL THEN
    RAISE EXCEPTION 'Incorrect role resolution';
  END IF;
  BEGIN
    UPDATE public.profiles SET role = 'admin' WHERE id = auth.uid();
    RAISE EXCEPTION 'Unsafe role update was not rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.profiles SET email = 'other@example.invalid' WHERE id = auth.uid();
    RAISE EXCEPTION 'Unsafe identity update was not rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.profiles SET full_name = 'Updated regression volunteer' WHERE id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Allowed profile edit failed'; END IF;
  -- Exercise the same preference upsert used by js/db.js.
  INSERT INTO public.volunteers (profile_id, interests)
  VALUES (auth.uid(), ARRAY['music'])
  ON CONFLICT (profile_id) DO UPDATE SET interests = EXCLUDED.interests;
END
$$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'cbe5ad46-9d1c-4def-8e5c-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000002","role":"authenticated"}', true);
DO $$
BEGIN
  IF public.is_admin() OR public.get_user_home_id() IS NULL
    OR public.get_user_volunteer_id() IS NOT NULL THEN
    RAISE EXCEPTION 'Incorrect care home role resolution';
  END IF;
  BEGIN
    UPDATE public.old_age_homes SET verification_status = 'documents_required'
    WHERE profile_id = auth.uid();
    RAISE EXCEPTION 'Unsafe verification update was not rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.old_age_homes SET description = 'Updated regression description'
  WHERE profile_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Allowed home edit failed'; END IF;
END
$$;
RESET ROLE;

-- Trusted admin promotion is still possible through an administrative SQL
-- operation; never allow this operation from the public application.
UPDATE public.profiles SET role = 'admin'
WHERE id = 'cbe5ad46-9d1c-4def-8e5c-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'cbe5ad46-9d1c-4def-8e5c-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000001","role":"authenticated"}', true);
DO $$
BEGIN
  IF NOT public.is_admin() OR public.get_user_volunteer_id() IS NOT NULL THEN
    RAISE EXCEPTION 'Trusted admin promotion or role isolation failed';
  END IF;
  UPDATE public.old_age_homes SET verification_status = 'documents_required'
  WHERE profile_id = 'cbe5ad46-9d1c-4def-8e5c-000000000002';
  IF NOT FOUND THEN RAISE EXCEPTION 'Trusted admin review failed'; END IF;
END
$$;
RESET ROLE;
ROLLBACK;
