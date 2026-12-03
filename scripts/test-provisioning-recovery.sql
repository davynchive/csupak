-- CSUPAK-TEST only. Synthetic identities and ledger changes roll back.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $test$
DECLARE
    original uuid := gen_random_uuid();
    reviewer uuid := gen_random_uuid();
    contender uuid := gen_random_uuid();
    staff uuid := gen_random_uuid();
    reserved_op uuid := gen_random_uuid();
    recovery_op uuid := gen_random_uuid();
    conflict_op uuid := gen_random_uuid();
    new_op uuid := gen_random_uuid();
    email_one text := reserved_op || '@example.invalid';
    email_two text := recovery_op || '@example.invalid';
    email_three text := conflict_op || '@example.invalid';
    target uuid;
    conflict_target uuid;
    result jsonb;
    prior_total bigint;
BEGIN
    INSERT INTO auth.users(id,aud,role,email)
    SELECT id,'authenticated','authenticated',id || '@example.invalid'
    FROM unnest(ARRAY[original,reviewer,contender,staff]) u(id);
    INSERT INTO public.profiles(id,full_name,role,is_active) VALUES
        (original,'Recovery fixture original','oswe_admin',true),(reviewer,'Recovery fixture reviewer','oswe_admin',true),
        (contender,'Recovery fixture contender','oswe_admin',true),(staff,'Recovery fixture staff','oswe_staff',true);
    PERFORM set_config('role','authenticated',true);
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',original,'role','authenticated','is_anonymous',false)::text,true);
    prior_total := (public.admin_list_pending_provisioning()->>'total')::bigint;
    PERFORM public.admin_reserve_account_provisioning(reserved_op,email_one,'Reserved person','oswe_staff');
    result := public.admin_reserve_account_provisioning(recovery_op,email_two,'Recovered person','security_office');
    target := (result->>'targetUserId')::uuid;
    PERFORM public.admin_claim_provisioning_step(recovery_op,'auth');
    result := public.admin_reserve_account_provisioning(conflict_op,email_three,'Conflicting person','oswe_staff');
    conflict_target := (result->>'targetUserId')::uuid;
    PERFORM public.admin_claim_provisioning_step(conflict_op,'auth');

    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated','is_anonymous',false)::text,true);
    BEGIN
        PERFORM public.admin_list_pending_provisioning();
        RAISE EXCEPTION 'Staff saw the pending queue';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.admin_review_pending_provisioning(reserved_op,'cancel');
        RAISE EXCEPTION 'Staff cancelled an account request';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated','is_anonymous',false)::text,true);
    IF (public.admin_list_pending_provisioning()->>'total')::bigint <> prior_total+3 THEN
        RAISE EXCEPTION 'The reviewing administrator did not see the cross-administrator queue';
    END IF;
    IF (public.admin_review_pending_provisioning(recovery_op,'verify')->>'outcome') <> 'auth_not_found' OR
       (public.admin_review_pending_provisioning(recovery_op,'cancel')->>'outcome') <> 'cancellation_blocked' OR
       (public.admin_review_pending_provisioning(recovery_op,'recover')->>'outcome') <> 'recovery_busy' THEN
        RAISE EXCEPTION 'Uncertain or in-flight Auth was treated as cancellable or immediately recoverable';
    END IF;
    BEGIN
        PERFORM public.admin_reserve_account_provisioning(gen_random_uuid(),email_two,'Unrelated person','oswe_staff');
        RAISE EXCEPTION 'Uncertain email reservation was released';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    IF (public.admin_review_pending_provisioning(reserved_op,'cancel')->>'outcome') <> 'cancelled' OR
       (public.admin_review_pending_provisioning(reserved_op,'cancel')->>'outcome') <> 'cancelled' THEN
        RAISE EXCEPTION 'Cancellation or its replay failed';
    END IF;
    PERFORM public.admin_reserve_account_provisioning(new_op,email_one,'Different person','oswe_staff');
    BEGIN
        PERFORM public.admin_claim_provisioning_step(reserved_op,'auth');
        RAISE EXCEPTION 'Cancelled operation was revived';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    PERFORM set_config('role','none',true);
    INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data)
    VALUES (target,'authenticated','authenticated',email_two,jsonb_build_object('csupak_provisioning_operation_id',recovery_op::text)),
        (conflict_target,'authenticated','authenticated',email_three,jsonb_build_object('csupak_provisioning_operation_id',new_op::text));
    INSERT INTO public.profiles(id,full_name,role,is_active)
    VALUES (conflict_target,'Unrelated existing profile','oswe_staff',false);
    UPDATE csupak_private.account_provisioning SET created_at=clock_timestamp()-interval '2 minutes',
        updated_at=clock_timestamp()-interval '2 minutes' WHERE operation_id=recovery_op;
    PERFORM set_config('role','authenticated',true);
    IF (public.admin_review_pending_provisioning(conflict_op,'verify')->>'outcome') <> 'auth_conflict' OR
       (public.admin_review_pending_provisioning(conflict_op,'recover')->>'outcome') <> 'auth_conflict' THEN
        RAISE EXCEPTION 'Unrelated identity was accepted';
    END IF;
    IF (public.admin_review_pending_provisioning(recovery_op,'verify')->>'outcome') <> 'auth_matched' OR
       (public.admin_review_pending_provisioning(recovery_op,'recover')->>'outcome') <> 'recovery_ready' THEN
        RAISE EXCEPTION 'Matching Auth handoff failed';
    END IF;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',contender,'role','authenticated','is_anonymous',false)::text,true);
    IF (public.admin_review_pending_provisioning(recovery_op,'recover')->>'outcome') <> 'recovery_busy' THEN
        RAISE EXCEPTION 'Competing recovery ignored the lease';
    END IF;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',original,'role','authenticated','is_anonymous',false)::text,true);
    BEGIN
        PERFORM public.admin_claim_provisioning_step(recovery_op,'auth');
        RAISE EXCEPTION 'Original administrator bypassed the handoff';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated','is_anonymous',false)::text,true);
    IF (public.admin_claim_provisioning_step(recovery_op,'auth')->>'targetUserId')::uuid IS DISTINCT FROM target THEN
        RAISE EXCEPTION 'Recovery did not retain the reserved target';
    END IF;
    PERFORM set_config('role','service_role',true);
    IF public.reconcile_provisioned_auth_account(recovery_op) <> 'profile_ready' THEN
        RAISE EXCEPTION 'The original Auth identity was not reconciled';
    END IF;
    PERFORM set_config('role','authenticated',true);
    IF NOT EXISTS (SELECT FROM jsonb_array_elements(public.admin_list_users_with_onboarding(email_two)->'users') u
                   WHERE u->>'setupOperationId'=recovery_op::text) THEN
        RAISE EXCEPTION 'The delegated administrator cannot resume setup email from the roster';
    END IF;

    PERFORM set_config('role','none',true);
    IF NOT EXISTS (SELECT FROM public.profiles WHERE id=target AND NOT is_active AND role='security_office' AND full_name='Recovered person')
       OR NOT EXISTS (SELECT FROM public.profiles WHERE id=conflict_target AND NOT is_active AND full_name='Unrelated existing profile')
       OR NOT EXISTS (SELECT FROM auth.users WHERE id=conflict_target AND lower(email)=email_three) THEN
        RAISE EXCEPTION 'Profile reconciliation or unrelated identity preservation failed';
    END IF;
    IF (SELECT count(*) FROM csupak_private.provisioning_review_history
        WHERE operation_id=reserved_op AND event='cancel' AND outcome='cancelled') <> 1
       OR NOT EXISTS (SELECT FROM csupak_private.provisioning_review_history
           WHERE operation_id=recovery_op AND actor_id=reviewer AND previous_controller=original AND event='recover' AND outcome='recovery_ready') THEN
        RAISE EXCEPTION 'Recovery or cancellation audit entries did not reconcile';
    END IF;
    BEGIN
        DELETE FROM csupak_private.provisioning_review_history WHERE operation_id=recovery_op;
        RAISE EXCEPTION 'Provisioning audit was mutable';
    EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
    END;
END;
$test$;
SELECT 'Cross-administrator review, safe cancellation, Auth reconciliation, lease and audit checks passed' AS result;
ROLLBACK;
