import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../js/interview-tracking.js", import.meta.url), "utf8");
const interviews = runInNewContext(source + "\ninterviewTracking", { Date, URLSearchParams });
const now = Date.parse("2026-12-03T16:30:00Z");

test("labels scheduled calls using Philippine time and keeps recorded outcomes distinct", () => {
    const call = (date, time, status = null) => ({scheduled_date: date, scheduled_time: time, interview_status: status});
    assert.equal(interviews.callState(call("2026-12-04", "00:45", "Reschedule"), now), "upcoming");
    assert.equal(interviews.callState(call("2026-12-04", "00:29"), now), "overdue");
    assert.equal(interviews.callState(call("2026-12-04", "00:30"), now), "upcoming");
    assert.equal(interviews.callState(call("2026-12-04", "00:15", "Show"), now), "complete");
    assert.equal(interviews.callState(call("2026-12-04", "00:15", "No Show"), now), "noShow");
    assert.equal(interviews.callState(call("2026-12-04", null, "Reschedule"), now), "reschedule");
    assert.equal(interviews.callState(call("2026-02-30", "07:30"), now), "waiting");
});

test("only a single positive complaint ID is accepted from navigation", () => {
    assert.equal(interviews.linkedComplaint("?complaint=12"), "12");
    assert.equal(interviews.linkedComplaint("?complaint=12&complaint=14"), null);
    assert.equal(interviews.linkedComplaint("?complaint=%3Cbutton%3E"), null);
    assert.equal(interviews.linkedComplaint("?complaint=0"), null);
    assert.equal(interviews.caseUrl("call-slips.html", 12), "call-slips.html?complaint=12");
});
