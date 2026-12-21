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
  IF to_regprocedure('public.is_admin()') IS NOT NULL
    OR to_regprocedure('public.get_user_home_id()') IS NOT NULL
    OR to_regprocedure('public.get_user_volunteer_id()') IS NOT NULL
    OR has_function_privilege('anon', 'sahaaya_private.is_admin()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.handle_new_user()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.enforce_home_verification_gate()', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'sahaaya_private.is_admin()', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'Unsafe helper visibility or trigger execution grants';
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
  IF sahaaya_private.is_admin() OR sahaaya_private.get_user_home_id() IS NOT NULL
     OR sahaaya_private.get_user_volunteer_id() IS NULL THEN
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
  IF sahaaya_private.is_admin() OR sahaaya_private.get_user_home_id() IS NULL
    OR sahaaya_private.get_user_volunteer_id() IS NOT NULL THEN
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
-- Clear the simulated JWT before the trusted operation (including old triggers).
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT set_config('request.jwt.claims', '{}', true);
UPDATE public.profiles SET role = 'admin'
WHERE id = 'cbe5ad46-9d1c-4def-8e5c-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'cbe5ad46-9d1c-4def-8e5c-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000001","role":"authenticated"}', true);
DO $$
BEGIN
  IF NOT sahaaya_private.is_admin() OR sahaaya_private.get_user_volunteer_id() IS NOT NULL THEN
    RAISE EXCEPTION 'Trusted admin promotion or role isolation failed';
  END IF;
  UPDATE public.old_age_homes SET verification_status = 'documents_required'
  WHERE profile_id = 'cbe5ad46-9d1c-4def-8e5c-000000000002';
  IF NOT FOUND THEN RAISE EXCEPTION 'Trusted admin review failed'; END IF;
END
$$;
RESET ROLE;

-- Extended workflow: these are synthetic storage metadata rows, not actual
-- uploaded files. Real Storage uploads/downloads must also be tested in staging.
INSERT INTO auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
VALUES
  ('cbe5ad46-9d1c-4def-8e5c-000000000003', 'authenticated', 'authenticated',
   'auth-regression-applicant@example.invalid', now(), '{"role":"volunteer"}', now(), now()),
  ('cbe5ad46-9d1c-4def-8e5c-000000000004', 'authenticated', 'authenticated',
   'auth-regression-unconfirmed@example.invalid', NULL, '{"role":"volunteer"}', now(), now());

-- The owner can submit evidence, but may neither self-approve nor upload
-- objects under a different identity.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'cbe5ad46-9d1c-4def-8e5c-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000002","role":"authenticated"}', true);
DO $$
BEGIN
  BEGIN
    INSERT INTO storage.objects (bucket_id, name)
    VALUES ('home-verification', 'cbe5ad46-9d1c-4def-8e5c-000000000003/foreign.pdf');
    RAISE EXCEPTION 'Cross-owner evidence insert was not rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  INSERT INTO storage.objects (bucket_id, name) VALUES
    ('home-verification', auth.uid()::text || '/legal.pdf'),
    ('home-verification', auth.uid()::text || '/address.pdf'),
    ('home-verification', auth.uid()::text || '/safety.pdf');
  UPDATE public.old_age_homes
  SET verification_documents = jsonb_build_array(
    jsonb_build_object('kind','legal_registration','path',auth.uid()::text || '/legal.pdf'),
    jsonb_build_object('kind','address_proof','path',auth.uid()::text || '/address.pdf'),
    jsonb_build_object('kind','safety_policy','path',auth.uid()::text || '/missing.pdf'))
  WHERE profile_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Evidence submission failed'; END IF;
END
$$;
RESET ROLE;

