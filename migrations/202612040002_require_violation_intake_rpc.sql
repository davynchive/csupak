-- Apply only after every deployed violation intake form uses the semester-aware RPC.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.violations IN ACCESS EXCLUSIVE MODE;

DO $grants$
DECLARE columns text;
BEGIN
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'public.semesters'::regclass
        AND conname = 'semesters_disjoint_dates') OR
        to_regprocedure('public.submit_violation_record(uuid,jsonb,jsonb)') IS NULL THEN
        RAISE EXCEPTION 'Install semester-aware intake before restricting writes';
    END IF;
    SELECT string_agg(quote_ident(attname), ', ') INTO columns
    FROM pg_attribute WHERE attrelid = 'public.violations'::regclass AND attnum > 0 AND NOT attisdropped;
    REVOKE INSERT, UPDATE ON public.violations FROM PUBLIC, anon, authenticated;
    EXECUTE format('REVOKE INSERT (%s), UPDATE (%s) ON public.violations FROM PUBLIC, anon, authenticated', columns, columns);
    IF has_any_column_privilege('authenticated', 'public.violations', 'INSERT,UPDATE') OR
       has_any_column_privilege('anon', 'public.violations', 'INSERT,UPDATE') THEN
        RAISE EXCEPTION 'Unexpected inherited violation write grant';
    END IF;
END;
$grants$;
COMMIT;
