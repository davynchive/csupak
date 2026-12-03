BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.violations ADD COLUMN record_version uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid();
ALTER TABLE public.call_slips ADD COLUMN record_version uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid();

-- Legacy and privileged updates also advance the token during the coordinated cutover.
CREATE FUNCTION csupak_private.advance_record_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
BEGIN
    IF NEW IS DISTINCT FROM OLD THEN NEW.record_version := pg_catalog.gen_random_uuid(); END IF;
    RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION csupak_private.advance_record_version() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER violations_record_version BEFORE UPDATE ON public.violations
FOR EACH ROW EXECUTE FUNCTION csupak_private.advance_record_version();
CREATE TRIGGER call_slips_record_version BEFORE UPDATE ON public.call_slips
FOR EACH ROW EXECUTE FUNCTION csupak_private.advance_record_version();

-- Regular violation intake still uses INSERT. Report the real actor and initial state.
CREATE FUNCTION csupak_private.attribute_violation_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
BEGIN
    IF auth.uid() IS NOT NULL THEN
        NEW.recorded_by := auth.uid();
        NEW.status := 'Pending';
        NEW.record_version := pg_catalog.gen_random_uuid();
    END IF;
    RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION csupak_private.attribute_violation_insert() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER violations_session_attribution BEFORE INSERT ON public.violations
FOR EACH ROW EXECUTE FUNCTION csupak_private.attribute_violation_insert();