-- Admin cannot finish verification on nonexistent evidence, but can approve
-- after the owner submits the valid paths.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'cbe5ad46-9d1c-4def-8e5c-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000001","role":"authenticated"}', true);
DO $$
BEGIN
  BEGIN
    UPDATE public.old_age_homes SET verification_status = 'verified'
    WHERE profile_id = 'cbe5ad46-9d1c-4def-8e5c-000000000002';
    RAISE EXCEPTION 'Missing evidence was not rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Final approval requires three distinct uploaded evidence documents' THEN RAISE; END IF;
  END;
END
$$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'cbe5ad46-9d1c-4def-8e5c-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000002","role":"authenticated"}', true);
UPDATE public.old_age_homes
SET verification_documents = jsonb_set(verification_documents, '{2,path}', to_jsonb(auth.uid()::text || '/safety.pdf'))
WHERE profile_id = auth.uid();
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'cbe5ad46-9d1c-4def-8e5c-000000000001', true);
SELECT set_config('request.jwt.claims', '{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000001","role":"authenticated"}', true);
UPDATE public.old_age_homes SET verification_status = 'verified'
WHERE profile_id = 'cbe5ad46-9d1c-4def-8e5c-000000000002';
RESET ROLE;

-- Published by the approved home, then applied to by a volunteer.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'cbe5ad46-9d1c-4def-8e5c-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000002","role":"authenticated"}', true);
INSERT INTO public.activities (id, home_id, title, description, activity_type, date, start_time, end_time, volunteers_required)
VALUES ('cbe5ad46-9d1c-4def-8e5c-000000000005', sahaaya_private.get_user_home_id(),
  'Regression activity', 'Synthetic fixture', 'music', CURRENT_DATE + 1, '10:00', '12:00', 2);
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'cbe5ad46-9d1c-4def-8e5c-000000000003', true);
SELECT set_config('request.jwt.claims', '{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000003","role":"authenticated"}', true);
DO $$
BEGIN
  BEGIN
    INSERT INTO public.applications (activity_id, volunteer_id, status)
    VALUES ('cbe5ad46-9d1c-4def-8e5c-000000000005', sahaaya_private.get_user_volunteer_id(), 'approved');
    RAISE EXCEPTION 'Preapproved application was not rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  INSERT INTO public.applications (id, activity_id, volunteer_id, volunteer_note)
  VALUES ('cbe5ad46-9d1c-4def-8e5c-000000000006',
    'cbe5ad46-9d1c-4def-8e5c-000000000005', sahaaya_private.get_user_volunteer_id(), 'Fixture application');
  BEGIN
    UPDATE public.applications SET status = 'approved'
    WHERE id = 'cbe5ad46-9d1c-4def-8e5c-000000000006';
    RAISE EXCEPTION 'Self-approval was not rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  INSERT INTO public.application_messages (application_id, sender_id, sender_role, message)
  VALUES ('cbe5ad46-9d1c-4def-8e5c-000000000006', auth.uid(), 'volunteer', 'Fixture message');
END
$$;
RESET ROLE;

-- An unrelated volunteer cannot see the application or conversation.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'cbe5ad46-9d1c-4def-8e5c-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000004","role":"authenticated"}', true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.applications WHERE id = 'cbe5ad46-9d1c-4def-8e5c-000000000006')
    OR EXISTS (SELECT 1 FROM public.application_messages WHERE application_id = 'cbe5ad46-9d1c-4def-8e5c-000000000006')
  THEN RAISE EXCEPTION 'Unrelated user can read private application or chat'; END IF;
  BEGIN
    INSERT INTO public.application_messages (application_id, sender_id, sender_role, message)
    VALUES ('cbe5ad46-9d1c-4def-8e5c-000000000006', auth.uid(), 'volunteer', 'Unauthorized fixture');
    RAISE EXCEPTION 'Unrelated user can send messages';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;
RESET ROLE;

