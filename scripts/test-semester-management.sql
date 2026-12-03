-- CSUPAK-TEST only. Rollback-only database integration test with simulated JWT claims.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $test$
DECLARE
    admin_id uuid := gen_random_uuid();
    staff_id uuid := gen_random_uuid();
    op uuid := gen_random_uuid();
    late_op uuid := gen_random_uuid();
    photo_op uuid := gen_random_uuid();
    admin_claims text;
    staff_claims text;
    first_day date;
    baseline public.semesters;
    term jsonb;
    next_term jsonb;
    receipt jsonb;
    details jsonb;
    payload jsonb;
    record_id bigint;
    late_id bigint;
    course_id bigint;
    version uuid;
BEGIN
    SELECT * INTO baseline FROM public.semesters WHERE is_active;
    SELECT greatest(max(end_date), current_date) + 10 INTO first_day FROM public.semesters;
    SELECT id INTO STRICT course_id FROM public.courses ORDER BY id LIMIT 1;
    INSERT INTO auth.users(id, aud, role, email) VALUES
        (admin_id, 'authenticated', 'authenticated', admin_id || '@example.invalid'),
        (staff_id, 'authenticated', 'authenticated', staff_id || '@example.invalid');
    INSERT INTO public.profiles(id,full_name,role,is_active) VALUES
        (admin_id,'Semester fixture administrator','oswe_admin',true),
        (staff_id,'Semester fixture staff','oswe_staff',true);
    admin_claims := jsonb_build_object('sub',admin_id,'role','authenticated','is_anonymous',false)::text;
    staff_claims := jsonb_build_object('sub',staff_id,'role','authenticated','is_anonymous',false)::text;

    PERFORM set_config('role','authenticated',true);
    PERFORM set_config('request.jwt.claims',staff_claims,true);
    BEGIN
        PERFORM public.admin_list_semesters();
        RAISE EXCEPTION 'Staff read the admin roster';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.admin_get_semester_details(baseline.id);
        RAISE EXCEPTION 'Staff read protected semester details';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.admin_manage_semester('create',NULL,NULL,'2027-2028','Test term',first_day,first_day + 3);
        RAISE EXCEPTION 'Staff created a semester';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('request.jwt.claims',admin_claims,true);
    BEGIN
        INSERT INTO public.semesters(name,start_date,end_date) VALUES('Invalid direct write',first_day,first_day);
        RAISE EXCEPTION 'Direct semester write permitted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        INSERT INTO public.violations(semester_id,violation_type) VALUES(baseline.id,'Invalid direct write');
        RAISE EXCEPTION 'Direct violation write permitted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    term := public.admin_manage_semester('create',NULL,NULL,'2027-2028','Test term',first_day,first_day + 3);
    term := public.admin_manage_semester('edit',(term->>'id')::bigint,(term->>'revision')::uuid,
        '2027-2028','Edited test term',first_day,first_day + 3);
    BEGIN
        PERFORM public.admin_manage_semester('create',NULL,NULL,'2027-2028','Overlap',first_day + 3,first_day + 5);
        RAISE EXCEPTION 'Inclusive overlap accepted';
    EXCEPTION WHEN exclusion_violation THEN NULL;
    END;
    next_term := public.admin_manage_semester('create',NULL,NULL,'2027-2028','Adjacent term',first_day + 4,first_day + 6);
    details := public.admin_get_semester_details((next_term->>'id')::bigint);
    IF details->>'activated_at' IS NOT NULL OR details->>'closed_at' IS NOT NULL OR
        (details->'counts'->>'total')::bigint IS DISTINCT FROM 0 THEN
        RAISE EXCEPTION 'Upcoming details reported lifecycle history or violations';
    END IF;
    IF baseline.id IS NOT NULL THEN
        PERFORM public.admin_manage_semester('close',baseline.id,baseline.revision);
    END IF;
    IF EXISTS (SELECT FROM public.semesters WHERE is_active) THEN RAISE EXCEPTION 'Closure left an active semester'; END IF;
    BEGIN
        PERFORM public.admin_manage_semester('activate',(term->>'id')::bigint,gen_random_uuid());
        RAISE EXCEPTION 'Stale revision accepted';
    EXCEPTION WHEN serialization_failure THEN NULL;
    END;
    term := public.admin_manage_semester('activate',(term->>'id')::bigint,(term->>'revision')::uuid);
    BEGIN
        PERFORM public.admin_manage_semester('activate',(next_term->>'id')::bigint,(next_term->>'revision')::uuid);
        RAISE EXCEPTION 'Second active term accepted';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
    END;
    details := public.admin_get_semester_details((term->>'id')::bigint);
    IF details->>'activated_by' IS DISTINCT FROM 'Semester fixture administrator' OR
        details->>'activated_at' IS NULL OR details->>'closed_at' IS NOT NULL THEN
        RAISE EXCEPTION 'Active semester details did not reflect its activation';
    END IF;

    payload := jsonb_build_object('date_time',(first_day - 1)::text || 'T16:00:00Z','student_id','test-' || op,
        'student_name','Semester fixture student','course_id',course_id,'year_level',1,'violation_type','Semester test',
        'semester_id',(next_term->>'id')::bigint);
    PERFORM set_config('request.jwt.claims',staff_claims,true);
    receipt := public.submit_violation_record(op,payload);
    record_id := (receipt->>'record_id')::bigint;
    IF record_id IS NULL OR NOT EXISTS (SELECT FROM public.violations v
        WHERE v.id=record_id AND v.semester_id=(term->>'id')::bigint AND v.recorded_by=staff_id) THEN
        RAISE EXCEPTION 'Manila start boundary or server assignment failed';
    END IF;
    IF public.submit_violation_record(op,payload - 'semester_id')->>'record_id' IS DISTINCT FROM receipt->>'record_id' THEN
        RAISE EXCEPTION 'Normalized replay changed the recorded outcome';
    END IF;
    BEGIN
        PERFORM public.submit_violation_record(gen_random_uuid(),jsonb_set(payload,'{date_time}',to_jsonb((first_day + 3)::text || 'T16:00:00Z')));
        RAISE EXCEPTION 'Intake admitted in the upcoming semester after midnight';
    EXCEPTION WHEN SQLSTATE 'P7304' THEN NULL;
    END;
    BEGIN
        PERFORM public.submit_violation_record(gen_random_uuid(),jsonb_set(payload,'{date_time}',to_jsonb((first_day + 10)::text || 'T16:00:00Z')));
        RAISE EXCEPTION 'Out-of-range intake accepted';
    EXCEPTION WHEN SQLSTATE 'P7301' THEN NULL;
    END;
    payload := jsonb_set(payload,'{date_time}',to_jsonb((first_day + 3)::text || 'T15:59:59Z'));
    IF public.submit_violation_record(photo_op,payload,jsonb_build_object(
        'name','fixture.png','type','image/png','size',1,'digest',repeat('a',64)))->>'state' <> 'awaiting_photo' THEN
        RAISE EXCEPTION 'Photo stage failed on the inclusive Manila end boundary';
    END IF;
    PERFORM set_config('request.jwt.claims',admin_claims,true);
    term := public.admin_manage_semester('close',(term->>'id')::bigint,(term->>'revision')::uuid);
    PERFORM set_config('request.jwt.claims',staff_claims,true);
    BEGIN
        PERFORM public.submit_violation_record(late_op,payload || '{"late_reason":"Unapproved"}'::jsonb);
        RAISE EXCEPTION 'Staff late intake permitted';
    EXCEPTION WHEN SQLSTATE 'P7302' THEN NULL;
    END;
    IF public.submit_violation_record(photo_op)->>'state' <> 'awaiting_photo' THEN
        RAISE EXCEPTION 'Previously admitted photo draft cannot be recovered after closure';
    END IF;
    PERFORM set_config('request.jwt.claims',admin_claims,true);
    BEGIN
        PERFORM public.submit_violation_record(late_op,payload);
        RAISE EXCEPTION 'Late intake without a reason permitted';
    EXCEPTION WHEN SQLSTATE 'P7303' THEN NULL;
    END;
    receipt := public.submit_violation_record(late_op,payload || '{"late_reason":"Reviewed after closure"}'::jsonb);
    late_id := (receipt->>'record_id')::bigint;
    IF public.submit_violation_record(late_op,payload || '{"late_reason":"Reviewed after closure"}'::jsonb)->>'record_id'
        IS DISTINCT FROM late_id::text THEN RAISE EXCEPTION 'Late intake replay changed its receipt'; END IF;
    SELECT v.record_version INTO STRICT version FROM public.violations v WHERE v.id=record_id;
    IF public.set_violation_status(record_id,version,'Blocked Clearance')->>'outcome' <> 'updated' THEN
        RAISE EXCEPTION 'Historical case follow-up failed';
    END IF;
    IF (SELECT count(*) FROM jsonb_array_elements(public.admin_list_semesters()) x
        WHERE x->>'id'=term->>'id' AND (x->>'violation_count')::bigint=2) <> 1 THEN
        RAISE EXCEPTION 'Historical admin record count is incorrect';
    END IF;
    details := public.admin_get_semester_details((term->>'id')::bigint);
    IF details->>'closed_by' IS DISTINCT FROM 'Semester fixture administrator' OR details->>'closed_at' IS NULL OR
        (details->'counts'->>'total')::bigint IS DISTINCT FROM 2 OR
        (details->'counts'->>'Pending')::bigint IS DISTINCT FROM 1 OR
        (details->'counts'->>'Blocked Clearance')::bigint IS DISTINCT FROM 1 OR
        (details->'counts'->>'Unblocked Clearance')::bigint IS DISTINCT FROM 0 OR
        (details->'counts'->>'Rendered Do-Day')::bigint IS DISTINCT FROM 0 THEN
        RAISE EXCEPTION 'Closed semester details did not reflect lifecycle history and clearance statuses';
    END IF;
    PERFORM set_config('role','none',true);
    IF (SELECT count(*) FROM csupak_private.semester_events WHERE operation_id=late_op AND actor_id=admin_id AND
        reason='Reviewed after closure' AND violation_id=late_id) <> 1 THEN RAISE EXCEPTION 'Late audit event is incorrect'; END IF;
    IF (SELECT count(*) FROM csupak_private.semester_events WHERE semester_id=(term->>'id')::bigint) <> 5 THEN
        RAISE EXCEPTION 'Lifecycle audit events are incomplete';
    END IF;
    BEGIN
        UPDATE public.semesters SET end_date=end_date+1 WHERE id=(term->>'id')::bigint;
        RAISE EXCEPTION 'Referenced dates could be updated';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
    END;
    BEGIN
        DELETE FROM public.semesters WHERE id=(term->>'id')::bigint;
        RAISE EXCEPTION 'Referenced semester could be deleted';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
    END;
    BEGIN
        DELETE FROM csupak_private.semester_events WHERE operation_id=late_op;
        RAISE EXCEPTION 'Audit receipt could be removed';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END;
$test$;
SELECT 'semester boundaries, authorization, lifecycle, audit, recovery and historical follow-up passed' AS result;
ROLLBACK;
