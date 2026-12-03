# Record writes and concurrent updates

`202612020001_record_write_rpcs.sql` adds version tokens, changes authenticated violation intake to derive `recorded_by` and the initial status on the server, and installs the record RPCs. The existing frontend can still insert call slips and update records during this compatibility stage. Actual changes through those legacy update paths advance the same version token. The existing history triggers still record the authenticated actor.

After deploying the new frontend and allowing old browser tabs to reload, apply `202612020002_restrict_record_writes.sql`. It removes direct call-slip inserts and updates and direct violation updates from browser roles. Normal violation intake retains its column-limited INSERT grant. READ and DELETE policies and established role eligibility remain in place. For a frontend rollback after this stage, restore the reviewed legacy write grants before serving the old frontend; preserve the history records and version tokens.

On 2026-12-02, both migrations were applied in CSUPAK-TEST. Hosted requests with disposable accounts verified Security Office violation intake, OSWE call-slip creation and updates, denial of direct writes, and denial for unauthorized callers. Two parallel updates to each type of record returned one confirmed write and one conflict. The call-slip retry used the newly reviewed version. The original case associations and audit attribution were verified, and the disposable accounts, students, and complaints were removed.

The maintainer reported that Phase 1 appeared to work during manual verification. Individual browser checklist results were not reported. Automated verification covered four focused JavaScript tests, including preservation of the reschedule draft during conflict review. An isolated Chrome check covered top-center toast stacking, light and dark palettes, timed and manual dismissal, persistent conflict review, and reduced motion. The production cutover remains a separate release.

## Manual verification on CSUPAK-TEST

1. As Security Office, record a disposable violation with a photo and verify it appears under the correct recorder. Confirm that the Security Office role has no status update control.
2. As OSWE, issue a disposable call slip in Interview Tracking and verify the Complaint Tracking and complaint intake entry points with separate test cases. Confirm that the correct receiver is recorded and that an existing call number cannot be issued twice for the same complaint.
3. In two browser sessions, open the same violation and save different statuses. The second session should show the current status and the attempted selection. Review the current value before also testing the explicit retry.
4. Open the same call slip in two sessions. Enter a date, time, and remarks in the first session. Change the schedule or interview status in the second session. Save in the first session and confirm that its draft remains visible, the current record is shown, and Save stays disabled until the operator acknowledges the current version.
5. Inspect the history of both records. Confirm the correct actor and one history entry per actual change. Exercise the error and conflict feedback in both themes.
