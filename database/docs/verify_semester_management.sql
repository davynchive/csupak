-- Read-only, one result. Compare the assignment counts before and after migration.
WITH assignments AS (
    SELECT v.id AS violation_id, v.semester_id, (v.date_time AT TIME ZONE 'Asia/Manila')::date AS manila_date,
    CASE
        WHEN v.date_time IS NULL THEN 'missing_incident_date'
        WHEN s.id IS NULL THEN 'missing_semester'
        WHEN (v.date_time AT TIME ZONE 'Asia/Manila')::date NOT BETWEEN s.start_date AND s.end_date THEN 'date_outside_assigned_semester'
        ELSE 'consistent'
    END AS finding
    FROM public.violations v LEFT JOIN public.semesters s ON s.id = v.semester_id
)
SELECT jsonb_build_object(
    'active_semesters', (SELECT count(*) FROM public.semesters WHERE is_active),
    'null_lifecycle_flags', (SELECT count(*) FROM public.semesters WHERE is_active IS NULL),
    'invalid_ranges', (SELECT count(*) FROM public.semesters WHERE start_date > end_date OR NOT isfinite(start_date) OR NOT isfinite(end_date)),
    'overlapping_pairs', (SELECT count(*) FROM public.semesters a JOIN public.semesters b
        ON a.id < b.id AND a.start_date <= b.end_date AND b.start_date <= a.end_date),
    'legacy_inactive_to_review', (SELECT count(*) FROM public.semesters s WHERE NOT s.is_active AND
        to_jsonb(s)->>'closed_at' IS NULL AND
        (s.end_date < (statement_timestamp() AT TIME ZONE 'Asia/Manila')::date OR
         EXISTS (SELECT FROM public.violations v WHERE v.semester_id = s.id))),
    'pending_photo_drafts', (SELECT count(*) FROM csupak_private.record_submissions WHERE state = 'awaiting_photo'),
    'semester_constraints_installed', (SELECT count(*) FROM pg_constraint
        WHERE conrelid = 'public.semesters'::regclass AND conname IN ('semesters_valid_dates','semesters_disjoint_dates','semesters_closed_not_active')),
    'single_active_index_installed', to_regclass('public.semesters_one_active') IS NOT NULL,
    'semester_details_rpc_installed', to_regprocedure('public.admin_get_semester_details(bigint)') IS NOT NULL,
    'browser_semester_write_allowed', has_any_column_privilege('authenticated','public.semesters','INSERT,UPDATE') OR
        has_table_privilege('authenticated','public.semesters','DELETE,TRUNCATE'),
    'browser_violation_insert_allowed', has_any_column_privilege('authenticated','public.violations','INSERT'),
    'assignments', (SELECT coalesce(jsonb_object_agg(finding, total), '{}')
        FROM (SELECT finding, count(*) AS total FROM assignments GROUP BY finding) counts),
    'assignment_exception_sample', (SELECT coalesce(jsonb_agg(to_jsonb(exceptions)), '[]')
        FROM (SELECT * FROM assignments WHERE finding <> 'consistent' ORDER BY violation_id LIMIT 50) exceptions)
) AS semester_check;
