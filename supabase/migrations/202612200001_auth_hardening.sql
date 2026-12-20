-- SAHAAYA: authentication and authorization hardening.
-- Apply after all migrations through 202611190005. Test in staging first.
-- Do not re-run older auth trigger files after this migration.
BEGIN;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  user_role TEXT;
BEGIN
  -- Signup metadata is supplied by the client. Never grant admin from it.
  user_role := CASE WHEN new.raw_user_meta_data->>'role' = 'home'
                    THEN 'home' ELSE 'volunteer' END;

  -- 1. Insert into public.profiles
  INSERT INTO public.profiles (
    id,
    full_name,
    email,
    phone,
    role,
    avatar_url
  )
  VALUES (
    new.id,
    COALESCE(new.raw_user_meta_data->>'full_name', split_part(COALESCE(new.email, new.phone, 'Volunteer'), '@', 1)),
    new.email,
    new.raw_user_meta_data->>'phone',
    user_role,
    new.raw_user_meta_data->>'avatar_url'
  )
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    phone = EXCLUDED.phone;

  -- 2. If role is volunteer, create record in public.volunteers
  IF user_role = 'volunteer' THEN
    INSERT INTO public.volunteers (
      profile_id,
      interests,
      availability,
      preferred_activity_types,
      preferred_area
    )
    VALUES (
      new.id,
      COALESCE(
        ARRAY(SELECT jsonb_array_elements_text(new.raw_user_meta_data->'interests')),
        '{}'::text[]
      ),
      COALESCE(
        ARRAY(SELECT jsonb_array_elements_text(new.raw_user_meta_data->'availability')),
        '{}'::text[]
      ),
      '{}'::text[],
      new.raw_user_meta_data->>'preferred_area'
    )
    ON CONFLICT (profile_id) DO NOTHING;
  END IF;

  -- 3. If role is home, create record in public.old_age_homes
  IF user_role = 'home' THEN
    INSERT INTO public.old_age_homes (
      profile_id,
      name,
      description,
      address,
      city,
      contact_phone,
      resident_capacity,
      verification_status
    )
    VALUES (
      new.id,
      COALESCE(new.raw_user_meta_data->>'home_name', 'Senior Care Home'),
      COALESCE(new.raw_user_meta_data->>'description', 'Dedicated senior care and assisted living residence.'),
      COALESCE(new.raw_user_meta_data->>'address', 'Bengaluru'),
      COALESCE(new.raw_user_meta_data->>'city', 'Bengaluru'),
      COALESCE(new.raw_user_meta_data->>'phone', ''),
      NULLIF(new.raw_user_meta_data->>'resident_capacity', '')::INTEGER,
      'pending'
    )
    ON CONFLICT (profile_id) DO NOTHING;
  END IF;

  RETURN new;
END;
$$;

-- Drop trigger if it already exists and recreate
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();


-- Profiles are provisioned by the trusted auth.users trigger, not clients.
DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
REVOKE INSERT ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
REVOKE UPDATE ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
GRANT UPDATE (full_name, phone, avatar_url) ON TABLE public.profiles TO authenticated;

-- Defense in depth against legacy column grants or future grant changes.
CREATE OR REPLACE FUNCTION public.sahaaya_guard_profile_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND (
    NEW.id IS DISTINCT FROM OLD.id OR
    NEW.role IS DISTINCT FROM OLD.role OR
    NEW.email IS DISTINCT FROM OLD.email OR
    NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'Identity and role changes require a trusted administrative process'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_sahaaya_guard_profile_identity ON public.profiles;
CREATE TRIGGER trg_sahaaya_guard_profile_identity
BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.sahaaya_guard_profile_identity();

-- Ownership helpers must match the actual application role. This also prevents
-- legacy duplicate role records from being used as a different identity.
CREATE OR REPLACE FUNCTION public.get_user_home_id()
RETURNS UUID LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT h.id FROM public.old_age_homes h
  JOIN public.profiles p ON p.id = h.profile_id
  WHERE h.profile_id = auth.uid() AND p.role = 'home'
  LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION public.get_user_volunteer_id()
RETURNS UUID LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT v.id FROM public.volunteers v
  JOIN public.profiles p ON p.id = v.profile_id
  WHERE v.profile_id = auth.uid() AND p.role = 'volunteer'
  LIMIT 1;
$$;

-- Volunteers may still upsert their preferences using profile_id.
DROP POLICY IF EXISTS "Volunteers can insert own record" ON public.volunteers;
CREATE POLICY "Volunteers can insert own record"
ON public.volunteers FOR INSERT TO authenticated
WITH CHECK (
  profile_id = auth.uid()
  AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'volunteer')
);
DROP POLICY IF EXISTS "Volunteers can update own record" ON public.volunteers;
CREATE POLICY "Volunteers can update own record"
ON public.volunteers FOR UPDATE TO authenticated
USING (id = public.get_user_volunteer_id() OR public.is_admin())
WITH CHECK (
  (profile_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'volunteer'))
  OR public.is_admin()
);

