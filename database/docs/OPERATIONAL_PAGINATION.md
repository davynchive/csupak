# Performance of operational views

Dashboard now requests one period summary with aggregate totals, college and violation-type breakdowns, and up to five recent records. Its export uses the same complete aggregate. Complaint Tracking requests 25 filtered complaints at a time and uses a separate aggregate for the selected month and its export. Interview Tracking requests 10 matching complaint groups at a time, with each group's existing call slips, and shows totals across the full filtered result. Searches are debounced by 300 ms, and request counters keep obsolete responses from replacing current results.

The migration keeps the legacy RPCs available. Apply `202612040004_paginate_operational_views.sql` before releasing the new frontend. The new role and passkey checks match the existing boundaries. The dashboard RPC uses caller RLS. The interview RPC uses the existing case/call relationship and the existing call-number index. The two added indexes cover semester and incident-date reads, and complaint reported-date ranges and sort order. Literal substring searches remain case-insensitive without a new search index.

## Measurements

The initial TEST inspection found one violation and no complaints or call slips, so it could not establish real workload latency. A rollback-only test seeded 620 synthetic complaints, 310 calls, and 621 violations. These are representative uncompressed database JSON byte counts. They exclude HTTP framing, compression, browser time, and network latency. The old complaint payload figure also excludes its two report-source payloads.

| View | Previous requests for fixture | New requests | Previous JSON bytes | New JSON bytes |
| --- | ---: | ---: | ---: | ---: |
| Dashboard | 2 | 1 | 341,020 | 1,327 |
| Complaint list and report | 6 | 2 | 620,456 | 25,723 |
| Interview Tracking | 3 | 1 | 165,066 | 5,454 |

Request counts refer to record and report loads after account and calendar initialization. If an active term contains a legacy violation outside its configured range and that month is the current month, the initial Dashboard can make a second period request after detecting it.

## Verification

- `scripts/test-operational-pagination.sql` passed in CSUPAK-TEST. It measured payloads and checked page boundaries, search outside the first page, queue totals, Manila month boundaries, full-period totals, RLS and complaint passkey requirements. Fixtures and the generated passkey were rolled back.
- Chrome with mocked services checked bounded initial loads, page navigation, out-of-order responses, complete Dashboard and complaint exports, and the passkey-gated complaint link. All 46 JavaScript tests and whitespace checks passed.
- The checkpoint found no remaining marked benchmark fixtures and confirmed both indexes were present on TEST.
- Signed-in browser verification against TEST remains pending. With authorized TEST fixtures, compare list totals and exports across several pages and semesters, exercise the three interview queues, and verify complaint access before and after the passkey check.