-- Host reviews, replies and records attendance using the application's fields.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'cbe5ad46-9d1c-4def-8e5c-000000000002', true);
SELECT set_config('request.jwt.claims', '{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000002","role":"authenticated"}', true);
DO $$
BEGIN
  UPDATE public.applications SET status = 'approved', reviewed_at = now(), coordinator_note = 'Fixture approved'
  WHERE id = 'cbe5ad46-9d1c-4def-8e5c-000000000006';
  IF NOT FOUND THEN RAISE EXCEPTION 'Host approval failed'; END IF;
  INSERT INTO public.application_messages (application_id, sender_id, sender_role, message)
  VALUES ('cbe5ad46-9d1c-4def-8e5c-000000000006', auth.uid(), 'home', 'Fixture reply');
  INSERT INTO public.attendance (activity_id, volunteer_id, status, hours)
  SELECT activity_id, volunteer_id, 'present', 2 FROM public.applications
  WHERE id = 'cbe5ad46-9d1c-4def-8e5c-000000000006'
  ON CONFLICT (activity_id, volunteer_id) DO UPDATE SET status = EXCLUDED.status, hours = EXCLUDED.hours;
  IF NOT FOUND THEN RAISE EXCEPTION 'Host attendance failed'; END IF;
  UPDATE public.applications SET status = 'attended', reviewed_at = now()
  WHERE id = 'cbe5ad46-9d1c-4def-8e5c-000000000006';
END
$$;
RESET ROLE;

-- Exercise trusted outbox function and assert expected workflow events.
-- Profiles may have stale email data; only confirmed Auth email is used.
UPDATE public.profiles SET email = 'stale-profile@example.invalid'
WHERE id = 'cbe5ad46-9d1c-4def-8e5c-000000000003';
SELECT public.enqueue_sahaaya_email('cbe5ad46-9d1c-4def-8e5c-000000000003','application_status_changed','{}');
SELECT public.enqueue_sahaaya_email('cbe5ad46-9d1c-4def-8e5c-000000000004','application_status_changed','{}');
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.email_outbox WHERE recipient_profile_id = 'cbe5ad46-9d1c-4def-8e5c-000000000004')
    OR EXISTS (SELECT 1 FROM public.email_outbox WHERE recipient_profile_id = 'cbe5ad46-9d1c-4def-8e5c-000000000003'
      AND recipient_email <> 'auth-regression-applicant@example.invalid')
  THEN RAISE EXCEPTION 'Unverified or stale email was queued'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.email_outbox WHERE recipient_profile_id = 'cbe5ad46-9d1c-4def-8e5c-000000000002' AND event_type = 'application_received')
    OR NOT EXISTS (SELECT 1 FROM public.email_outbox WHERE recipient_profile_id = 'cbe5ad46-9d1c-4def-8e5c-000000000003' AND event_type = 'application_status_changed'
      AND payload->>'application_id' = 'cbe5ad46-9d1c-4def-8e5c-000000000006')
    OR NOT EXISTS (SELECT 1 FROM public.email_outbox WHERE recipient_profile_id = 'cbe5ad46-9d1c-4def-8e5c-000000000003' AND event_type = 'new_application_message')
    OR NOT EXISTS (SELECT 1 FROM public.email_outbox WHERE recipient_profile_id = 'cbe5ad46-9d1c-4def-8e5c-000000000003' AND event_type = 'attendance_recorded')
  THEN RAISE EXCEPTION 'Expected workflow email event missing'; END IF;
END
$$;

