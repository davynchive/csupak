-- Apply only after all deployed call-slip forms and record editors use the RPCs.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE public.call_slips, public.violations IN ACCESS EXCLUSIVE MODE;

REVOKE INSERT, UPDATE ON TABLE public.call_slips FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE ON TABLE public.violations FROM PUBLIC, anon, authenticated;
DO $grants$
DECLARE
    item regclass;
    columns text;
BEGIN
    IF pg_catalog.to_regprocedure('public.set_violation_status(bigint,uuid,text)') IS NULL
       OR pg_catalog.to_regprocedure('public.create_call_slip_record(bigint,integer,date,text,text,text,date,time,text)') IS NULL
       OR pg_catalog.to_regprocedure('public.update_call_slip_record(bigint,uuid,text,text,date,time,text)') IS NULL THEN
        RAISE EXCEPTION 'Install record write RPCs before enabling the restriction';
    END IF;
    FOREACH item IN ARRAY ARRAY['public.violations'::regclass, 'public.call_slips'::regclass] LOOP
        SELECT pg_catalog.string_agg(pg_catalog.quote_ident(a.attname), ', ') INTO columns
        FROM pg_catalog.pg_attribute a WHERE a.attrelid = item AND a.attnum > 0 AND NOT a.attisdropped;
        EXECUTE pg_catalog.format('REVOKE INSERT (%s), UPDATE (%s) ON TABLE %s FROM PUBLIC, anon, authenticated', columns, columns, item);
        IF pg_catalog.has_any_column_privilege('authenticated', item, 'INSERT, UPDATE')
           OR pg_catalog.has_any_column_privilege('anon', item, 'INSERT, UPDATE') THEN
            RAISE EXCEPTION 'Unexpected inherited write grant on %', item;
        END IF;
    END LOOP;
END;
$grants$;

GRANT INSERT (student_id, semester_id, violation_type, location, caught_apprehended_by, date_time, remarks)
ON TABLE public.violations TO authenticated;

COMMIT;
