-- Derived public data only. Never expose home evidence, contact details, user IDs,
-- private feedback, or applications in the public catalog.
BEGIN;

CREATE TABLE public.site_catalog (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  homes jsonb NOT NULL DEFAULT '[]',
  opportunities jsonb NOT NULL DEFAULT '[]',
  stats jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.site_catalog ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_catalog FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.site_catalog TO anon, authenticated;
CREATE POLICY "Read public catalog" ON public.site_catalog FOR SELECT TO anon, authenticated USING (true);
INSERT INTO public.site_catalog (id) VALUES (true);

-- Trigger-only, private and not callable by client roles. Serialize refreshes on
-- the singleton row so concurrent publications and approvals remain consistent.
CREATE FUNCTION sahaaya_private.refresh_site_catalog()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM id FROM public.site_catalog WHERE id = true FOR UPDATE;
  UPDATE public.site_catalog SET
    homes = COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'area', h.city,
        'resident_count', h.resident_capacity) ORDER BY h.name, h.id)
      FROM public.old_age_homes h WHERE h.verification_status = 'verified'
    ), '[]'::jsonb),
    opportunities = COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', a.id, 'home_id', a.home_id,
        'home_name', h.name, 'area', h.city, 'title', a.title,
        'description', a.description, 'category', a.activity_type,
        'date', a.date, 'time_start', a.start_time, 'time_end', a.end_time,
        'duration_hours', a.duration_hours, 'spots_needed', a.volunteers_required,
        'spots_filled', (SELECT count(*) FROM public.applications ap
          WHERE ap.activity_id = a.id AND ap.status IN ('approved','attended')))
        ORDER BY a.date, a.start_time, a.id)
      FROM public.activities a JOIN public.old_age_homes h ON h.id = a.home_id
      WHERE a.status = 'open' AND h.verification_status = 'verified'
    ), '[]'::jsonb),
    stats = jsonb_build_object(
      'verified_homes', (SELECT count(*) FROM public.old_age_homes WHERE verification_status = 'verified'),
      'volunteer_hours', (SELECT COALESCE(sum(hours), 0) FROM public.attendance WHERE status = 'present'),
      'completed_moments', (SELECT count(DISTINCT activity_id) FROM public.attendance WHERE status = 'present')
    ),
    updated_at = now()
  WHERE id = true;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION sahaaya_private.refresh_site_catalog() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER refresh_catalog_homes AFTER INSERT OR UPDATE OR DELETE ON public.old_age_homes
FOR EACH STATEMENT EXECUTE FUNCTION sahaaya_private.refresh_site_catalog();
CREATE TRIGGER refresh_catalog_activities AFTER INSERT OR UPDATE OR DELETE ON public.activities
FOR EACH STATEMENT EXECUTE FUNCTION sahaaya_private.refresh_site_catalog();
CREATE TRIGGER refresh_catalog_applications AFTER INSERT OR UPDATE OR DELETE ON public.applications
FOR EACH STATEMENT EXECUTE FUNCTION sahaaya_private.refresh_site_catalog();
CREATE TRIGGER refresh_catalog_attendance AFTER INSERT OR UPDATE OR DELETE ON public.attendance
FOR EACH STATEMENT EXECUTE FUNCTION sahaaya_private.refresh_site_catalog();
-- Invoke the trigger without mutating existing records.
UPDATE public.old_age_homes SET verification_status = verification_status WHERE false;

-- Profile form fields previously displayed but never persisted.
ALTER TABLE public.volunteers ADD COLUMN IF NOT EXISTS bio text NOT NULL DEFAULT '';
CREATE TABLE public.volunteer_private_details (
  profile_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  emergency_contact text NOT NULL DEFAULT ''
);
ALTER TABLE public.volunteer_private_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.volunteer_private_details FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.volunteer_private_details TO authenticated;
CREATE POLICY "Read own private details" ON public.volunteer_private_details FOR SELECT TO authenticated
USING (profile_id = (SELECT auth.uid()));
CREATE POLICY "Insert own private details" ON public.volunteer_private_details FOR INSERT TO authenticated
WITH CHECK (profile_id = (SELECT auth.uid()) AND EXISTS
  (SELECT 1 FROM public.profiles p WHERE p.id=profile_id AND p.role='volunteer'));
CREATE POLICY "Update own private details" ON public.volunteer_private_details FOR UPDATE TO authenticated
USING (profile_id = (SELECT auth.uid()))
WITH CHECK (profile_id = (SELECT auth.uid()) AND EXISTS
  (SELECT 1 FROM public.profiles p WHERE p.id=profile_id AND p.role='volunteer'));

-- Feedback belongs to the volunteer and host who participated, not every
-- authenticated user. Require a credited activity and matching host.
DROP POLICY IF EXISTS "Feedback viewable by all authenticated users" ON public.feedback;
DROP POLICY IF EXISTS "Participants can submit feedback" ON public.feedback;
CREATE POLICY "Participants can read feedback" ON public.feedback FOR SELECT TO authenticated
USING (volunteer_id = sahaaya_private.get_user_volunteer_id()
  OR home_id = sahaaya_private.get_user_home_id() OR sahaaya_private.is_admin());
CREATE POLICY "Attended volunteers may submit feedback" ON public.feedback FOR INSERT TO authenticated
WITH CHECK (
  volunteer_id = sahaaya_private.get_user_volunteer_id()
  AND EXISTS (
    SELECT 1 FROM public.activities a JOIN public.attendance att ON att.activity_id = a.id
    WHERE a.id = feedback.activity_id AND a.home_id = feedback.home_id
      AND att.volunteer_id = feedback.volunteer_id AND att.status = 'present'
  )
);
CREATE UNIQUE INDEX feedback_one_per_volunteer_activity ON public.feedback(activity_id, volunteer_id);
REVOKE UPDATE, DELETE ON public.feedback FROM PUBLIC, anon, authenticated;
COMMIT;
