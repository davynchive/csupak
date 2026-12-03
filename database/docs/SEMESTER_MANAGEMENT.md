# Semester management and reporting

OSWE administrators can create and edit upcoming semesters and explicitly activate or close a term from Settings. Close the current term before activating another. The database rejects overlapping inclusive date ranges. Lifecycle actions use revision tokens and append-only audit events. Dates referenced by a violation or pending photo draft are protected. There is no delete action.

**View Details** is read-only for every term. It shows current violation totals and clearance counts, plus the activation and closure information available in the semester audit history. Actor names come from current profiles when available. Legacy terms can have missing activation information. Both report links select the entire semester locally without changing its lifecycle state.

The intake RPC assigns a term from the incident timestamp's Asia/Manila date. A browser-supplied semester ID cannot determine the assignment. Routine intake requires an active term covering that date. Only OSWE administrators can record new incidents in a closed term, and the recorded reason is tied to the submission ID and resulting violation in a private audit event. A photo draft admitted before closure can still finish under its original term. Browsing and follow-up on closed cases use the existing permissions.

Dashboard and Violation Management can select a term and view its entire period or one month. Current month is selected when applicable to the active term. Historical selections default to the entire term. The report, charts, and records use the same selection, and exported reports label both the term and period. Complaint reporting continues to use the complaint's reported date. When there is no active term, the most recent closed term is the default when available.

Semester labels use the stored academic year and name, for example `AY 2026–2027 · 1st Semester`. A year already present in a legacy name is shown once. If neither field contains an academic year, the stored name is displayed without an inferred year. Filters sort terms newest first by start date, identify the active option, and continue to use semester IDs.

## Preflight and cutover

1. Run [verify_semester_management.sql](verify_semester_management.sql) before applying anything. Resolve invalid or overlapping term dates, multiple active terms, any legacy inactive terms requiring lifecycle review, and outstanding photo drafts explicitly. Save the assignment counts for comparison. The diagnostic reports existing assignment mismatches and no migration reassigns them.
2. Follow the [coordinated production cutover](RECORD_WRITE_CUTOVER.md). Apply `202612040001_semester_management.sql` after `202612030001_reliable_submissions.sql`, then apply `202612040003_semester_details.sql` before publishing the Phase 3 frontend. Legacy direct intake remains available during compatibility.
3. After rollout and reload of older tabs, apply `202612040002_require_violation_intake_rpc.sql` after the Phase 1 grant cutover. Authenticated browser users must then use the semester-aware intake RPC. Verify the named constraints, single-active index, and denied direct violation INSERT. Keep all three migrations forward-only.
4. If rolling back to code that predates Phase 2, restore the reviewed legacy write grants before serving it. Preserve the semester calendar, existing assignments, receipts, and audit history. For an approved Phase 2 frontend rollback, its intake RPC still works for normal active-term incidents, but the Phase 3 UI is needed to supply a reason for late intake.

## Manual browser verification in CSUPAK-TEST

No completed signed-in browser checklist results were reported at the Phase 3 checkpoint. The TEST audit contains committed lifecycle events, which establish that lifecycle changes occurred. Browser behavior, late intake with real evidence, and signed-in report navigation still need recorded manual results for release verification.

1. As OSWE Admin, open Semester Management, create and edit an upcoming term, and try an overlapping date. Confirm that Activation is unavailable while a term is active. On a disposable calendar, confirm close and activate, including the no-active banner between the two actions. Verify that a non-admin has no Settings entry.
2. In Record Violation, check both date boundaries in Philippine time. Confirm that the term preview changes with the incident date and that a gap or upcoming term prevents submission. Check historical late intake with a reason as admin and denial as another role. Use the earlier autofill and evidence recovery workflow when recording a test case.
3. Switch between active and closed semesters on Dashboard and Violation Management, including a month with zero incidents and an entire semester. Compare summary, records, and export labels. When there is no active term, open a closed case and verify authorized follow-up. Confirm complaint report grouping by reported date remains unchanged.
4. Open View Details for upcoming, active, and closed terms. Check that the totals match the list, unavailable history is identified, and both links show the correct term without changing the active semester.

## Completed automated verification

- All three migrations were applied in CSUPAK-TEST. The checks around the initial calendar and intake cutover found one active semester, zero overlapping or invalid ranges, zero assignment exceptions, and zero pending photo drafts. Catalog verification confirmed the range constraints, single-active index, and browser violation INSERT denial.
- `scripts/test-semester-management.sql` passed in a rollback-only CSUPAK-TEST transaction with simulated authenticated claims. It exercised inclusive Manila boundaries, adjacent and overlapping terms, stale revisions, second-active denial, draft editing and closure, role restrictions, historic case updates, late-intake audit and replay, and recovery of a photo draft admitted before closure.
- Automated Chrome checks with a local mocked service exercised the historical Dashboard and Violation Management selectors, empty periods and export labels, the no-active banner and incident preview, and the administrator Settings deep link and confirmation. The manual checklist covers signed-in browser use against the TEST service, including uploading real evidence.
- The extended rollback-only TEST suite checked details and clearance counts for upcoming, active, and closed terms and denied staff access. Chrome with mocked services checked lifecycle placeholders, dark styling, and both report links. Opening either report left the active term unchanged.
- All 44 JavaScript tests passed after the details changes. The checkpoint did not rerun the completed suites.
- The read-only TEST cleanup check found no marked disposable accounts, students, semesters, violations, or evidence and no pending photo drafts. Three closed semesters with recorded audit history remained. Their lifecycle state and audit history were preserved.
