-- CSUPAK-TEST only. All fixtures and the temporary passkey roll back.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TEMP TABLE benchmark_results(result jsonb) ON COMMIT DROP;
DO $test$
DECLARE
    admin_id uuid := gen_random_uuid();
    staff_id uuid := gen_random_uuid();
    office_id uuid := gen_random_uuid();
    passkey text := gen_random_uuid()::text;
    semester bigint;
    student bigint;
    base_day date;
    case_id bigint;
    page_a jsonb;
    page_b jsonb;
    report jsonb;
    dashboard jsonb;
    interview_page jsonb;
    interview_call_page jsonb;
    old_dashboard_bytes bigint;
    old_complaint_bytes bigint;
    old_interview_bytes bigint;
BEGIN
    SELECT greatest(max(end_date), current_date) + 45 INTO base_day FROM public.semesters;
    base_day := date_trunc('month', base_day)::date;
    IF EXISTS (SELECT FROM public.complaints WHERE date_reported >= base_day AND date_reported < base_day + interval '1 month') THEN
        RAISE EXCEPTION 'Synthetic reporting month already contains complaints';
    END IF;
    INSERT INTO auth.users(id,aud,role,email) VALUES
        (admin_id,'authenticated','authenticated',admin_id || '@example.invalid'),
        (staff_id,'authenticated','authenticated',staff_id || '@example.invalid'),
        (office_id,'authenticated','authenticated',office_id || '@example.invalid');
    INSERT INTO public.profiles(id,full_name,role,is_active) VALUES
        (admin_id,'Pagination fixture administrator','oswe_admin',true),
        (staff_id,'Pagination fixture staff','oswe_staff',true),
        (office_id,'Pagination fixture security','security_office',true);

    LOCK TABLE public.complaint_access_settings IN SHARE ROW EXCLUSIVE MODE;
    DELETE FROM public.complaint_access_settings;
    INSERT INTO public.complaint_access_settings(passkey_hash) VALUES (extensions.crypt(passkey, extensions.gen_salt('bf', 4)));
    INSERT INTO public.semesters(name,academic_year,start_date,end_date)
        VALUES ('Pagination fixture term','2027-2028',base_day,(base_day + interval '1 month')::date)
        RETURNING id INTO semester;
    INSERT INTO public.students(student_id,student_name,course_id,year_level)
        VALUES ('pagination-' || admin_id,'Test student',(SELECT id FROM public.courses ORDER BY id LIMIT 1),1)
        RETURNING id INTO student;
    INSERT INTO public.violations(student_id,semester_id,violation_type,date_time,remarks,recorded_by)
    SELECT student,semester,'Fixture violation', (base_day::timestamp AT TIME ZONE 'Asia/Manila') + i * interval '1 minute',
        repeat('synthetic record ',10),admin_id FROM generate_series(1,620) i;
    INSERT INTO public.violations(student_id,semester_id,violation_type,date_time,recorded_by)
    VALUES (student,semester,'Before Manila midnight',(base_day::timestamp AT TIME ZONE 'Asia/Manila') - interval '1 second',admin_id);

    INSERT INTO public.complaints(what_happened,who_involved,complainant_name,date_reported,complaint_status,complaint_category,other_details)
    SELECT 'Phase 5 benchmark',CASE WHEN i=1 THEN 'Phase 5 benchmark Literal % target' ELSE 'Phase 5 benchmark party ' || i END,
        'Synthetic reporter',base_day,CASE WHEN i<=310 THEN 'Pending' ELSE 'Resolved' END,
        'Offenses Against Order',repeat('synthetic narrative ',15) FROM generate_series(1,620) i;
    SELECT id INTO STRICT case_id FROM public.complaints WHERE what_happened='Phase 5 benchmark' AND who_involved='Phase 5 benchmark Literal % target';
    INSERT INTO public.call_slips(complaint_id,call_number,date,student_name,scheduled_date,scheduled_time)
    SELECT c.id,1,base_day,'Synthetic call',base_day,'09:30'
    FROM (SELECT id FROM public.complaints WHERE what_happened='Phase 5 benchmark' AND id<>case_id ORDER BY id LIMIT 310) c;

    -- Compare representative uncompressed JSON payloads, excluding HTTP framing.
    SELECT octet_length(jsonb_agg(to_jsonb(v))::text) INTO old_dashboard_bytes FROM public.violations v WHERE v.semester_id=semester;
    SELECT octet_length(jsonb_agg(to_jsonb(c))::text) INTO old_complaint_bytes FROM public.complaints c WHERE c.what_happened='Phase 5 benchmark';
    SELECT octet_length(jsonb_agg(jsonb_build_object('complaint_id',c.id::text,'involved_name',c.who_involved))::text)
        + (SELECT octet_length(jsonb_agg(to_jsonb(sl))::text) FROM public.call_slips sl JOIN public.complaints cs ON cs.id=sl.complaint_id WHERE cs.what_happened='Phase 5 benchmark')
        INTO old_interview_bytes FROM public.complaints c WHERE c.what_happened='Phase 5 benchmark';

    PERFORM set_config('role','authenticated',true);
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated','is_anonymous',false)::text,true);
    page_a := public.get_complaint_page(passkey,'Phase 5 benchmark','Pending');
    page_b := public.get_complaint_page(passkey,'Phase 5 benchmark','Pending',25);
    IF (page_a->>'total')::int <> 310 OR jsonb_array_length(page_a->'rows') <> 25 OR
       EXISTS (SELECT FROM jsonb_array_elements(page_a->'rows') a JOIN jsonb_array_elements(page_b->'rows') b
               ON a->>'id'=b->>'id') THEN RAISE EXCEPTION 'Complaint totals or pagination failed'; END IF;
    IF (public.get_complaint_page(passkey,'Literal % target')->>'total')::int <> 1 THEN
        RAISE EXCEPTION 'Complaint search did not find an older matching row';
    END IF;
    IF (public.get_complaint_page(passkey,'','',0,1,case_id)->'rows'->0->>'id')::bigint <> case_id THEN
        RAISE EXCEPTION 'Complaint details link did not select the exact case';
    END IF;
    report := public.get_complaint_month_report(passkey,base_day);
    IF (report->>'total')::int <> 620 OR jsonb_array_length(report->'counts') <> 2 THEN
        RAISE EXCEPTION 'Complaint report did not include the entire reporting month';
    END IF;
    BEGIN
        PERFORM public.get_complaint_page(passkey || 'invalid');
        RAISE EXCEPTION 'Complaint page accepted an invalid passkey';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.get_complaint_month_report(passkey || 'invalid',base_day);
        RAISE EXCEPTION 'Complaint report accepted an invalid passkey';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',staff_id,'role','authenticated','is_anonymous',false)::text,true);
    interview_page := public.get_interview_page('Phase 5 benchmark');
    interview_call_page := public.get_interview_page('Phase 5 benchmark',p_offset=>310);
    IF (interview_page->>'total')::int <> 620 OR (interview_page->>'calls')::int <> 310 OR
       jsonb_array_length(interview_page->'groups') <> 10 THEN RAISE EXCEPTION 'Interview totals or pagination failed'; END IF;
    IF (public.get_interview_page(p_search=>'Literal % target',p_workflow=>'first')->'groups'->0->>'complaintId')::bigint <> case_id THEN
        RAISE EXCEPTION 'Interview did not find an older complaint with no first call';
    END IF;
    IF (public.get_interview_page(p_search=>'Phase 5 benchmark',p_workflow=>'first')->>'total')::int <> 310 THEN
        RAISE EXCEPTION 'First-call queue did not filter the entire set';
    END IF;
    IF (public.get_interview_page(p_search=>'Phase 5 benchmark',p_workflow=>'upcoming')->>'total')::int <> 310 OR
        (public.get_interview_page(p_search=>'Phase 5 benchmark',p_workflow=>'overdue')->>'total')::int <> 0 THEN
        RAISE EXCEPTION 'Scheduled queue totals did not match the fixture';
    END IF;
    BEGIN
        PERFORM public.get_complaint_month_report(passkey,base_day);
        RAISE EXCEPTION 'Staff accessed complaint report';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',office_id,'role','authenticated','is_anonymous',false)::text,true);
    dashboard := public.get_dashboard_period(semester,base_day,true);
    IF (dashboard->>'total')::int <> 620 OR jsonb_array_length(dashboard->'recent') <> 5 OR
       (dashboard->'counts'->0->>'amount')::int <> 620 OR (public.get_dashboard_period(semester)->>'total')::int <> 621 THEN
        RAISE EXCEPTION 'Dashboard did not preserve Manila month boundaries and semester totals';
    END IF;
    BEGIN
        PERFORM public.get_interview_page();
        RAISE EXCEPTION 'Security Office received interview data';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('role','none',true);
    INSERT INTO benchmark_results VALUES (jsonb_build_object('checks','passed',
        'dashboard_bytes_before',old_dashboard_bytes,'dashboard_bytes_after',octet_length(dashboard::text),
        'complaint_bytes_before',old_complaint_bytes,'complaint_bytes_after',octet_length(page_a::text)+octet_length(report::text),
        'interview_bytes_before',old_interview_bytes,'interview_bytes_after',octet_length(interview_call_page::text)));
END;
$test$;
SELECT result FROM benchmark_results;
ROLLBACK;
