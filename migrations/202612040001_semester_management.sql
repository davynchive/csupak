BEGIN;
SET LOCAL lock_timeout = '5s';

SELECT pg_advisory_xact_lock(71204, 1);
LOCK TABLE csupak_private.record_submissions IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.semesters IN ACCESS EXCLUSIVE MODE;
DO $preflight$
BEGIN
    IF EXISTS (SELECT FROM csupak_private.record_submissions WHERE state = 'awaiting_photo') THEN
        RAISE EXCEPTION 'Resolve pending violation photo drafts before semester cutover';
    END IF;
    IF EXISTS (SELECT FROM public.semesters s WHERE NOT s.is_active AND
        (s.end_date < (statement_timestamp() AT TIME ZONE 'Asia/Manila')::date OR
         EXISTS (SELECT FROM public.violations v WHERE v.semester_id = s.id))) THEN
        RAISE EXCEPTION 'Review inactive legacy semesters before assigning lifecycle status';
    END IF;
END;
$preflight$;

ALTER TABLE public.semesters
    ALTER COLUMN is_active SET NOT NULL,
    ADD COLUMN academic_year text,
    ADD COLUMN closed_at timestamptz,
    ADD COLUMN revision uuid NOT NULL DEFAULT gen_random_uuid(),
    ADD CONSTRAINT semesters_valid_dates CHECK (isfinite(start_date) AND isfinite(end_date) AND start_date <= end_date),
    ADD CONSTRAINT semesters_closed_not_active CHECK (closed_at IS NULL OR NOT is_active),
    ADD CONSTRAINT semesters_disjoint_dates EXCLUDE USING gist (daterange(start_date, end_date, '[]') WITH &&);
UPDATE public.semesters SET academic_year = replace(
    substring(name FROM '[0-9]{4}[-–—][0-9]{4}'), '–', '-');
UPDATE public.semesters SET academic_year = replace(academic_year, '—', '-');
ALTER TABLE public.semesters ADD CONSTRAINT semesters_academic_year_format
    CHECK (academic_year IS NULL OR academic_year ~ '^[0-9]{4}-[0-9]{4}$');
CREATE UNIQUE INDEX semesters_one_active ON public.semesters (is_active) WHERE is_active;

CREATE TABLE csupak_private.semester_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    semester_id bigint NOT NULL REFERENCES public.semesters(id),
    actor_id uuid NOT NULL,
    happened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    event text NOT NULL CHECK (event IN ('create', 'edit', 'activate', 'close', 'late_violation')),
    previous_state jsonb,
    new_state jsonb,
    operation_id uuid UNIQUE,
    violation_id bigint,
    reason text,
    CHECK ((event = 'late_violation') = (operation_id IS NOT NULL AND violation_id IS NOT NULL AND reason IS NOT NULL))
);
ALTER TABLE csupak_private.semester_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE csupak_private.semester_events FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION csupak_private.prevent_semester_event_changes() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
BEGIN
    RAISE EXCEPTION 'Semester history is append-only' USING ERRCODE = '42501';
END;
$fn$;
REVOKE ALL ON FUNCTION csupak_private.prevent_semester_event_changes() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER semester_event_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON csupak_private.semester_events
FOR EACH STATEMENT EXECUTE FUNCTION csupak_private.prevent_semester_event_changes();

CREATE FUNCTION csupak_private.protect_semester_records() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF (NEW.start_date, NEW.end_date) IS NOT DISTINCT FROM (OLD.start_date, OLD.end_date) THEN RETURN NEW; END IF;
    END IF;
    IF EXISTS (SELECT FROM public.violations WHERE semester_id = OLD.id) OR
       EXISTS (SELECT FROM csupak_private.record_submissions WHERE state = 'awaiting_photo' AND draft->>'semester_id' = OLD.id::text) THEN
        RAISE EXCEPTION 'Semester dates are in use' USING ERRCODE = '55000';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION csupak_private.protect_semester_records() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER semester_dates_in_use BEFORE UPDATE OF start_date, end_date OR DELETE ON public.semesters
FOR EACH ROW EXECUTE FUNCTION csupak_private.protect_semester_records();

CREATE FUNCTION public.admin_list_semesters() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
BEGIN
    IF public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
    END IF;
    RETURN (SELECT coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object(
        'violation_count', (SELECT count(*) FROM public.violations v WHERE v.semester_id = s.id))
        ORDER BY s.start_date DESC, s.id DESC), '[]'::jsonb) FROM public.semesters s);