-- Care-home identities are provisioned by signup. RLS no longer uses a
-- self-referencing old_age_homes subquery to compare verification_status.
DROP POLICY IF EXISTS "Homes can register their facility" ON public.old_age_homes;
REVOKE INSERT ON TABLE public.old_age_homes FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Homes can update own details" ON public.old_age_homes;
CREATE POLICY "Homes can update own details"
ON public.old_age_homes FOR UPDATE TO authenticated
USING (id = public.get_user_home_id() OR public.is_admin())
WITH CHECK (id = public.get_user_home_id() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.sahaaya_guard_role_record_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND (
    NEW.id IS DISTINCT FROM OLD.id OR NEW.profile_id IS DISTINCT FROM OLD.profile_id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'Role record ownership cannot be changed in the browser'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_sahaaya_guard_volunteer_owner ON public.volunteers;
CREATE TRIGGER trg_sahaaya_guard_volunteer_owner BEFORE UPDATE ON public.volunteers
FOR EACH ROW EXECUTE FUNCTION public.sahaaya_guard_role_record_owner();
DROP TRIGGER IF EXISTS trg_sahaaya_guard_home_owner ON public.old_age_homes;
CREATE TRIGGER trg_sahaaya_guard_home_owner BEFORE UPDATE ON public.old_age_homes
FOR EACH ROW EXECUTE FUNCTION public.sahaaya_guard_role_record_owner();

CREATE OR REPLACE FUNCTION public.sahaaya_guard_home_review()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND NOT public.is_admin() THEN
    IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
      OR NEW.verification_checks IS DISTINCT FROM OLD.verification_checks
      OR NEW.trust_score IS DISTINCT FROM OLD.trust_score THEN
      RAISE EXCEPTION 'Only administrators can modify verification decisions'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.verification_documents IS DISTINCT FROM OLD.verification_documents
      AND OLD.verification_status <> 'documents_required' THEN
      RAISE EXCEPTION 'Documents may only be submitted during the evidence stage'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_sahaaya_guard_home_review ON public.old_age_homes;
CREATE TRIGGER trg_sahaaya_guard_home_review BEFORE UPDATE ON public.old_age_homes
FOR EACH ROW EXECUTE FUNCTION public.sahaaya_guard_home_review();

-- Verify each required document has an actual, distinct private storage object
-- under the correct owner's folder. Admin must still inspect its contents.
CREATE OR REPLACE FUNCTION public.enforce_home_verification_gate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  docs JSONB;
  matched_kinds INTEGER;
  matched_paths INTEGER;
BEGIN
  IF NEW.verification_status = 'verified'
     AND OLD.verification_status IS DISTINCT FROM 'verified' THEN
    docs := COALESCE(NEW.verification_documents, '[]'::jsonb);
    IF OLD.verification_status <> 'documents_required' OR jsonb_typeof(docs) <> 'array' THEN
      RAISE EXCEPTION 'Final verification requires the evidence submission stage';
    END IF;
    SELECT COUNT(DISTINCT d->>'kind'), COUNT(DISTINCT d->>'path')
    INTO matched_kinds, matched_paths
    FROM jsonb_array_elements(docs) d
    JOIN storage.objects o ON o.bucket_id = 'home-verification' AND o.name = d->>'path'
    WHERE split_part(o.name, '/', 1) = NEW.profile_id::text
      AND d->>'kind' IN ('legal_registration', 'address_proof', 'safety_policy');
    -- Require a different object for each evidence category.
    IF matched_kinds <> 3 OR matched_paths < 3 OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(docs) d
      WHERE d->>'kind' IN ('legal_registration', 'address_proof', 'safety_policy')
      GROUP BY d->>'path' HAVING COUNT(DISTINCT d->>'kind') > 1
    ) THEN
      RAISE EXCEPTION 'Final approval requires three distinct uploaded evidence documents';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_enforce_home_verification_gate ON public.old_age_homes;
CREATE TRIGGER trg_enforce_home_verification_gate BEFORE UPDATE OF verification_status ON public.old_age_homes
FOR EACH ROW EXECUTE FUNCTION public.enforce_home_verification_gate();

-- Only the document submission stage may upload evidence.
DROP POLICY IF EXISTS "Home owners upload own verification evidence" ON storage.objects;
CREATE POLICY "Home owners upload own verification evidence"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'home-verification'
  AND (storage.foldername(name))[1] = auth.uid()::text
  AND EXISTS (
    SELECT 1 FROM public.old_age_homes h
    WHERE h.id = public.get_user_home_id() AND h.verification_status = 'documents_required'
  )
);

