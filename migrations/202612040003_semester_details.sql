BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.admin_get_semester_details(p_id bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
DECLARE
    term public.semesters;
    activation csupak_private.semester_events;
    closure csupak_private.semester_events;
    totals jsonb;
BEGIN
    IF public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO term FROM public.semesters s WHERE s.id = p_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Semester unavailable' USING ERRCODE = 'P0002';
    END IF;

    SELECT e.* INTO activation FROM csupak_private.semester_events e
    WHERE e.semester_id = term.id AND e.event = 'activate' ORDER BY e.id DESC LIMIT 1;
    SELECT e.* INTO closure FROM csupak_private.semester_events e
    WHERE e.semester_id = term.id AND e.event = 'close' ORDER BY e.id DESC LIMIT 1;

    SELECT jsonb_build_object(
        'total', count(*),
        'Pending', count(*) FILTER (WHERE v.status = 'Pending'),
        'Blocked Clearance', count(*) FILTER (WHERE v.status = 'Blocked Clearance'),
        'Unblocked Clearance', count(*) FILTER (WHERE v.status = 'Unblocked Clearance'),
        'Rendered Do-Day', count(*) FILTER (WHERE v.status = 'Rendered Do-Day'),
        'other', count(*) FILTER (WHERE v.status IS NULL OR v.status NOT IN
            ('Pending','Blocked Clearance','Unblocked Clearance','Rendered Do-Day')))
    INTO totals FROM public.violations v WHERE v.semester_id = term.id;

    RETURN jsonb_build_object('id', term.id::text, 'name', term.name, 'academic_year', term.academic_year,
        'start_date', term.start_date, 'end_date', term.end_date, 'is_active', term.is_active, 'closed_at', term.closed_at,
        'activated_at', activation.happened_at,
        'activated_by', (SELECT nullif(btrim(p.full_name), '') FROM public.profiles p WHERE p.id = activation.actor_id),
        'closed_by', (SELECT nullif(btrim(p.full_name), '') FROM public.profiles p WHERE p.id = closure.actor_id),
        'counts', totals);
END;
$fn$;

REVOKE ALL ON FUNCTION public.admin_get_semester_details(bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_get_semester_details(bigint) TO authenticated;

COMMIT;