-- Dynamic catalog: public reads show only verified/public data, real capacity,
-- and aggregate attendance. Browser roles cannot modify the projection.
SET LOCAL ROLE anon;
DO $$
DECLARE c jsonb;
BEGIN
  SELECT to_jsonb(s) INTO c FROM public.site_catalog s;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(c->'opportunities') a
    WHERE a->>'id'='cbe5ad46-9d1c-4def-8e5c-000000000005' AND (a->>'spots_filled')::int=1)
    OR (c->'stats'->>'volunteer_hours')::numeric < 2
    OR (c->'stats'->>'completed_moments')::int < 1 THEN
    RAISE EXCEPTION 'Public catalog did not reflect approved application/attendance';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(c->'homes') h
    WHERE h ?| ARRAY['profile_id','contact_phone','address','verification_documents','verification_checks'])
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(c->'opportunities') a
    WHERE a ?| ARRAY['volunteer_id','profile_id','email','contact_phone']) THEN
    RAISE EXCEPTION 'Public catalog exposes private fields';
  END IF;
  BEGIN
    UPDATE public.site_catalog SET stats='{}';
    RAISE EXCEPTION 'Anonymous user changed public statistics';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- Only the actual volunteer may edit private contact details or submit feedback.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','cbe5ad46-9d1c-4def-8e5c-000000000003',true);
SELECT set_config('request.jwt.claims','{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000003","role":"authenticated"}',true);
INSERT INTO public.volunteer_private_details(profile_id,emergency_contact) VALUES(auth.uid(),'Synthetic private contact');
UPDATE public.volunteers SET bio='Synthetic bio' WHERE profile_id=auth.uid();
DO $$
BEGIN
  INSERT INTO public.feedback(activity_id,volunteer_id,home_id,rating,comment)
  SELECT a.id,sahaaya_private.get_user_volunteer_id(),a.home_id,5,'Synthetic feedback'
  FROM public.activities a WHERE a.id='cbe5ad46-9d1c-4def-8e5c-000000000005';
  IF NOT FOUND THEN RAISE EXCEPTION 'Attended volunteer could not submit feedback'; END IF;
  BEGIN
    INSERT INTO public.feedback(activity_id,volunteer_id,home_id,rating,comment)
    SELECT a.id,sahaaya_private.get_user_volunteer_id(),a.home_id,4,'Duplicate'
    FROM public.activities a WHERE a.id='cbe5ad46-9d1c-4def-8e5c-000000000005';
    RAISE EXCEPTION 'Duplicate feedback allowed';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','cbe5ad46-9d1c-4def-8e5c-000000000004',true);
SELECT set_config('request.jwt.claims','{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000004","role":"authenticated"}',true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.volunteer_private_details WHERE profile_id='cbe5ad46-9d1c-4def-8e5c-000000000003')
    OR EXISTS (SELECT 1 FROM public.feedback WHERE activity_id='cbe5ad46-9d1c-4def-8e5c-000000000005') THEN
    RAISE EXCEPTION 'Unrelated volunteer can read private details or feedback';
  END IF;
  BEGIN
    INSERT INTO public.feedback(activity_id,volunteer_id,home_id,rating,comment)
      SELECT a.id,sahaaya_private.get_user_volunteer_id(),a.home_id,5,'Unauthorized feedback'
      FROM public.activities a WHERE a.id='cbe5ad46-9d1c-4def-8e5c-000000000005';
    RAISE EXCEPTION 'Non-attending volunteer submitted feedback';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','cbe5ad46-9d1c-4def-8e5c-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000002","role":"authenticated"}',true);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.feedback WHERE activity_id='cbe5ad46-9d1c-4def-8e5c-000000000005') THEN
    RAISE EXCEPTION 'Host cannot see feedback';
  END IF;
  IF EXISTS (SELECT 1 FROM public.volunteer_private_details) THEN RAISE EXCEPTION 'Host can see private emergency contact'; END IF;
