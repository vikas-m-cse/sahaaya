-- One transactional operation for a host to confirm attendance. The caller's
-- existing application/attendance RLS rules still apply (SECURITY INVOKER).
BEGIN;
CREATE FUNCTION public.sahaaya_record_attendance_v2(application_uuid uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE rec record;
BEGIN
  SELECT a.id,a.activity_id,a.volunteer_id,a.status,act.duration_hours,
         act.date,act.start_time,act.status AS activity_status
    INTO rec
  FROM public.applications a JOIN public.activities act ON act.id=a.activity_id
  WHERE a.id=application_uuid AND act.home_id=sahaaya_private.get_user_home_id()
    AND auth.uid() IS NOT NULL
  FOR UPDATE OF a;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the hosting care home may confirm attendance' USING ERRCODE='42501';
  END IF;
  IF rec.status NOT IN ('approved','attended') OR rec.activity_status='cancelled' THEN
    RAISE EXCEPTION 'Attendance requires an approved, non-cancelled activity' USING ERRCODE='23514';
  END IF;
  IF rec.date+rec.start_time > (now() AT TIME ZONE 'Asia/Kolkata') THEN
    RAISE EXCEPTION 'Attendance cannot be confirmed before the activity starts' USING ERRCODE='23514';
  END IF;
  -- Preserve the original credit on retries; do not send a second notification.
  IF rec.status='attended' AND EXISTS (SELECT 1 FROM public.attendance
      WHERE activity_id=rec.activity_id AND volunteer_id=rec.volunteer_id AND status='present') THEN
    RETURN jsonb_build_object('status','attended','already_recorded',true);
  END IF;
  INSERT INTO public.attendance(activity_id,volunteer_id,status,hours)
    VALUES(rec.activity_id,rec.volunteer_id,'present',rec.duration_hours)
    ON CONFLICT(activity_id,volunteer_id) DO UPDATE
      SET status='present',hours=excluded.hours,marked_at=now();
  UPDATE public.applications SET status='attended',reviewed_at=now() WHERE id=rec.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unable to confirm application attendance' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('status','attended','already_recorded',false);
END;
$$;
REVOKE ALL ON FUNCTION public.sahaaya_record_attendance_v2(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sahaaya_record_attendance_v2(uuid) TO authenticated;
COMMIT;
