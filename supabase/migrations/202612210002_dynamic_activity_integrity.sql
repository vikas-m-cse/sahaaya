-- Make the displayed capacity and duration authoritative even when several
-- coordinators act at once or a client submits a stale form.
BEGIN;
CREATE FUNCTION sahaaya_private.enforce_activity_capacity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE capacity integer;
DECLARE taken integer;
DECLARE state text;
DECLARE starts timestamp;
BEGIN
  IF TG_OP='UPDATE' AND NOT (NEW.status IN ('approved','attended')
       AND OLD.status NOT IN ('approved','attended')) THEN
    RETURN NEW;
  END IF;
  SELECT a.volunteers_required,a.status,a.date+a.start_time INTO capacity,state,starts
    FROM public.activities a WHERE a.id=NEW.activity_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Activity not found' USING ERRCODE='23503'; END IF;
  SELECT count(*) INTO taken FROM public.applications a
    WHERE a.activity_id=NEW.activity_id AND a.status IN ('approved','attended');
  IF TG_OP='INSERT' AND NEW.status='applied' THEN
    IF state<>'open' OR starts <= (now() AT TIME ZONE 'Asia/Kolkata') OR taken>=capacity THEN
      RAISE EXCEPTION 'This activity is no longer accepting applications' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.status IN ('approved','attended') AND taken>=capacity THEN
    RAISE EXCEPTION 'All available volunteer spots have been filled' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION sahaaya_private.enforce_activity_capacity() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER enforce_activity_capacity BEFORE INSERT OR UPDATE OF status ON public.applications
FOR EACH ROW EXECUTE FUNCTION sahaaya_private.enforce_activity_capacity();

CREATE FUNCTION sahaaya_private.enforce_activity_schedule()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='INSERT' OR NEW.start_time IS DISTINCT FROM OLD.start_time
      OR NEW.end_time IS DISTINCT FROM OLD.end_time OR NEW.duration_hours IS DISTINCT FROM OLD.duration_hours THEN
    IF NEW.end_time <= NEW.start_time THEN
      RAISE EXCEPTION 'End time must be after start time' USING ERRCODE='23514';
    END IF;
    NEW.duration_hours = round(extract(epoch FROM (NEW.end_time-NEW.start_time))/3600,2);
  END IF;
  IF TG_OP='UPDATE' AND NEW.volunteers_required IS DISTINCT FROM OLD.volunteers_required
      AND NEW.volunteers_required < (SELECT count(*) FROM public.applications a
        WHERE a.activity_id=NEW.id AND a.status IN ('approved','attended')) THEN
    RAISE EXCEPTION 'Capacity cannot be lower than approved volunteers' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION sahaaya_private.enforce_activity_schedule() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER enforce_activity_schedule BEFORE INSERT OR UPDATE OF start_time,end_time,duration_hours,volunteers_required
ON public.activities FOR EACH ROW EXECUTE FUNCTION sahaaya_private.enforce_activity_schedule();
COMMIT;