END $$;
RESET ROLE;
-- Verify authoritative duration/capacity. The host can update the real schedule,
-- but cannot cut capacity below already approved volunteers.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','cbe5ad46-9d1c-4def-8e5c-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000002","role":"authenticated"}',true);
UPDATE public.activities SET end_time='11:30',duration_hours=9 WHERE id='cbe5ad46-9d1c-4def-8e5c-000000000005';
DO $$ BEGIN
  IF (SELECT duration_hours FROM public.activities WHERE id='cbe5ad46-9d1c-4def-8e5c-000000000005') <> 1.5 THEN
    RAISE EXCEPTION 'Duration is not derived from actual times';
  END IF;
  BEGIN
    UPDATE public.activities SET end_time='09:00' WHERE id='cbe5ad46-9d1c-4def-8e5c-000000000005';
    RAISE EXCEPTION 'Invalid schedule accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE public.activities SET volunteers_required=1 WHERE id='cbe5ad46-9d1c-4def-8e5c-000000000005';
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','cbe5ad46-9d1c-4def-8e5c-000000000004',true);
SELECT set_config('request.jwt.claims','{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000004","role":"authenticated"}',true);
DO $$ BEGIN
  BEGIN
    INSERT INTO public.applications(activity_id,volunteer_id) VALUES
      ('cbe5ad46-9d1c-4def-8e5c-000000000005',sahaaya_private.get_user_volunteer_id());
    RAISE EXCEPTION 'Full activity allowed new application';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
RESET ROLE;
-- V2 atomic attendance: reject volunteer and future confirmations, then
-- credit the actual duration exactly once while preserving the application.
DO $$ BEGIN
  IF has_function_privilege('anon','public.sahaaya_record_attendance_v2(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous attendance RPC access';
  END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','cbe5ad46-9d1c-4def-8e5c-000000000003',true);
SELECT set_config('request.jwt.claims','{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000003","role":"authenticated"}',true);
DO $$ BEGIN
  BEGIN
    PERFORM public.sahaaya_record_attendance_v2('cbe5ad46-9d1c-4def-8e5c-000000000006');
    RAISE EXCEPTION 'Volunteer could confirm attendance';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
DELETE FROM public.attendance WHERE activity_id='cbe5ad46-9d1c-4def-8e5c-000000000005';
UPDATE public.applications SET status='approved' WHERE id='cbe5ad46-9d1c-4def-8e5c-000000000006';
UPDATE public.activities SET date=current_date+10 WHERE id='cbe5ad46-9d1c-4def-8e5c-000000000005';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','cbe5ad46-9d1c-4def-8e5c-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"cbe5ad46-9d1c-4def-8e5c-000000000002","role":"authenticated"}',true);
DO $$ BEGIN
  BEGIN
    PERFORM public.sahaaya_record_attendance_v2('cbe5ad46-9d1c-4def-8e5c-000000000006');
    RAISE EXCEPTION 'Future attendance accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF EXISTS(SELECT 1 FROM public.attendance WHERE activity_id='cbe5ad46-9d1c-4def-8e5c-000000000005') THEN
    RAISE EXCEPTION 'Failed call credited attendance';
  END IF;
  UPDATE public.activities SET date=current_date-1 WHERE id='cbe5ad46-9d1c-4def-8e5c-000000000005';
  IF (public.sahaaya_record_attendance_v2('cbe5ad46-9d1c-4def-8e5c-000000000006')->>'already_recorded')::boolean THEN
    RAISE EXCEPTION 'New attendance unexpectedly reported as duplicate';
  END IF;
  IF NOT (public.sahaaya_record_attendance_v2('cbe5ad46-9d1c-4def-8e5c-000000000006')->>'already_recorded')::boolean THEN
    RAISE EXCEPTION 'Repeated attendance was not idempotent';
  END IF;
  IF (SELECT count(*) FROM public.attendance WHERE activity_id='cbe5ad46-9d1c-4def-8e5c-000000000005')<>1
      OR (SELECT hours FROM public.attendance WHERE activity_id='cbe5ad46-9d1c-4def-8e5c-000000000005')<>1.5
      OR (SELECT status FROM public.applications WHERE id='cbe5ad46-9d1c-4def-8e5c-000000000006')<>'attended' THEN
    RAISE EXCEPTION 'Attendance was not credited atomically';
  END IF;
END $$;
RESET ROLE;
ROLLBACK;