END;
$fn$;

CREATE FUNCTION public.admin_manage_semester(
    p_action text, p_id bigint DEFAULT NULL, p_revision uuid DEFAULT NULL, p_academic_year text DEFAULT NULL,
    p_name text DEFAULT NULL, p_start date DEFAULT NULL, p_end date DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
DECLARE
    actor uuid := auth.uid();
    prior public.semesters;
    updated public.semesters;
    normalized_name text := btrim(p_name);
BEGIN
    IF actor IS NULL OR public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
    END IF;
    PERFORM pg_advisory_xact_lock(71204, 1);
    IF public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
    END IF;
    IF p_action IS NULL OR p_action NOT IN ('create','edit','activate','close') THEN
        RAISE EXCEPTION 'Invalid semester action' USING ERRCODE = '22023';
    END IF;
    IF p_action <> 'create' THEN
        SELECT * INTO prior FROM public.semesters s WHERE s.id = p_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Semester unavailable' USING ERRCODE = 'P0002'; END IF;
        IF prior.revision IS DISTINCT FROM p_revision THEN
            RAISE EXCEPTION 'Semester changed; review current details' USING ERRCODE = '40001';
        END IF;
    END IF;
    IF p_action IN ('create','edit') THEN
        IF coalesce(p_academic_year, '') !~ '^[0-9]{4}-[0-9]{4}$' OR
           coalesce(length(normalized_name), 0) NOT BETWEEN 2 AND 100 OR
           p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end) OR
           p_start > p_end OR p_end < (statement_timestamp() AT TIME ZONE 'Asia/Manila')::date THEN
            RAISE EXCEPTION 'Invalid upcoming semester details' USING ERRCODE = '22023';
        END IF;
        IF right(p_academic_year, 4)::int <> left(p_academic_year, 4)::int + 1 THEN
            RAISE EXCEPTION 'Academic year must contain consecutive years' USING ERRCODE = '22023';
        END IF;
    END IF;
    CASE p_action
        WHEN 'create' THEN
            INSERT INTO public.semesters(name, academic_year, start_date, end_date, is_active)
            VALUES(normalized_name, p_academic_year, p_start, p_end, false) RETURNING * INTO updated;
        WHEN 'edit' THEN
            IF prior.is_active OR prior.closed_at IS NOT NULL THEN
                RAISE EXCEPTION 'Only upcoming semesters can be edited' USING ERRCODE = '55000';
            END IF;
            UPDATE public.semesters SET name = normalized_name, academic_year = p_academic_year,
                start_date = p_start, end_date = p_end, revision = gen_random_uuid()
            WHERE id = prior.id RETURNING * INTO updated;
        WHEN 'activate' THEN
            IF prior.is_active OR prior.closed_at IS NOT NULL OR
                EXISTS (SELECT FROM public.semesters WHERE is_active) THEN
                RAISE EXCEPTION 'Close the active semester before activating another upcoming semester' USING ERRCODE = '55000';
            END IF;
            UPDATE public.semesters SET is_active = true, revision = gen_random_uuid()
            WHERE id = prior.id RETURNING * INTO updated;
        WHEN 'close' THEN
            IF NOT prior.is_active THEN RAISE EXCEPTION 'Only the active semester can be closed' USING ERRCODE = '55000'; END IF;
            UPDATE public.semesters SET is_active = false, closed_at = clock_timestamp(), revision = gen_random_uuid()
            WHERE id = prior.id RETURNING * INTO updated;
    END CASE;
    INSERT INTO csupak_private.semester_events (semester_id, actor_id, event, previous_state, new_state)
    VALUES(updated.id, actor, p_action, CASE WHEN prior.id IS NOT NULL THEN to_jsonb(prior) END, to_jsonb(updated));
    RETURN to_jsonb(updated);
END;
$fn$;

DO $semester_grants$
DECLARE columns text;
BEGIN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.semesters FROM PUBLIC, anon, authenticated;
    SELECT string_agg(quote_ident(attname), ', ') INTO columns
    FROM pg_attribute WHERE attrelid = 'public.semesters'::regclass AND attnum > 0 AND NOT attisdropped;
    EXECUTE format('REVOKE INSERT (%s), UPDATE (%s) ON public.semesters FROM PUBLIC, anon, authenticated', columns, columns);
    IF has_any_column_privilege('authenticated', 'public.semesters', 'INSERT, UPDATE') OR
       has_any_column_privilege('anon', 'public.semesters', 'INSERT, UPDATE') OR
       has_table_privilege('authenticated', 'public.semesters', 'DELETE, TRUNCATE') OR
       has_table_privilege('anon', 'public.semesters', 'DELETE, TRUNCATE') THEN
        RAISE EXCEPTION 'Unexpected inherited semester write grant';
    END IF;
