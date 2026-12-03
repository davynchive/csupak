BEGIN;
SET LOCAL lock_timeout = '5s';

-- Semester/month browsing and recent-record order, and complaint monthly range/list order.
CREATE INDEX violations_semester_period_idx ON public.violations (semester_id, date_time DESC, id DESC);
CREATE INDEX complaints_reported_list_idx ON public.complaints (date_reported DESC, created_at DESC NULLS FIRST, id DESC);

CREATE FUNCTION public.get_dashboard_period(p_semester bigint, p_month date DEFAULT NULL, p_include_months boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE
    month_start timestamptz;
    month_end timestamptz;
BEGIN
    IF coalesce(public.get_my_role(),'') NOT IN ('oswe_admin','oswe_staff','security_office') THEN
        RAISE EXCEPTION 'Dashboard access denied' USING ERRCODE='42501';
    END IF;
    IF p_semester IS NULL OR (p_month IS NOT NULL AND (NOT isfinite(p_month) OR extract(day FROM p_month) <> 1)) THEN
        RAISE EXCEPTION 'Invalid dashboard period' USING ERRCODE='22023';
    END IF;
    month_start := p_month::timestamp AT TIME ZONE 'Asia/Manila';
    month_end := (p_month + interval '1 month') AT TIME ZONE 'Asia/Manila';
    RETURN (
        WITH records AS MATERIALIZED (
            SELECT v.id, v.date_time, v.status, v.violation_type, v.student_id
            FROM public.violations v
            WHERE v.semester_id=p_semester AND (p_month IS NULL OR (v.date_time >= month_start AND v.date_time < month_end))
        ), totals AS (
            SELECT c.id::text AS college_id, c.college_code, c.college_name,
                coalesce(nullif(r.violation_type,''),'Unspecified') AS violation_type, count(*) AS amount
            FROM records r LEFT JOIN public.students s ON s.id=r.student_id
            LEFT JOIN public.courses cr ON cr.id=s.course_id LEFT JOIN public.colleges c ON c.id=cr.college_id
            GROUP BY 1,2,3,4
        ), recent AS (
            SELECT r.id::text AS id, r.date_time, r.status, r.violation_type,
                CASE WHEN s.id IS NOT NULL THEN jsonb_build_object('student_name',s.student_name,'year_level',s.year_level,
                    'courses',CASE WHEN cr.id IS NOT NULL THEN jsonb_build_object('course_code',cr.course_code) END) END AS students
            FROM (SELECT * FROM records ORDER BY date_time DESC, id DESC LIMIT 5) r
            LEFT JOIN public.students s ON s.id=r.student_id LEFT JOIN public.courses cr ON cr.id=s.course_id
            ORDER BY r.date_time DESC, r.id DESC
        )
        SELECT jsonb_build_object('total',(SELECT count(*) FROM records),
            'counts',(SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM totals t),
            'recent',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.date_time DESC,r.id::bigint DESC), '[]'::jsonb) FROM recent r),
            'months',CASE WHEN p_include_months THEN (SELECT coalesce(jsonb_agg(DISTINCT
                to_char(v.date_time AT TIME ZONE 'Asia/Manila','YYYY-MM')), '[]'::jsonb)
                FROM public.violations v WHERE v.semester_id=p_semester AND v.date_time IS NOT NULL) END)
    );
END;
$fn$;

CREATE FUNCTION csupak_private.require_complaint_report_access(p_passkey text)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $fn$
BEGIN
    IF public.get_my_role() IS DISTINCT FROM 'oswe_admin' OR
       public.verify_complaint_passkey(p_passkey) IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Complaint access denied' USING ERRCODE='42501';
    END IF;
