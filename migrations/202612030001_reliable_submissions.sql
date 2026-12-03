BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE csupak_private.record_submissions (
    operation_id uuid PRIMARY KEY,
    actor_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('violation', 'complaint')),
    request_hash bytea NOT NULL,
    submitted_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
    state text NOT NULL CHECK (state IN ('awaiting_photo', 'completed', 'cancelled')),
    record_id bigint,
    call_slip_id bigint,
    photo jsonb,
    draft jsonb,
    CHECK ((state = 'completed') = (record_id IS NOT NULL)),
    CHECK ((state = 'awaiting_photo') = (draft IS NOT NULL)),
    CHECK (state <> 'awaiting_photo' OR (kind = 'violation' AND photo IS NOT NULL))
);
CREATE INDEX record_submissions_actor_recent ON csupak_private.record_submissions (actor_id, kind, submitted_at DESC, operation_id);
ALTER TABLE csupak_private.record_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON csupak_private.record_submissions FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION csupak_private.submission_receipt(s csupak_private.record_submissions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $fn$
    SELECT jsonb_build_object('operation_id',s.operation_id,'record_id',s.record_id::text,'state',s.state,
        'submitted_at',s.submitted_at,'call_slip_id',s.call_slip_id::text,
        'photo',CASE WHEN s.state = 'awaiting_photo' THEN s.photo END,
        'path',CASE WHEN s.state = 'awaiting_photo' THEN 'submissions/' || s.operation_id END);
$fn$;
REVOKE ALL ON FUNCTION csupak_private.submission_receipt(csupak_private.record_submissions) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION csupak_private.require_submission_role(p_kind text) RETURNS uuid
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE actor uuid := auth.uid(); role text := public.get_my_role();
BEGIN
    IF actor IS NULL OR role IS NULL OR p_kind IS NULL OR p_kind NOT IN ('complaint','violation')
       OR (role NOT IN ('oswe_admin','oswe_staff') AND NOT (p_kind = 'violation' AND role = 'security_office')) THEN
        RAISE EXCEPTION 'Submission access denied' USING ERRCODE = '42501';
    END IF;
    RETURN actor;
END;
$fn$;
REVOKE ALL ON FUNCTION csupak_private.require_submission_role(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.submit_violation_record(p_operation_id uuid, p_record jsonb DEFAULT NULL, p_photo jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
DECLARE
    actor uuid := csupak_private.require_submission_role('violation');
    item csupak_private.record_submissions;
    fingerprint bytea;
    payload jsonb;
    evidence jsonb;
    student_key text;
    canonical_student_id bigint;
    violation_id bigint;
    target_path text := 'submissions/' || p_operation_id;
BEGIN
    IF p_operation_id IS NULL THEN RAISE EXCEPTION 'Submission ID required' USING ERRCODE = '22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_operation_id::text, 612030001));
    PERFORM csupak_private.require_submission_role('violation');
    SELECT * INTO item FROM csupak_private.record_submissions WHERE operation_id = p_operation_id FOR UPDATE;
    IF p_record IS NOT NULL THEN fingerprint := sha256(convert_to(jsonb_build_array(p_record,p_photo)::text,'UTF8')); END IF;
    IF item.operation_id IS NOT NULL THEN
        IF item.actor_id <> actor OR item.kind <> 'violation' OR (fingerprint IS NOT NULL AND item.request_hash <> fingerprint) THEN
            RAISE EXCEPTION 'Submission ID unavailable for this request' USING ERRCODE = '23505';
        END IF;
        IF item.state <> 'awaiting_photo' THEN RETURN csupak_private.submission_receipt(item); END IF;
        payload := item.draft;
        evidence := item.photo;
    ELSE
        IF p_record IS NULL THEN RETURN NULL; END IF;
        IF jsonb_typeof(p_record) <> 'object' OR length(p_record::text) > 16384
           OR coalesce(btrim(p_record->>'student_id'), '') = '' OR coalesce(btrim(p_record->>'student_name'), '') = ''
           OR coalesce(btrim(p_record->>'violation_type'), '') = '' OR p_record->>'semester_id' IS NULL
           OR (p_record->>'date_time')::timestamptz IS NULL OR NOT isfinite((p_record->>'date_time')::timestamptz)
           OR (p_record->>'violation_type' = 'Illegal Parking' AND p_photo IS NULL) THEN
            RAISE EXCEPTION 'Invalid violation submission' USING ERRCODE = '22023';
        END IF;
        payload := p_record;
        evidence := p_photo;
        IF NOT EXISTS (SELECT FROM public.semesters WHERE id=(payload->>'semester_id')::bigint) THEN
            RAISE EXCEPTION 'Semester unavailable' USING ERRCODE='23503';
        END IF;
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
    RETURN csupak_private.submission_receipt(item);
END;
$fn$;

CREATE FUNCTION public.submit_complaint_record(p_operation_id uuid, p_record jsonb, p_call jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
DECLARE
    actor uuid := csupak_private.require_submission_role('complaint');
    item csupak_private.record_submissions;
    fingerprint bytea := sha256(convert_to(jsonb_build_array(p_record,p_call)::text,'UTF8'));
    complaint_id bigint;
    slip_id bigint;
    actor_name text;
BEGIN
    IF p_operation_id IS NULL OR jsonb_typeof(p_record) IS DISTINCT FROM 'object' OR length(p_record::text) > 32768
       OR (p_call IS NOT NULL AND (jsonb_typeof(p_call) <> 'object' OR length(p_call::text) > 8192)) THEN
        RAISE EXCEPTION 'Invalid complaint submission' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_operation_id::text, 612030001));
    PERFORM csupak_private.require_submission_role('complaint');
    SELECT * INTO item FROM csupak_private.record_submissions WHERE operation_id = p_operation_id;
    IF FOUND THEN
        IF item.actor_id <> actor OR item.kind <> 'complaint' OR item.request_hash <> fingerprint THEN
            RAISE EXCEPTION 'Submission ID unavailable for this request' USING ERRCODE = '23505';
        END IF;
        RETURN csupak_private.submission_receipt(item);
    END IF;
    SELECT full_name INTO STRICT actor_name FROM public.profiles WHERE id = actor;
    complaint_id := public.create_complaint_v2(p_record->>'p_what_happened',p_record->>'p_who_involved',
        (p_record->>'p_incident_datetime')::timestamptz,p_record->>'p_location',p_record->>'p_how_happened',
        p_record->>'p_other_details',p_record->>'p_complainant_name',p_record->>'p_complainant_course_year_major',
        p_record->>'p_complainant_student_id',p_record->>'p_complainant_address',p_record->>'p_complainant_residence_tel',
        p_record->>'p_complainant_cellphone',(p_record->>'p_date_reported')::date,actor_name,
        p_record->>'p_complaint_category',(p_record->>'p_complainant_course_id')::bigint,
        (p_record->>'p_complainee_course_id')::bigint,p_record->>'p_complainee_external_affiliation');
    IF p_call IS NOT NULL THEN
        slip_id := (public.create_call_slip_record(complaint_id,(p_call->>'call_number')::int,(p_call->>'date')::date,
            p_call->>'student_name',p_call->>'course_year',p_call->>'schedule_type',(p_call->>'scheduled_date')::date,
            (p_call->>'scheduled_time')::time,p_call->>'remarks')->>'id')::bigint;
    END IF;
    INSERT INTO csupak_private.record_submissions(operation_id,actor_id,kind,request_hash,state,record_id,call_slip_id)
    VALUES(p_operation_id,actor,'complaint',fingerprint,'completed',complaint_id,slip_id) RETURNING * INTO item;
    RETURN csupak_private.submission_receipt(item);
END;
$fn$;

CREATE FUNCTION public.list_my_record_submissions(p_kind text, p_operation_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
DECLARE actor uuid := csupak_private.require_submission_role(p_kind);
BEGIN
    RETURN (SELECT coalesce(jsonb_agg(csupak_private.submission_receipt(s) ORDER BY s.submitted_at DESC,s.operation_id),'[]'::jsonb)
        FROM (SELECT r.* FROM csupak_private.record_submissions r WHERE r.actor_id=actor AND r.kind=p_kind
              AND (p_operation_id IS NULL OR r.operation_id=p_operation_id) ORDER BY r.submitted_at DESC,r.operation_id LIMIT 10) s);
END;
$fn$;

-- Policy calls use the exact reserved path, never a browser-provided target record ID.
CREATE FUNCTION public.may_write_submission_evidence(p_path text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
BEGIN
    IF auth.uid() IS NULL OR coalesce(public.get_my_role(),'') NOT IN ('oswe_admin','oswe_staff','security_office')
       OR coalesce(p_path,'') !~ '^submissions/[0-9a-f-]{36}$' THEN RETURN false; END IF;
    PERFORM 1 FROM csupak_private.record_submissions s WHERE s.operation_id::text=split_part(p_path,'/',2)
        AND s.actor_id=auth.uid() AND s.state='awaiting_photo' FOR SHARE;
    RETURN FOUND;
END;
$fn$;

CREATE POLICY submission_evidence_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (bucket_id <> 'violation-photos' OR name NOT LIKE 'submissions/%' OR public.may_write_submission_evidence(name));
CREATE FUNCTION public.may_read_submission_evidence(p_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
    SELECT EXISTS (SELECT FROM csupak_private.record_submissions s
        WHERE p_path = 'submissions/' || s.operation_id AND
        (s.state = 'completed' OR (s.state = 'awaiting_photo' AND s.actor_id = auth.uid())));
$fn$;
CREATE POLICY submission_evidence_guard_read ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
USING (bucket_id <> 'violation-photos' OR name NOT LIKE 'submissions/%' OR public.may_read_submission_evidence(name));
CREATE POLICY submission_evidence_remove_own_pending ON storage.objects FOR DELETE TO authenticated
USING (bucket_id='violation-photos' AND public.may_write_submission_evidence(name));
CREATE POLICY submission_evidence_guard_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
USING (bucket_id <> 'violation-photos' OR name NOT LIKE 'submissions/%' OR public.may_write_submission_evidence(name));
CREATE POLICY submission_evidence_no_overwrite ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
USING (bucket_id <> 'violation-photos' OR name NOT LIKE 'submissions/%')
WITH CHECK (bucket_id <> 'violation-photos' OR name NOT LIKE 'submissions/%');

CREATE FUNCTION public.cancel_record_submission(p_kind text, p_operation_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
DECLARE actor uuid := csupak_private.require_submission_role(p_kind); item csupak_private.record_submissions;
BEGIN
    IF p_operation_id IS NULL THEN RAISE EXCEPTION 'Submission ID required' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_operation_id::text, 612030001));
    PERFORM csupak_private.require_submission_role(p_kind);
    SELECT * INTO item FROM csupak_private.record_submissions WHERE operation_id=p_operation_id FOR UPDATE;
    IF NOT FOUND THEN
        INSERT INTO csupak_private.record_submissions(operation_id,actor_id,kind,request_hash,state)
        VALUES(p_operation_id,actor,p_kind,sha256('cancelled'::bytea),'cancelled') RETURNING * INTO item;
        RETURN csupak_private.submission_receipt(item);
    END IF;
    IF item.actor_id <> actor OR item.kind <> p_kind THEN RAISE EXCEPTION 'Submission ID unavailable' USING ERRCODE='23505'; END IF;
    IF item.state = 'awaiting_photo' THEN
        IF EXISTS (SELECT FROM storage.objects WHERE bucket_id='violation-photos' AND name='submissions/' || p_operation_id) THEN
            RAISE EXCEPTION 'Remove staged evidence through Storage before cancelling' USING ERRCODE='55000';
        END IF;
        UPDATE csupak_private.record_submissions SET state='cancelled',draft=NULL,photo=NULL WHERE operation_id=p_operation_id RETURNING * INTO item;
    END IF;
    RETURN csupak_private.submission_receipt(item);
END;
$fn$;

REVOKE ALL ON FUNCTION public.submit_violation_record(uuid,jsonb,jsonb), public.submit_complaint_record(uuid,jsonb,jsonb),
    public.list_my_record_submissions(text,uuid), public.cancel_record_submission(text,uuid), public.may_write_submission_evidence(text), public.may_read_submission_evidence(text)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_violation_record(uuid,jsonb,jsonb), public.submit_complaint_record(uuid,jsonb,jsonb),
    public.list_my_record_submissions(text,uuid), public.cancel_record_submission(text,uuid), public.may_write_submission_evidence(text), public.may_read_submission_evidence(text) TO authenticated;

COMMIT;