END;
$semester_grants$;
REVOKE ALL ON FUNCTION public.admin_list_semesters(),
    public.admin_manage_semester(text,bigint,uuid,text,text,date,date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_semesters(),
    public.admin_manage_semester(text,bigint,uuid,text,text,date,date) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_violation_record(p_operation_id uuid, p_record jsonb DEFAULT NULL, p_photo jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
DECLARE
    actor uuid := csupak_private.require_submission_role('violation');
    item csupak_private.record_submissions;
    fingerprint bytea;
    legacy_fingerprint bytea;
    term public.semesters;
    incident_day date;
    late_reason text;
    payload jsonb;
    evidence jsonb;
    student_key text;
    canonical_student_id bigint;
    violation_id bigint;
    target_path text := 'submissions/' || p_operation_id;
BEGIN
    IF p_operation_id IS NULL THEN RAISE EXCEPTION 'Submission ID required' USING ERRCODE = '22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_operation_id::text, 612030001));
    PERFORM pg_advisory_xact_lock_shared(71204, 1);
    PERFORM csupak_private.require_submission_role('violation');
    SELECT * INTO item FROM csupak_private.record_submissions WHERE operation_id = p_operation_id FOR UPDATE;
    IF p_record IS NOT NULL THEN
        fingerprint := sha256(convert_to(jsonb_build_array(p_record - 'semester_id',p_photo)::text,'UTF8'));
        legacy_fingerprint := sha256(convert_to(jsonb_build_array(p_record,p_photo)::text,'UTF8'));
    END IF;
    IF item.operation_id IS NOT NULL THEN
        IF item.actor_id <> actor OR item.kind <> 'violation' OR (fingerprint IS NOT NULL AND item.request_hash <> fingerprint AND item.request_hash <> legacy_fingerprint) THEN
            RAISE EXCEPTION 'Submission ID unavailable for this request' USING ERRCODE = '23505';
        END IF;
        IF item.state <> 'awaiting_photo' THEN RETURN csupak_private.submission_receipt(item); END IF;
        payload := item.draft;
        evidence := item.photo;
    ELSE
        IF p_record IS NULL THEN RETURN NULL; END IF;
        IF jsonb_typeof(p_record) <> 'object' OR length(p_record::text) > 16384
           OR coalesce(btrim(p_record->>'student_id'), '') = '' OR coalesce(btrim(p_record->>'student_name'), '') = ''
           OR coalesce(btrim(p_record->>'violation_type'), '') = '' OR coalesce(p_record->>'date_time','') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$'
           OR (p_record->>'date_time')::timestamptz IS NULL OR NOT isfinite((p_record->>'date_time')::timestamptz)
           OR (p_record->>'violation_type' = 'Illegal Parking' AND p_photo IS NULL) THEN
            RAISE EXCEPTION 'Invalid violation submission' USING ERRCODE = '22023';
        END IF;
        payload := p_record;
        evidence := p_photo;
        incident_day := ((p_record->>'date_time')::timestamptz AT TIME ZONE 'Asia/Manila')::date;
        SELECT * INTO term FROM public.semesters s WHERE incident_day BETWEEN s.start_date AND s.end_date;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Incident is outside configured semester dates' USING ERRCODE = 'P7301';
        END IF;
        late_reason := nullif(btrim(p_record->>'late_reason'), '');
        IF term.closed_at IS NOT NULL THEN
            IF public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
                RAISE EXCEPTION 'Only administrators can record late incidents' USING ERRCODE = 'P7302';
            END IF;
            IF coalesce(length(late_reason), 0) NOT BETWEEN 1 AND 500 THEN
                RAISE EXCEPTION 'A late intake reason of 1 to 500 characters is required' USING ERRCODE = 'P7303';
            END IF;
            payload := jsonb_set(payload, '{late_reason}', to_jsonb(late_reason));
        ELSIF NOT term.is_active THEN
            RAISE EXCEPTION 'The incident semester is not active' USING ERRCODE = 'P7304';
        ELSE
            payload := payload - 'late_reason';
        END IF;
        payload := jsonb_set(payload, '{semester_id}', to_jsonb(term.id));
        IF NOT EXISTS (SELECT FROM public.students s WHERE s.student_id=btrim(payload->>'student_id'))
           AND (coalesce((payload->>'year_level')::integer,0) NOT BETWEEN 1 AND 6 OR
                NOT EXISTS (SELECT FROM public.courses WHERE id=(payload->>'course_id')::bigint)) THEN
            RAISE EXCEPTION 'New students require an available course and valid year level' USING ERRCODE='22023';
        END IF;
        IF evidence IS NOT NULL THEN
            IF jsonb_typeof(evidence) <> 'object' OR length(evidence::text) > 2048
               OR coalesce(length(btrim(evidence->>'name')),0) NOT BETWEEN 1 AND 255
               OR coalesce((evidence->>'size')::integer,0) NOT BETWEEN 1 AND 2097152
               OR coalesce(evidence->>'type','') NOT IN ('image/jpeg','image/png','image/webp')
               OR coalesce(evidence->>'digest','') !~ '^[a-f0-9]{64}$' THEN
                RAISE EXCEPTION 'Invalid evidence declaration' USING ERRCODE = '22023';
            END IF;
            INSERT INTO csupak_private.record_submissions(operation_id,actor_id,kind,request_hash,state,photo,draft)
            VALUES(p_operation_id,actor,'violation',fingerprint,'awaiting_photo',evidence,payload) RETURNING * INTO item;
            RETURN csupak_private.submission_receipt(item);
        END IF;
    END IF;

    IF evidence IS NOT NULL THEN
        IF NOT EXISTS (SELECT FROM storage.objects o WHERE o.bucket_id = 'violation-photos' AND o.name = target_path) THEN
            RETURN csupak_private.submission_receipt(item);
        END IF;
        IF NOT EXISTS (SELECT FROM storage.objects o WHERE o.bucket_id = 'violation-photos' AND o.name = target_path
            AND o.owner_id = actor::text AND o.metadata->>'size' = evidence->>'size' AND o.metadata->>'mimetype' = evidence->>'type') THEN
            RAISE EXCEPTION 'Stored evidence does not match this submission' USING ERRCODE = '22023';
        END IF;
    END IF;
    late_reason := payload->>'late_reason';
    IF late_reason IS NOT NULL AND public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Only administrators can finalize late incidents' USING ERRCODE = 'P7302';
    END IF;
    student_key := btrim(payload->>'student_id');
    INSERT INTO public.students(student_id,student_name,course_id,year_level)
    VALUES(student_key,btrim(payload->>'student_name'),(payload->>'course_id')::bigint,(payload->>'year_level')::integer)
    ON CONFLICT (student_id) DO NOTHING;
    SELECT s.id INTO STRICT canonical_student_id FROM public.students s WHERE s.student_id = student_key;
    INSERT INTO public.violations(student_id,semester_id,violation_type,location,caught_apprehended_by,date_time,remarks)
    VALUES(canonical_student_id,(payload->>'semester_id')::bigint,btrim(payload->>'violation_type'),payload->>'location',
        payload->>'caught_apprehended_by',(payload->>'date_time')::timestamptz,payload->>'remarks') RETURNING id INTO violation_id;
    IF evidence IS NOT NULL THEN
        INSERT INTO public.violation_photos(violation_id,file_path,file_name,file_size,uploaded_by)
        VALUES(violation_id,target_path,evidence->>'name',(evidence->>'size')::integer,actor);
        UPDATE csupak_private.record_submissions SET state='completed', record_id=violation_id, draft=NULL, photo=NULL
        WHERE operation_id=p_operation_id RETURNING * INTO item;
    ELSE
        INSERT INTO csupak_private.record_submissions(operation_id,actor_id,kind,request_hash,state,record_id)
        VALUES(p_operation_id,actor,'violation',fingerprint,'completed',violation_id) RETURNING * INTO item;
    END IF;
    IF late_reason IS NOT NULL THEN
        INSERT INTO csupak_private.semester_events(semester_id, actor_id, event, operation_id, violation_id, reason)
        VALUES((payload->>'semester_id')::bigint, actor, 'late_violation', p_operation_id, violation_id, late_reason);
    END IF;
    RETURN csupak_private.submission_receipt(item);
END;
$fn$;

COMMIT;
