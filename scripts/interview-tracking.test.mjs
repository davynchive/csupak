import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../js/interview-tracking.js", import.meta.url), "utf8");
const interviews = runInNewContext(source + "\ninterviewTracking", { Date, URLSearchParams });
const group = (complaintId, involvedName, ...calls) => ({ complaintId, involvedName, calls });
const scheduled = (id, call_number, scheduled_date, scheduled_time, interview_status = null) =>
    ({ id, call_number, scheduled_date, scheduled_time, interview_status });
const now = Date.parse("2026-12-03T16:30:00Z");
const ids = result => Array.from(result, item => item.complaintId);

test("finds cases with no slips by authorized involved name or complaint number", () => {
    const groups = [group("13", "Ari Reyes"), group("19", "Rin Santos")];
    assert.deepEqual(ids(interviews.filterGroups(groups, { query: " REYES " })), ["13"]);
    assert.deepEqual(ids(interviews.filterGroups(groups, { query: "19" })), ["19"]);
    assert.deepEqual(ids(interviews.filterGroups(groups, { query: "Santos", linked: "13" })), []);
    assert.deepEqual(ids(interviews.filterGroups(groups, { query: "Reyes", workflow: "first", status: "Pending" })), ["13"]);
});

test("retains call-level search and finds a missing first call when later calls already exist", () => {
    const second = { id: 2, call_number: 2, student_name: "Ari Reyes", remarks: "Orientation" };
    const cases = [group("31", "Case name", { id: 1, call_number: 1 }, second), group("33", "Other", second)];
    const result = interviews.filterGroups(cases, { query: "orientation", callNumber: "2" });
    assert.deepEqual(ids(result), ["33", "31"]);
    assert.deepEqual(Array.from(result[1].calls, call => call.id), [2]);
    assert.deepEqual(ids(interviews.filterGroups(cases, { workflow: "first" })), ["33"]);
});

test("uses the latest call and the Philippine date when queuing upcoming and overdue interviews", () => {
    const groups = [
        group("1", "Future", scheduled(1, 1, "2026-12-03", "23:00"),
            scheduled(2, 2, "2026-12-04", "00:45:00", "Reschedule")),
        group("2", "Past", scheduled(3, 1, "2026-12-04", "00:29")),
        group("3", "Completed", scheduled(4, 1, "2026-12-04", "00:10"),
            scheduled(5, 2, "2026-12-04", "00:15", "Show")),
        group("4", "Outcome recorded", scheduled(6, 1, "2026-12-04", "00:15", "No Show")),
        group("5", "Unscheduled", scheduled(7, 1, "2026-12-04", null, "Reschedule")),
    ];
    assert.deepEqual(ids(interviews.filterGroups(groups, { workflow: "upcoming" }, now)), ["1"]);
    assert.deepEqual(ids(interviews.filterGroups(groups, { workflow: "overdue" }, now)), ["2"]);
    assert.equal(interviews.callState(groups[2].calls[1], now), "complete");
    assert.equal(interviews.callState(groups[3].calls[0], now), "noShow");
    assert.equal(interviews.callState(groups[4].calls[0], now), "reschedule");
    assert.equal(interviews.callState(scheduled(8, 1, "2026-12-04", "00:30"), now), "upcoming");
    assert.equal(interviews.callState(scheduled(9, 1, "2026-02-30", "07:30"), now), "waiting");
});

test("only a single positive complaint ID is accepted from navigation", () => {
    assert.equal(interviews.linkedComplaint("?complaint=12"), "12");
    assert.equal(interviews.linkedComplaint("?complaint=12&complaint=14"), null);
    assert.equal(interviews.linkedComplaint("?complaint=%3Cbutton%3E"), null);
    assert.equal(interviews.linkedComplaint("?complaint=0"), null);
    assert.equal(interviews.caseUrl("call-slips.html", 12), "call-slips.html?complaint=12");
});
