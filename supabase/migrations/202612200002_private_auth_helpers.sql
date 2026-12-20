-- Keep RLS identity helpers out of the exposed Data API schema.
-- Existing policies reference function OIDs and retain their dependencies.
BEGIN;

CREATE SCHEMA IF NOT EXISTS sahaaya_private;
REVOKE ALL ON SCHEMA sahaaya_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA sahaaya_private TO authenticated, service_role;

ALTER FUNCTION public.is_admin() SET SCHEMA sahaaya_private;
ALTER FUNCTION public.get_user_home_id() SET SCHEMA sahaaya_private;
ALTER FUNCTION public.get_user_volunteer_id() SET SCHEMA sahaaya_private;

ALTER FUNCTION sahaaya_private.is_admin() SET search_path = '';
ALTER FUNCTION sahaaya_private.get_user_home_id() SET search_path = '';
ALTER FUNCTION sahaaya_private.get_user_volunteer_id() SET search_path = '';

REVOKE ALL ON FUNCTION sahaaya_private.is_admin(),
  sahaaya_private.get_user_home_id(), sahaaya_private.get_user_volunteer_id()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION sahaaya_private.is_admin(),
  sahaaya_private.get_user_home_id(), sahaaya_private.get_user_volunteer_id()
  TO authenticated, service_role;

-- PL/pgSQL bodies contain textual references, so update them explicitly.
CREATE OR REPLACE FUNCTION public.sahaaya_guard_home_review()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND NOT sahaaya_private.is_admin() THEN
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

CREATE OR REPLACE FUNCTION public.sahaaya_guard_application_update()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF NEW.id IS DISTINCT FROM OLD.id
      OR NEW.activity_id IS DISTINCT FROM OLD.activity_id
      OR NEW.volunteer_id IS DISTINCT FROM OLD.volunteer_id
      OR NEW.applied_at IS DISTINCT FROM OLD.applied_at THEN
      RAISE EXCEPTION 'Application ownership cannot be changed' USING ERRCODE = '42501';
    END IF;
    IF NOT sahaaya_private.is_admin() AND OLD.volunteer_id = sahaaya_private.get_user_volunteer_id() THEN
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

-- Trigger-only functions must not be callable through the REST API.
ALTER FUNCTION public.handle_new_user() SET search_path = '';
ALTER FUNCTION public.enforce_home_verification_gate() SET search_path = '';
REVOKE ALL ON FUNCTION public.handle_new_user(), public.enforce_home_verification_gate(),
  public.sahaaya_guard_home_review(), public.sahaaya_guard_application_update(),
  public.sahaaya_guard_profile_identity(), public.sahaaya_guard_role_record_owner()
  FROM PUBLIC, anon, authenticated;

-- Older manually configured installations may have this additional role
-- change trigger. Preserve its behavior and update its helper reference.
DO $migration$
BEGIN
  IF to_regprocedure('public.prevent_unauthorized_profile_role_change()') IS NOT NULL THEN
    EXECUTE $definition$
      CREATE OR REPLACE FUNCTION public.prevent_unauthorized_profile_role_change()
      RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $body$
      BEGIN
        IF NEW.role IS DISTINCT FROM OLD.role
          AND auth.uid() IS NOT NULL
          AND NOT sahaaya_private.is_admin() THEN
          RAISE EXCEPTION 'Only a platform administrator can change account roles.';
        END IF;
        RETURN NEW;
      END;
      $body$
    $definition$;
    EXECUTE 'REVOKE ALL ON FUNCTION public.prevent_unauthorized_profile_role_change() FROM PUBLIC, anon, authenticated';
  END IF;
END;
$migration$;

COMMIT;
