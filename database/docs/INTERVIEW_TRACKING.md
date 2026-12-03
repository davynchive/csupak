# Complaint and Interview Tracking

Interview Tracking searches the existing authorized involved-name summary and call-slip fields. Complaints without a first call are included. Needs First Call includes cases missing call number 1. Upcoming and Overdue use the latest call and its explicit date and time in Asia/Manila. A completed interview or a recorded no-show is shown as an outcome. An undated call does not acquire a due date. These queues do not change complaint or interview statuses.

The link from Complaint Details opens Interview Tracking for that complaint. Administrators can follow the reverse link, and Complaint Tracking opens details only after its existing passkey check succeeds. No new database permissions or migrations were needed. Existing scheduling, audit history and revision checks still apply.

## Verification

- **Automated.** All 48 JavaScript tests and whitespace checks passed. Chrome with mocked services covered the no-call name search, all three queues, dark styling, both navigation directions, and the passkey gate. Rollback-only SQL on CSUPAK-TEST verified that authorized staff receive the involved name for a complaint without a call slip, Security Office cannot read interview summaries, and complaint details require the application’s existing administrator and passkey checks.
- **Manual.** A signed-in browser walkthrough against TEST was not reported. Before release, check a case without a first call as OSWE Staff, the three queues around a scheduled time, and both navigation directions as an administrator. Review a call slip's history after a normal schedule or status update.
- The checkpoint found no remaining accounts or complaints marked by the rollback-only TEST fixtures.
