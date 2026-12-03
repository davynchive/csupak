BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE csupak_private.account_provisioning
    ADD COLUMN recovery_actor_id uuid,
    ADD COLUMN recovery_claimed_at timestamptz,
    ADD COLUMN cancelled_at timestamptz,
    DROP CONSTRAINT provisioning_email_release_requires_completion,
    ADD CONSTRAINT provisioning_email_release_requires_resolution CHECK (
        email_released_at IS NULL
        OR (onboarding_completed_at IS NOT NULL AND email_released_at >= onboarding_completed_at)
        OR (cancelled_at IS NOT NULL AND email_released_at = cancelled_at)
    ),
    ADD CONSTRAINT provisioning_cancellation_is_unclaimed CHECK (
        cancelled_at IS NULL OR (provisioning_state = 'reserved' AND email_released_at IS NOT NULL
            AND email_released_at = cancelled_at AND cancelled_at >= created_at)
    ),
    ADD CONSTRAINT provisioning_recovery_claim_consistency CHECK (
        (recovery_actor_id IS NULL) = (recovery_claimed_at IS NULL)
    );

CREATE TABLE csupak_private.provisioning_review_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    operation_id uuid NOT NULL REFERENCES csupak_private.account_provisioning(operation_id),
    actor_id uuid NOT NULL,
    previous_controller uuid NOT NULL,
    event text NOT NULL CHECK (event IN ('verify','recover','cancel')),
    outcome text NOT NULL,
    happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE csupak_private.provisioning_review_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON csupak_private.provisioning_review_history FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER provisioning_review_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
ON csupak_private.provisioning_review_history FOR EACH STATEMENT
EXECUTE FUNCTION csupak_private.reject_admin_account_audit_mutation();

CREATE FUNCTION public.admin_list_pending_provisioning(p_cursor uuid DEFAULT NULL, p_limit integer DEFAULT 20)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET row_security = off AS $fn$
BEGIN
    IF public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501';
    END IF;
    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'Invalid page limit' USING ERRCODE='22023';
    END IF;
    RETURN (WITH outstanding AS (
        SELECT p.operation_id, p.full_name, p.email, p.requested_role, p.provisioning_state
        FROM csupak_private.account_provisioning p
        WHERE p.cancelled_at IS NULL AND p.provisioning_state IN ('reserved','auth_outcome_unknown')
    ), candidates AS (
        SELECT * FROM outstanding WHERE p_cursor IS NULL OR operation_id > p_cursor ORDER BY operation_id LIMIT p_limit+1
    ), page AS (
        SELECT * FROM candidates ORDER BY operation_id LIMIT p_limit
    )
    SELECT jsonb_build_object('requests',coalesce(jsonb_agg(jsonb_build_object(
        'operationId',operation_id,'fullName',full_name,'email',email,'role',requested_role,'canCancel',provisioning_state='reserved')
        ORDER BY operation_id),'[]'::jsonb),
        'total',(SELECT count(*) FROM outstanding),
        'nextCursor',CASE WHEN (SELECT count(*) FROM candidates)>p_limit
            THEN (SELECT operation_id FROM page ORDER BY operation_id DESC LIMIT 1) END) FROM page);
END;
$fn$;

