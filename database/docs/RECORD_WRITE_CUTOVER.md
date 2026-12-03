# Record writes and concurrent updates

`202612020001_record_write_rpcs.sql` adds version tokens, changes authenticated violation intake to derive `recorded_by` and the initial status on the server, and installs the record RPCs. The existing frontend can still insert call slips and update records during this compatibility stage. Actual changes through those legacy update paths advance the same version token. The existing history triggers still record the authenticated actor.

## Coordinated production cutover for Phases 1 and 2

1. Confirm a recoverable production backup and run the applicable TEST browser checklists before scheduling the release.
2. Apply `202612020001_record_write_rpcs.sql` if it is pending, then apply `202612030001_reliable_submissions.sql`. The Phase 2 RPCs call the Phase 1 call-slip creation RPC. Leave the legacy grants available during this compatibility stage so the currently deployed frontend can keep writing.
3. Release the frontend that uses both sets of RPCs. Verify violation recording, call-slip scheduling, a complaint with a call slip, receipt recovery, and evidence access. Allow users to reload old tabs before changing the grants.
4. Apply `202612020002_restrict_record_writes.sql` separately after the frontend and write paths are verified. It removes direct call-slip inserts and updates and direct violation updates from browser roles. Legacy violation intake retains its column-limited INSERT grant. READ and DELETE policies and established role eligibility remain in place.

For a rollback to the legacy frontend after the grant cutover, restore the reviewed legacy write grants first. Keep the history, version tokens, submission receipts, and Storage evidence. Reconcile open Phase 2 submissions through their existing operation IDs before staff re-enter them in the legacy frontend. See [Reliable record submissions](RELIABLE_SUBMISSIONS.md) for lookup and cleanup steps.

## Phase 3 extension for the coordinated release

1. Run the [semester preflight](verify_semester_management.sql). After the Phase 2 migration, apply `202612040001_semester_management.sql`, then `202612040003_semester_details.sql`. Apply these two files explicitly before the frontend release. The details migration adds an administrator-authorized, read-only RPC.
2. Release the frontend with semester-aware intake, Semester Details, and historical reporting. Verify intake, opening details and both report links, and continued access to historical cases. Allow older browser tabs to reload.
3. After the Phase 1 grant cutover, apply `202612040002_require_violation_intake_rpc.sql` to remove the remaining browser violation INSERT grant. Hold this migration until the frontend is verified. Applying pending files in filename order would remove legacy intake too early.

For frontend rollback, keep the calendar, assignments, evidence, submission receipts, and lifecycle and late-intake audit events. A Phase 2 client can still use the RPC for routine incidents in the active term. Use the Phase 3 client to submit a late-intake reason. A pre-Phase 2 client needs the reviewed legacy write grants restored before it can be served after enforcement. Reconcile pending photo drafts and use the [semester verification checklist](SEMESTER_MANAGEMENT.md) before changing any grants.

## Phase 5 performance migration

Apply `202612040004_paginate_operational_views.sql` before releasing the frontend that calls its paginated list and aggregate reporting RPCs. It uses the existing account-access, complaint-passkey, violation, semester, course, college, and call-slip definitions. When releasing with Phase 3, apply it after `202612040001_semester_management.sql` and alongside the other pre-frontend migrations. It is independent of the post-frontend violation INSERT restriction.

Keep the previous frontend available while verifying role access, report totals, and navigation across pages. The migration retains the legacy reads, so frontend rollback can leave the new functions and indexes in place. See [performance verification](OPERATIONAL_PAGINATION.md) for the TEST benchmark and signed-in checklist.

## Phase 7 account provisioning recovery

After the existing account provisioning, onboarding, roster, and email reuse migrations, apply `202612040005_provisioning_recovery.sql`. Deploy the updated `admin-user-management` Edge Function with JWT verification enabled before releasing the Phase 7 frontend. Verify the administrator handoff, cancellation, and signup protection against TEST first. Rollback should preserve the private ledger and append-only audit, including cancelled operation IDs and released email reservations. Keep the Phase 7 controls available to finish delegated requests if the rest of the frontend is rolled back. See the [account provisioning review guide](ADMIN_USER_MANAGEMENT_EDGE.md#phase-7-provisioning-review).

On 2026-12-02, both migrations were applied in CSUPAK-TEST. Hosted requests with disposable accounts verified Security Office violation intake, OSWE call-slip creation and updates, denial of direct writes, and denial for unauthorized callers. Two parallel updates to each type of record returned one confirmed write and one conflict. The call-slip retry used the newly reviewed version. The original case associations and audit attribution were verified, and the disposable accounts, students, and complaints were removed.

The maintainer reported that Phase 1 appeared to work during manual verification. Individual browser checklist results were not reported. Automated verification covered four focused JavaScript tests, including preservation of the reschedule draft during conflict review. An isolated Chrome check covered top-center toast stacking, light and dark palettes, timed and manual dismissal, persistent conflict review, and reduced motion. The production cutover remains a separate release.

## Manual verification on CSUPAK-TEST

1. As Security Office, record a disposable violation with a photo and verify it appears under the correct recorder. Confirm that the Security Office role has no status update control.
2. As OSWE, issue a disposable call slip in Interview Tracking and verify the Complaint Tracking and complaint intake entry points with separate test cases. Confirm that the correct receiver is recorded and that an existing call number cannot be issued twice for the same complaint.
3. In two browser sessions, open the same violation and save different statuses. The second session should show the current status and the attempted selection. Review the current value before also testing the explicit retry.
4. Open the same call slip in two sessions. Enter a date, time, and remarks in the first session. Change the schedule or interview status in the second session. Save in the first session and confirm that its draft remains visible, the current record is shown, and Save stays disabled until the operator acknowledges the current version.
5. Inspect the history of both records. Confirm the correct actor and one history entry per actual change. Exercise the error and conflict feedback in both themes.