CREATE FUNCTION public.set_violation_status(p_id bigint, p_expected_version uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
DECLARE
    item public.violations%ROWTYPE;
    outcome text := 'updated';
BEGIN
    IF auth.uid() IS NULL OR COALESCE(public.get_my_role() IN ('oswe_admin','oswe_staff'), false) IS NOT TRUE THEN
        RAISE EXCEPTION 'OSWE access required' USING ERRCODE = '42501';
    END IF;
    IF p_id IS NULL OR p_expected_version IS NULL OR p_status IS NULL OR
       p_status NOT IN ('Pending','Blocked Clearance','Unblocked Clearance','Rendered Do-Day') THEN
        RAISE EXCEPTION 'Invalid violation update' USING ERRCODE = '22023';
    END IF;
    SELECT v.* INTO item FROM public.violations v WHERE v.id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Violation unavailable' USING ERRCODE = 'P0002'; END IF;
    IF COALESCE(public.get_my_role() IN ('oswe_admin','oswe_staff'), false) IS NOT TRUE THEN
        RAISE EXCEPTION 'OSWE access required' USING ERRCODE = '42501';
    END IF;
    IF item.record_version <> p_expected_version THEN
        outcome := 'conflict';
    ELSIF item.status = p_status THEN
        outcome := 'unchanged';
    ELSE
        UPDATE public.violations SET status = p_status WHERE id = p_id RETURNING * INTO item;
    END IF;
    RETURN pg_catalog.jsonb_build_object('outcome',outcome,'record',pg_catalog.jsonb_build_object(
        'id',item.id::text,'status',item.status,'record_version',item.record_version));
END;
$fn$;

CREATE FUNCTION public.create_call_slip_record(p_complaint_id bigint, p_call_number integer, p_date date,
    p_student_name text, p_course_year text, p_schedule_type text, p_scheduled_date date,
    p_scheduled_time time without time zone, p_remarks text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
DECLARE
    item public.call_slips%ROWTYPE;
    actor_name text;
BEGIN
    IF auth.uid() IS NULL OR COALESCE(public.get_my_role() IN ('oswe_admin','oswe_staff'), false) IS NOT TRUE THEN
        RAISE EXCEPTION 'OSWE access required' USING ERRCODE = '42501';
    END IF;
    IF p_complaint_id IS NULL OR p_call_number IS NULL OR p_call_number NOT BETWEEN 1 AND 3 OR p_date IS NULL
       OR NOT pg_catalog.isfinite(p_date) OR (p_scheduled_date IS NOT NULL AND NOT pg_catalog.isfinite(p_scheduled_date))
       OR (p_schedule_type IS NOT NULL AND p_schedule_type NOT IN ('At Once','After Class Period','During Vacant Time','Specific Date / Time'))
       OR (p_schedule_type = 'Specific Date / Time' AND (p_scheduled_date IS NULL OR p_scheduled_time IS NULL)) THEN
        RAISE EXCEPTION 'Invalid call slip' USING ERRCODE = '22023';
    END IF;
    SELECT p.full_name INTO STRICT actor_name FROM public.profiles p WHERE p.id = auth.uid();
    INSERT INTO public.call_slips(complaint_id, call_number, date, student_name, course_year, schedule_type, scheduled_date, scheduled_time, remarks, received_by)
    VALUES(p_complaint_id,p_call_number,p_date,p_student_name,p_course_year,p_schedule_type,p_scheduled_date,p_scheduled_time,p_remarks,actor_name)
    RETURNING * INTO item;
    RETURN pg_catalog.jsonb_build_object('id',item.id::text,'complaint_id',item.complaint_id::text,'call_number',item.call_number);
END;
$fn$;

CREATE FUNCTION public.update_call_slip_record(p_id bigint, p_expected_version uuid, p_action text,
    p_status text DEFAULT NULL, p_scheduled_date date DEFAULT NULL,
    p_scheduled_time time without time zone DEFAULT NULL, p_remarks text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
DECLARE
    item public.call_slips%ROWTYPE;
    outcome text := 'updated';
BEGIN
    IF auth.uid() IS NULL OR COALESCE(public.get_my_role() IN ('oswe_admin','oswe_staff'), false) IS NOT TRUE THEN
        RAISE EXCEPTION 'OSWE access required' USING ERRCODE = '42501';
    END IF;
    IF p_id IS NULL OR p_expected_version IS NULL OR p_action IS NULL OR p_action NOT IN ('status','reschedule')
       OR (p_action = 'status' AND ((p_status IS NOT NULL AND p_status NOT IN ('Show','No Show')) OR
           p_scheduled_date IS NOT NULL OR p_scheduled_time IS NOT NULL OR p_remarks IS NOT NULL))
       OR (p_action = 'reschedule' AND (p_status IS NOT NULL OR p_scheduled_date IS NULL OR
           NOT pg_catalog.isfinite(p_scheduled_date) OR p_scheduled_time IS NULL)) THEN
        RAISE EXCEPTION 'Invalid call slip update' USING ERRCODE = '22023';
    END IF;
    SELECT c.* INTO item FROM public.call_slips c WHERE c.id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Call slip unavailable' USING ERRCODE = 'P0002'; END IF;
    IF COALESCE(public.get_my_role() IN ('oswe_admin','oswe_staff'), false) IS NOT TRUE THEN
        RAISE EXCEPTION 'OSWE access required' USING ERRCODE = '42501';
    END IF;
    IF item.record_version <> p_expected_version THEN
        outcome := 'conflict';
    ELSIF p_action = 'status' THEN
        IF item.interview_status IS NOT DISTINCT FROM p_status THEN outcome := 'unchanged';
        ELSE UPDATE public.call_slips SET interview_status = p_status WHERE id = p_id RETURNING * INTO item;
        END IF;
    ELSIF (item.interview_status, item.scheduled_date, item.scheduled_time, item.remarks)
        IS NOT DISTINCT FROM ('Reschedule'::text,p_scheduled_date,p_scheduled_time,p_remarks) THEN
        outcome := 'unchanged';
    ELSE
        UPDATE public.call_slips SET interview_status = 'Reschedule', scheduled_date = p_scheduled_date,
            scheduled_time = p_scheduled_time, remarks = p_remarks WHERE id = p_id RETURNING * INTO item;
    END IF;
    RETURN pg_catalog.jsonb_build_object('outcome',outcome,'record',pg_catalog.jsonb_build_object(
        'id',item.id::text,'interview_status',item.interview_status,'schedule_type',item.schedule_type,
        'scheduled_date',item.scheduled_date,'scheduled_time',item.scheduled_time,'remarks',item.remarks,
        'record_version',item.record_version));
END;
$fn$;

REVOKE ALL ON FUNCTION public.set_violation_status(bigint,uuid,text),
    public.create_call_slip_record(bigint,integer,date,text,text,text,date,time,text),
    public.update_call_slip_record(bigint,uuid,text,text,date,time,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_violation_status(bigint,uuid,text),
    public.create_call_slip_record(bigint,integer,date,text,text,text,date,time,text),
    public.update_call_slip_record(bigint,uuid,text,text,date,time,text) TO authenticated;

COMMIT;