CREATE FUNCTION public.admin_review_pending_provisioning(p_operation_id uuid, p_action text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
SET row_security = off SET lock_timeout = '5s' AS $fn$
DECLARE
    actor uuid := auth.uid();
    reservation csupak_private.account_provisioning%ROWTYPE;
    controller uuid;
    evidence text;
    outcome text;
    checked_at timestamptz;
BEGIN
    IF actor IS NULL OR public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501';
    END IF;
    IF p_operation_id IS NULL OR p_action IS NULL OR p_action NOT IN ('verify','recover','cancel') THEN
        RAISE EXCEPTION 'Invalid review parameters' USING ERRCODE='22023';
    END IF;
    PERFORM csupak_private.lock_provisioning_step();
    IF public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501';
    END IF;
    SELECT * INTO reservation FROM csupak_private.account_provisioning WHERE operation_id=p_operation_id;
    IF NOT FOUND OR reservation.provisioning_state='profile_ready' THEN
        RETURN jsonb_build_object('operationId',p_operation_id,'outcome','unavailable');
    END IF;
    IF reservation.cancelled_at IS NOT NULL THEN
        RETURN jsonb_build_object('operationId',p_operation_id,'outcome','cancelled');
    END IF;
    controller := coalesce(reservation.recovery_actor_id,reservation.actor_id);
    checked_at := clock_timestamp();

    IF EXISTS (SELECT FROM public.profiles p WHERE p.id=reservation.target_user_id)
       OR EXISTS (SELECT FROM auth.users u WHERE u.id<>reservation.target_user_id AND
           (lower(btrim(u.email))=reservation.email OR lower(btrim(u.email_change))=reservation.email))
       OR EXISTS (SELECT FROM auth.identities i WHERE i.user_id<>reservation.target_user_id AND lower(btrim(i.email))=reservation.email) THEN
        evidence := 'auth_conflict';
    ELSIF EXISTS (SELECT FROM csupak_private.provisioning_auth_identity(reservation.target_user_id,reservation.email,p_operation_id)) THEN
        evidence := 'auth_matched';
    ELSIF EXISTS (SELECT FROM auth.users u WHERE u.id=reservation.target_user_id)
       OR EXISTS (SELECT FROM auth.identities i WHERE i.user_id=reservation.target_user_id) THEN
        evidence := 'auth_conflict';
    ELSE
        evidence := 'auth_not_found';
    END IF;

    IF p_action = 'verify' THEN
        outcome := evidence;
    ELSIF evidence='auth_conflict' THEN
        outcome := evidence;
    ELSIF actor <> controller AND checked_at < reservation.recovery_claimed_at + interval '60 seconds' THEN
        outcome := 'recovery_busy';
    ELSIF p_action='cancel' THEN
        IF reservation.provisioning_state <> 'reserved' OR evidence <> 'auth_not_found' THEN
            outcome := 'cancellation_blocked';
        ELSE
            UPDATE csupak_private.account_provisioning SET cancelled_at=checked_at,
                email_released_at=checked_at, updated_at=greatest(updated_at,checked_at)
            WHERE operation_id=p_operation_id;
            outcome := 'cancelled';
        END IF;
    ELSIF (actor <> controller AND reservation.provisioning_state='auth_outcome_unknown'
            AND checked_at < reservation.updated_at + interval '60 seconds') THEN
        outcome := 'recovery_busy';
    ELSE
        UPDATE csupak_private.account_provisioning SET recovery_actor_id=actor,recovery_claimed_at=checked_at
        WHERE operation_id=p_operation_id;
        outcome := 'recovery_ready';
    END IF;

    INSERT INTO csupak_private.provisioning_review_history(operation_id,actor_id,previous_controller,event,outcome)
    VALUES(p_operation_id,actor,controller,p_action,outcome);
    IF outcome='recovery_ready' THEN
        RETURN jsonb_build_object('operationId',p_operation_id,'outcome',outcome,'email',reservation.email,
            'fullName',reservation.full_name,'role',reservation.requested_role);
    END IF;
    RETURN jsonb_build_object('operationId',p_operation_id,'outcome',outcome);
END;
$fn$;

REVOKE ALL ON FUNCTION public.admin_list_pending_provisioning(uuid,integer),public.admin_review_pending_provisioning(uuid,text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_pending_provisioning(uuid,integer),public.admin_review_pending_provisioning(uuid,text)
TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_reserve_account_provisioning(
    p_operation_id uuid,
    p_email text,
    p_full_name text,
    p_role text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
SET lock_timeout = '5s'
AS $reserve_provisioning$
DECLARE
    actor uuid := auth.uid();
    normalized_email text;
    normalized_name text;
    reservation csupak_private.account_provisioning%ROWTYPE;
BEGIN
    IF actor IS NULL OR public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
    END IF;

    normalized_email := pg_catalog.lower(pg_catalog.btrim(p_email));
    normalized_name := pg_catalog.btrim(p_full_name);
    IF p_operation_id IS NULL OR p_operation_id = '00000000-0000-0000-0000-000000000000'::uuid
       OR normalized_email IS NULL OR pg_catalog.char_length(normalized_email) > 254
       OR normalized_email !~ '^[^[:space:][:cntrl:]@]+@[^[:space:][:cntrl:]@]+[.][^[:space:][:cntrl:]@]+$'
       OR normalized_name IS NULL OR pg_catalog.char_length(normalized_name) NOT BETWEEN 2 AND 100
       OR p_role IS NULL OR p_role NOT IN ('oswe_staff', 'security_office')
    THEN
        RAISE EXCEPTION 'Invalid account provisioning parameters' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Account changes require READ COMMITTED isolation' USING ERRCODE = '0A000';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(7310, 733);
    IF public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
    END IF;

    SELECT p.* INTO reservation
    FROM csupak_private.account_provisioning AS p WHERE p.operation_id = p_operation_id;
    IF FOUND THEN
        IF reservation.cancelled_at IS NOT NULL THEN
            RAISE EXCEPTION 'Provisioning request cancelled' USING ERRCODE = '55000';
        END IF;
        IF coalesce(reservation.recovery_actor_id,reservation.actor_id) IS DISTINCT FROM actor OR reservation.email IS DISTINCT FROM normalized_email
           OR reservation.full_name IS DISTINCT FROM normalized_name OR reservation.requested_role IS DISTINCT FROM p_role
        THEN
            RAISE EXCEPTION 'Operation UUID has already been used for a different request' USING ERRCODE = '22023';
        END IF;
    ELSE
        IF EXISTS (SELECT 1 FROM csupak_private.admin_account_audit AS a WHERE a.operation_id = p_operation_id)
           OR EXISTS (SELECT 1 FROM csupak_private.admin_user_name_audit AS a WHERE a.operation_id = p_operation_id)
        THEN
            RAISE EXCEPTION 'Operation UUID has already been used for a different request' USING ERRCODE = '22023';
        END IF;

        -- Check current and pending Auth addresses and identity emails before
        -- releasing a completed reservation or reserving a new address.
        IF EXISTS (
            SELECT 1 FROM auth.users AS u
            WHERE pg_catalog.lower(pg_catalog.btrim(u.email)) = normalized_email
               OR pg_catalog.lower(pg_catalog.btrim(u.email_change)) = normalized_email
        ) OR EXISTS (
            SELECT 1 FROM auth.identities AS i
            WHERE pg_catalog.lower(pg_catalog.btrim(i.email)) = normalized_email
        ) THEN
            -- Preserve the conflict response understood by the deployed Edge Function.
            RAISE EXCEPTION 'Email already has a provisioning reservation' USING ERRCODE = '22023';
        END IF;

        -- Preserve the original email, actor, target, and operation ID for replay.
        -- Unfinished requests retain their reservation, including uncertain Auth outcomes.
        UPDATE csupak_private.account_provisioning AS p
        SET email_released_at = GREATEST(p.onboarding_completed_at, pg_catalog.clock_timestamp())
        WHERE p.email = normalized_email AND p.email_released_at IS NULL
          AND p.onboarding_completed_at IS NOT NULL;

        INSERT INTO csupak_private.account_provisioning (operation_id, actor_id, email, full_name, requested_role)
        VALUES (p_operation_id, actor, normalized_email, normalized_name, p_role)
        ON CONFLICT (email) WHERE email_released_at IS NULL DO NOTHING
        RETURNING * INTO reservation;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Email already has a provisioning reservation' USING ERRCODE = '22023';
        END IF;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'operationId', reservation.operation_id, 'targetUserId', reservation.target_user_id,
        'provisioningState', reservation.provisioning_state, 'emailState', reservation.email_state
    );
END;
$reserve_provisioning$;

CREATE OR REPLACE FUNCTION public.admin_claim_provisioning_step(
    p_operation_id uuid, p_step text, p_resend boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
SET lock_timeout = '5s'
AS $claim_step$
DECLARE
    actor uuid := auth.uid();
    reservation csupak_private.account_provisioning%ROWTYPE;
    claimed_at timestamptz;
BEGIN
    IF actor IS NULL OR public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
    END IF;
    IF p_step IS NULL OR p_step NOT IN ('auth', 'email') OR p_resend IS NULL
       OR (p_step = 'auth' AND p_resend) THEN
        RAISE EXCEPTION 'Invalid provisioning step' USING ERRCODE = '22023';
    END IF;

    PERFORM csupak_private.lock_provisioning_step();
    IF public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
    END IF;

    SELECT p.* INTO reservation FROM csupak_private.account_provisioning AS p
    WHERE p.operation_id = p_operation_id AND p.cancelled_at IS NULL
        AND (coalesce(p.recovery_actor_id,p.actor_id)=actor
            OR (p_step='email' AND p_resend AND p.actor_id=actor));
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Provisioning reservation unavailable' USING ERRCODE = '42501';
    END IF;
    claimed_at := pg_catalog.clock_timestamp();

    IF p_step = 'auth' THEN
        IF reservation.provisioning_state = 'profile_ready' THEN
            RETURN pg_catalog.jsonb_build_object('outcome', 'profile_ready');
        END IF;
        IF reservation.provisioning_state = 'auth_outcome_unknown'
           AND claimed_at < reservation.updated_at + interval '60 seconds' THEN
            RETURN pg_catalog.jsonb_build_object('outcome', 'auth_outcome_unknown');
        END IF;

        UPDATE csupak_private.account_provisioning AS p
        SET provisioning_state = 'auth_outcome_unknown', updated_at = GREATEST(p.updated_at, claimed_at)
        WHERE p.operation_id = p_operation_id;
        RETURN pg_catalog.jsonb_build_object('outcome', 'claimed',
            'targetUserId', reservation.target_user_id, 'email', reservation.email);
    END IF;

    IF reservation.onboarding_completed_at IS NOT NULL THEN
        RETURN pg_catalog.jsonb_build_object('outcome', 'onboarding_complete');
    END IF;
    IF reservation.provisioning_state <> 'profile_ready' OR NOT EXISTS (
        SELECT 1 FROM public.profiles AS p WHERE p.id = reservation.target_user_id AND NOT p.is_active
    ) OR NOT EXISTS (
        SELECT 1 FROM csupak_private.provisioning_auth_identity(
            reservation.target_user_id, reservation.email, reservation.operation_id
        )
    ) THEN
        RAISE EXCEPTION 'Provisioned account is not ready for setup email' USING ERRCODE = '55000';
    END IF;
    IF reservation.email_attempt_id IS NOT NULL AND NOT p_resend THEN
        RETURN pg_catalog.jsonb_build_object('outcome', reservation.email_state);
    END IF;
    IF claimed_at < reservation.email_attempted_at + interval '60 seconds' THEN
        RETURN pg_catalog.jsonb_build_object('outcome', 'email_cooldown');
    END IF;

    UPDATE csupak_private.account_provisioning AS p
    SET email_state = 'outcome_unknown', email_attempt_id = pg_catalog.gen_random_uuid(),
        email_attempted_at = GREATEST(reservation.profile_ready_at, claimed_at),
        updated_at = GREATEST(p.updated_at, claimed_at)
    WHERE p.operation_id = p_operation_id
    RETURNING p.email_attempt_id INTO reservation.email_attempt_id;
    RETURN pg_catalog.jsonb_build_object('outcome', 'claimed', 'attemptId', reservation.email_attempt_id,
        'targetUserId', reservation.target_user_id, 'email', reservation.email);
END;
$claim_step$;

CREATE OR REPLACE FUNCTION public.admin_list_my_interrupted_provisioning(p_cursor uuid DEFAULT NULL, p_limit integer DEFAULT 20)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $interrupted$
DECLARE
    actor uuid := auth.uid();
    result jsonb;
BEGIN
    IF actor IS NULL OR public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
    END IF;
    IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
        RAISE EXCEPTION 'Page limit must be between 1 and 100' USING ERRCODE = '22023';
    END IF;

    WITH candidates AS MATERIALIZED (
        SELECT p.operation_id, p.full_name, p.email, p.requested_role
        FROM csupak_private.account_provisioning AS p
        WHERE p.actor_id = actor AND p.cancelled_at IS NULL AND p.provisioning_state IN ('reserved', 'auth_outcome_unknown')
          AND (p_cursor IS NULL OR p.operation_id > p_cursor)
        ORDER BY p.operation_id LIMIT p_limit + 1
    ), page AS (
        SELECT * FROM candidates ORDER BY operation_id LIMIT p_limit
    )
    SELECT pg_catalog.jsonb_build_object(
        'requests', COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'operationId', p.operation_id, 'fullName', p.full_name, 'email', p.email, 'role', p.requested_role
        ) ORDER BY p.operation_id), '[]'::jsonb),
        'nextCursor', CASE WHEN (SELECT pg_catalog.count(*) FROM candidates) > p_limit
            THEN (SELECT last_row.operation_id FROM page AS last_row ORDER BY last_row.operation_id DESC LIMIT 1) END
    ) INTO result FROM page AS p;
    RETURN result;