END;
$fn$;
REVOKE ALL ON FUNCTION csupak_private.require_complaint_report_access(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.get_complaint_page(p_passkey text, p_search text DEFAULT '', p_status text DEFAULT '',
    p_offset integer DEFAULT 0, p_limit integer DEFAULT 25, p_id bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
DECLARE
    needle text := lower(btrim(coalesce(p_search,'')));
BEGIN
    PERFORM csupak_private.require_complaint_report_access(p_passkey);
    IF p_offset IS NULL OR p_offset < 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR
       length(needle) > 200 OR (p_status IS NOT NULL AND p_status NOT IN ('','Pending','On-going','Resolved')) THEN
        RAISE EXCEPTION 'Invalid complaint filters' USING ERRCODE='22023';
    END IF;
    RETURN (
        WITH matching AS MATERIALIZED (
            SELECT c.id, c.date_reported, c.created_at FROM public.complaints c
            WHERE (p_id IS NULL OR c.id=p_id) AND (coalesce(p_status,'')='' OR c.complaint_status=p_status)
               AND (needle='' OR strpos(lower(concat_ws(' ',c.complainant_name,c.what_happened,c.who_involved)),needle)>0)
        ), page AS (
            SELECT id FROM matching ORDER BY date_reported DESC, created_at DESC NULLS FIRST, id DESC
            OFFSET p_offset LIMIT p_limit
        )
        SELECT jsonb_build_object('total',(SELECT count(*) FROM matching),
            'rows',coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.date_reported DESC,c.created_at DESC NULLS FIRST,c.id DESC),'[]'::jsonb))
        FROM page JOIN public.complaints c ON c.id=page.id
    );
END;
$fn$;

