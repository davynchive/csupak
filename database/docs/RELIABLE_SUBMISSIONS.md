# Reliable record submissions

Apply `202612030001_reliable_submissions.sql` after the Phase 1 RPC migration and before releasing the Phase 2 frontend. Follow the [coordinated production cutover](RECORD_WRITE_CUTOVER.md) for when to restrict the legacy write paths. Rolling the frontend back leaves the ledger and evidence in place. Previously recorded cases do not acquire retrospective receipts.

- Complaint intake uses one transaction for the complaint, optional call slip, and receipt. The server derives attribution from the signed-in account.
- Violation intake uses the existing student ID when present and keeps the canonical student details unchanged. A new student and their violation are written in the same transaction. Photos are staged at a path reserved for the submitting account. The violation, photo metadata, and completed receipt are committed only after the server sees the correct owned Storage object.
- **Recent submissions** shows up to ten receipts for the signed-in account and the current record type. It can also retrieve the exact outstanding operation retained by that browser. Complaint receipts contain IDs, time, and outcome without revealing complaint details or extending complaint browsing permissions.
- An uncertain save retains the same operation ID. Retry with the same input, or open the receipt and acknowledge a confirmed result. The browser retains the ID and a fingerprint across reloads. Form contents are kept on the open page during a recoverable error. After a reload, an unreceived request may need to be re-entered. A staged photo draft retains the violation details on the server and may need the original file selected again.
- A pending photo can be resumed or cancelled from **Recent submissions**. Cancellation goes through Storage first when staged bytes exist. Completed evidence cannot be cancelled. If an operator loses access, an authorized project maintainer can reconcile the operation and its `submissions/<operation ID>` path before removing abandoned **pending** bytes through the Storage API. Preserve completed evidence and receipts. Deleting Storage catalog rows directly does not remove object bytes.
- All pages use the same top-center toast. With motion enabled, it slides down 30 px and fades in over 500 ms, then slides up and fades out over 350 ms when dismissed. Stack movement uses a separate wrapper. Countdown, manual dismissal, hover and focus pause, and both themes are supported. Reduced motion skips the transitions. Confirmation dialogs, conflict review, and persistent form feedback remain available.

## Verification

**Automated hosted CSUPAK-TEST.** Authenticated API checks with disposable users passed for parallel submissions and exact retries, complaint and call-slip rollback together, canonical student preservation, role and receipt isolation, and cancellation before a delayed request. Real Storage checks passed for reserved-path ownership, resumption after upload without finalization, concurrent finalization, and removal of pending evidence. The disposable accounts and test data were removed. A read-only checkpoint found no remaining marked fixtures or untracked objects under the staged evidence path.

**Automated local.** All 39 JavaScript tests in `scripts/*.test.mjs` passed. An isolated Chrome run with mocked service dependencies measured 30 px of downward movement across rendered frames at constant width. It exercised stacked movement, manual and timed dismissal, hover pause, mobile centering, dark mode, and reduced motion. Dashboard report feedback and a My Account update used the shared toast, including dismissal above the open My Account dialog.

**Manual.** No completed Phase 2 end-to-end TEST browser results were recorded at this checkpoint. Use the checklist below before the coordinated production cutover.

## Focused browser checks in CSUPAK-TEST

1. Open Record Violation as Security Office, use Student ID Lookup on a disposable existing student, and save. Verify the existing record is linked and its canonical details are unchanged. Check the receipt and the recorded actor.
2. Start a photo submission using a disposable student. Interrupt the connection during the upload or immediately afterward. Reconnect, open **Recent submissions**, and resume. Re-select the original file if requested. Verify one violation and one accessible photo. Repeat with a second draft and use **Cancel draft**. Verify it does not produce a violation or remaining photo.
3. As OSWE Staff, submit a complaint with a call slip. Interrupt the save response and check **Recent submissions** before retrying. Verify one complaint and one call slip, and verify that another staff account cannot see the submitter's receipt.
4. Check that the form remains filled after a recoverable error, repeated clicks during a request are disabled, and both themes display the shared toast and cancellation confirmation legibly.