-- New applications cannot be submitted already approved or with a fabricated
-- coordinator decision. Non-admins may not rewrite ownership of an application.
DROP POLICY IF EXISTS "Volunteers can apply to activities" ON public.applications;
CREATE POLICY "Volunteers can apply to activities"
ON public.applications FOR INSERT TO authenticated
WITH CHECK (
  volunteer_id = public.get_user_volunteer_id() AND status = 'applied'
  AND reviewed_at IS NULL AND coordinator_note IS NULL
  AND EXISTS (
    SELECT 1 FROM public.activities act
    JOIN public.old_age_homes h ON h.id = act.home_id
    WHERE act.id = activity_id AND act.status = 'open' AND h.verification_status = 'verified'
  )
);
CREATE OR REPLACE FUNCTION public.sahaaya_guard_application_update()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF NEW.id IS DISTINCT FROM OLD.id
      OR NEW.activity_id IS DISTINCT FROM OLD.activity_id
      OR NEW.volunteer_id IS DISTINCT FROM OLD.volunteer_id
      OR NEW.applied_at IS DISTINCT FROM OLD.applied_at THEN
      RAISE EXCEPTION 'Application ownership cannot be changed' USING ERRCODE = '42501';
    END IF;
    IF NOT public.is_admin() AND OLD.volunteer_id = public.get_user_volunteer_id() THEN
      IF OLD.status <> 'applied' OR NEW.status <> 'cancelled'
        OR NEW.coordinator_note IS DISTINCT FROM OLD.coordinator_note
        OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
        OR NEW.volunteer_note IS DISTINCT FROM OLD.volunteer_note THEN
        RAISE EXCEPTION 'Volunteers may only cancel an application under review'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_sahaaya_guard_application_update ON public.applications;
CREATE TRIGGER trg_sahaaya_guard_application_update BEFORE UPDATE ON public.applications
FOR EACH ROW EXECUTE FUNCTION public.sahaaya_guard_application_update();

-- No application code uses public.notifications.insert; arbitrary clients
-- should not be able to create notifications for other accounts.
DROP POLICY IF EXISTS "Authenticated users can trigger notifications" ON public.notifications;
REVOKE INSERT ON TABLE public.notifications FROM PUBLIC, anon, authenticated;

-- Deliver operational emails only to verified Auth email addresses, not
-- editable profile metadata. Correct the invalid profile_id column reference
-- in the application-created trigger from 202611190005.
CREATE OR REPLACE FUNCTION public.enqueue_sahaaya_email(
  p_profile_id UUID,
  p_event_type TEXT,
  p_payload JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.email_outbox (
    recipient_profile_id, recipient_email, recipient_name,
    recipient_role, event_type, payload
  )
  SELECT
    p.id,
    NULLIF(btrim(u.email), ''),
    p.full_name,
    p.role,
    p_event_type,
    COALESCE(p_payload, '{}'::jsonb)
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE p.id = p_profile_id
    AND p.role IN ('volunteer', 'home', 'admin')
    AND u.email_confirmed_at IS NOT NULL
    AND NULLIF(btrim(u.email), '') IS NOT NULL;
END;
$$;


CREATE OR REPLACE FUNCTION public.notify_sahaaya_application_created()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v RECORD;
  admin_id UUID;
  event_payload JSONB;
BEGIN
  SELECT
    h.profile_id AS home_profile_id,
    h.name AS home_name,
    a.title AS activity_title,
    a.date AS activity_date,
    a.start_time,
    a.end_time,
    vol.profile_id AS volunteer_profile_id,
    vp.full_name AS volunteer_name
  INTO v
  FROM public.activities a
  JOIN public.old_age_homes h ON h.id = a.home_id
  JOIN public.volunteers vol ON vol.id = NEW.volunteer_id
  JOIN public.profiles vp ON vp.id = vol.profile_id
  WHERE a.id = NEW.activity_id;

  IF NOT FOUND THEN RETURN NEW; END IF;

  event_payload := jsonb_build_object(
    'application_id', NEW.id,
    'activity_title', v.activity_title,
    'activity_date', v.activity_date,
    'start_time', v.start_time,
    'end_time', v.end_time,
    'home_name', v.home_name,
    'volunteer_name', v.volunteer_name,
    'status', NEW.status
  );

  PERFORM public.enqueue_sahaaya_email(v.home_profile_id, 'application_received', event_payload);

  FOR admin_id IN SELECT id FROM public.profiles WHERE role = 'admin' LOOP
    PERFORM public.enqueue_sahaaya_email(admin_id, 'application_received', event_payload);
  END LOOP;

  RETURN NEW;
END;
$$;


REVOKE ALL ON FUNCTION public.enqueue_sahaaya_email(UUID, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_sahaaya_application_created() FROM PUBLIC, anon, authenticated;

COMMIT;