CREATE FUNCTION public.get_complaint_month_report(p_passkey text, p_month date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
DECLARE
    current_month date := date_trunc('month',statement_timestamp() AT TIME ZONE 'Asia/Manila')::date;
    first_month date;
    last_month date;
    selected date;
BEGIN
    PERFORM csupak_private.require_complaint_report_access(p_passkey);
    IF p_month IS NOT NULL AND (NOT isfinite(p_month) OR extract(day FROM p_month) <> 1) THEN
        RAISE EXCEPTION 'Invalid complaint reporting month' USING ERRCODE='22023';
    END IF;
    SELECT least(date_trunc('month',min(c.date_reported)::timestamp)::date,current_month),
        greatest(date_trunc('month',max(c.date_reported)::timestamp)::date,current_month)
    INTO first_month,last_month FROM public.complaints c;
    selected := CASE WHEN p_month BETWEEN first_month AND last_month THEN p_month ELSE current_month END;
    RETURN (
        WITH grouped AS (
            SELECT c.complaint_category, c.complaint_status, a.id::text AS complainant_college,
                a.college_code AS complainant_code, a.college_name AS complainant_name,
                c.complainee_course_id IS NOT NULL AS has_complainee_course,
                c.complainee_external_affiliation IS NOT NULL AS external,
                b.id::text AS complainee_college, b.college_code AS complainee_code, b.college_name AS complainee_name,
                count(*) AS amount
            FROM public.complaints c
            LEFT JOIN public.courses ra ON ra.id=c.complainant_course_id LEFT JOIN public.colleges a ON a.id=ra.college_id
            LEFT JOIN public.courses rb ON rb.id=c.complainee_course_id LEFT JOIN public.colleges b ON b.id=rb.college_id
            WHERE c.date_reported >= selected AND c.date_reported < selected + interval '1 month'
            GROUP BY 1,2,3,4,5,6,7,8,9,10
        )
        SELECT jsonb_build_object('first',to_char(first_month,'YYYY-MM'),'last',to_char(last_month,'YYYY-MM'),
            'period',to_char(selected,'YYYY-MM'),'total',coalesce(sum(g.amount),0),
            'counts',coalesce(jsonb_agg(to_jsonb(g)),'[]'::jsonb)) FROM grouped g
    );
END;
$fn$;

CREATE FUNCTION public.get_interview_page(p_search text DEFAULT '', p_status text DEFAULT '', p_call smallint DEFAULT NULL,
    p_workflow text DEFAULT '', p_complaint bigint DEFAULT NULL, p_offset integer DEFAULT 0, p_limit integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
DECLARE
    needle text := lower(btrim(coalesce(p_search,'')));
    philippine_now timestamp := statement_timestamp() AT TIME ZONE 'Asia/Manila';
BEGIN
    IF coalesce(public.get_my_role(),'') NOT IN ('oswe_admin','oswe_staff') THEN
        RAISE EXCEPTION 'Interview access denied' USING ERRCODE='42501';
    END IF;
    IF p_offset IS NULL OR p_offset < 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR length(needle) > 200 OR
       (p_status IS NOT NULL AND p_status NOT IN ('','Pending','Show','No Show','Reschedule')) OR
       (p_workflow IS NOT NULL AND p_workflow NOT IN ('','first','upcoming','overdue')) OR
       (p_call IS NOT NULL AND p_call NOT BETWEEN 1 AND 3) THEN
        RAISE EXCEPTION 'Invalid interview filters' USING ERRCODE='22023';
    END IF;
    RETURN (
        WITH cases AS (
            SELECT c.id, coalesce(btrim(c.who_involved),'') AS involved_name, last_call.call_number AS latest_number,
                NOT EXISTS (SELECT FROM public.call_slips f WHERE f.complaint_id=c.id AND f.call_number=1) AS needs_first,
                needle='' OR strpos(c.id::text,needle)>0 OR strpos(lower(coalesce(c.who_involved,'')),needle)>0 AS case_match,
                CASE WHEN last_call.id IS NULL THEN 'first'
                    WHEN last_call.interview_status='Show' THEN 'complete'
                    WHEN last_call.interview_status='No Show' THEN 'noShow'
                    WHEN last_call.scheduled_date IS NOT NULL AND last_call.scheduled_time IS NOT NULL THEN
                        CASE WHEN last_call.scheduled_date+last_call.scheduled_time < philippine_now THEN 'overdue' ELSE 'upcoming' END
                    WHEN last_call.interview_status='Reschedule' THEN 'reschedule' ELSE 'waiting' END AS state
            FROM public.complaints c
            LEFT JOIN LATERAL (SELECT s.id,s.call_number,s.interview_status,s.scheduled_date,s.scheduled_time
                FROM public.call_slips s WHERE s.complaint_id=c.id ORDER BY s.call_number DESC LIMIT 1) last_call ON true
            WHERE p_complaint IS NULL OR p_complaint=c.id
        ), matching_cases AS MATERIALIZED (
            SELECT c.*, found.ids, found.shows, found.reschedules, found.no_shows
            FROM cases c LEFT JOIN LATERAL (
                SELECT array_agg(s.id::text ORDER BY s.call_number) AS ids,
                    count(*) FILTER (WHERE s.interview_status='Show') AS shows,
                    count(*) FILTER (WHERE s.interview_status='Reschedule') AS reschedules,
                    count(*) FILTER (WHERE s.interview_status='No Show') AS no_shows
                FROM public.call_slips s WHERE s.complaint_id=c.id AND
                    (coalesce(p_workflow,'') NOT IN ('upcoming','overdue') OR s.call_number=c.latest_number) AND
                    (p_workflow='first' OR ((p_call IS NULL OR s.call_number=p_call) AND
                        (coalesce(p_status,'')='' OR coalesce(s.interview_status,'Pending')=p_status))) AND
                    (c.case_match OR strpos(lower(concat_ws(' ',s.student_name,s.course_year,s.remarks,s.received_by)),needle)>0)
            ) found ON true
            WHERE (p_workflow='first' AND c.needs_first OR coalesce(p_workflow,'')='' OR p_workflow=c.state) AND
                (found.ids IS NOT NULL OR (c.latest_number IS NULL AND c.case_match AND
                    (p_workflow='first' OR (p_call IS NULL AND coalesce(p_status,'')=''))))
        ), page AS (
            SELECT * FROM matching_cases ORDER BY id DESC OFFSET p_offset LIMIT p_limit
        ), grouped AS (
            SELECT p.id, jsonb_build_object('complaintId',p.id::text,'involvedName',p.involved_name,
                'needsFirst',p.needs_first,'state',p.state,'visibleIds',coalesce(to_jsonb(p.ids),'[]'::jsonb),
                'calls',(SELECT coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object('id',s.id::text,'complaint_id',s.complaint_id::text)
                    ORDER BY s.call_number),'[]'::jsonb) FROM public.call_slips s WHERE s.complaint_id=p.id)) AS item
            FROM page p
        )
        SELECT jsonb_build_object('total',count(*),'calls',coalesce(sum(cardinality(m.ids)),0),
            'shows',coalesce(sum(m.shows),0),'reschedules',coalesce(sum(m.reschedules),0),'noShows',coalesce(sum(m.no_shows),0),
            'groups',(SELECT coalesce(jsonb_agg(g.item ORDER BY g.id DESC),'[]'::jsonb) FROM grouped g))
        FROM matching_cases m
    );
END;
$fn$;

REVOKE ALL ON FUNCTION public.get_dashboard_period(bigint,date,boolean), public.get_complaint_page(text,text,text,integer,integer,bigint),
    public.get_complaint_month_report(text,date), public.get_interview_page(text,text,smallint,text,bigint,integer,integer)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_dashboard_period(bigint,date,boolean), public.get_complaint_page(text,text,text,integer,integer,bigint),
    public.get_complaint_month_report(text,date), public.get_interview_page(text,text,smallint,text,bigint,integer,integer) TO authenticated;
COMMIT;