END;
$interrupted$;

CREATE OR REPLACE FUNCTION public.admin_list_users_with_onboarding(
    p_search text DEFAULT NULL, p_role text DEFAULT NULL, p_is_active boolean DEFAULT NULL,
    p_cursor uuid DEFAULT NULL, p_limit integer DEFAULT 20
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $roster$
DECLARE
    actor uuid := auth.uid();
    roster jsonb;
    users jsonb;
BEGIN
    IF actor IS NULL OR public.get_my_role() IS DISTINCT FROM 'oswe_admin' THEN
        RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
    END IF;
    roster := public.admin_list_users(p_search, p_role, p_is_active, p_cursor, p_limit);
    SELECT COALESCE(pg_catalog.jsonb_agg(entry.user_data || pg_catalog.jsonb_build_object(
        'accountState', CASE
            WHEN entry.user_data -> 'isActive' = 'true'::jsonb THEN 'active'
            WHEN setup.operation_id IS NULL THEN 'deactivated'
            WHEN setup.onboarding_completed_at IS NULL THEN 'setup_pending'
            WHEN setup.was_activated THEN 'deactivated'
            ELSE 'awaiting_activation'
        END,
        'setupOperationId', CASE WHEN actor IN (setup.actor_id, setup.recovery_actor_id) AND setup.onboarding_completed_at IS NULL AND entry.user_data -> 'isActive' = 'false'::jsonb THEN setup.operation_id END,
        'setupEmailState', CASE WHEN actor IN (setup.actor_id, setup.recovery_actor_id) AND setup.onboarding_completed_at IS NULL AND entry.user_data -> 'isActive' = 'false'::jsonb THEN setup.email_state END
    ) ORDER BY entry.ordinal), '[]'::jsonb) INTO users
    FROM pg_catalog.jsonb_array_elements(roster -> 'users') WITH ORDINALITY AS entry(user_data, ordinal)
    LEFT JOIN LATERAL (
        SELECT p.operation_id, p.actor_id, p.recovery_actor_id, p.onboarding_completed_at, p.email_state,
               EXISTS (SELECT 1 FROM csupak_private.admin_account_audit AS a
                       WHERE a.target_id = p.target_user_id AND a.action = 'set_status'
                         AND a.outcome = 'applied' AND a.resulting_is_active) AS was_activated
        FROM csupak_private.account_provisioning AS p
        WHERE p.target_user_id = (entry.user_data ->> 'id')::uuid AND p.provisioning_state = 'profile_ready'
    ) AS setup ON true;

    RETURN pg_catalog.jsonb_build_object('users', users, 'nextCursor', roster -> 'nextCursor');
END;
$roster$;

COMMIT;
