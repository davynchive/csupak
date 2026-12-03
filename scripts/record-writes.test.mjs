import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../js/record-writes.js", import.meta.url), "utf8");
const version = "10000000-0000-4000-8000-000000000001";
const changed = "10000000-0000-4000-8000-000000000002";

function harness(data) {
    const calls = [];
    const supabaseClient = { async rpc(name, args) { calls.push({ name, args }); return { data, error: null }; } };
    return { ...runInNewContext(`${source}\n;({saveRecordVersion, createCallSlipRecord})`, { supabaseClient }), calls };
}

test("sends the observed version and distinguishes a stale save from a confirmed update", async () => {
    for (const [outcome, current] of [["updated", changed], ["conflict", changed], ["unchanged", version]]) {
        const expected = { outcome, record: { id: "4", record_version: current, status: "Pending" } };
        const { calls, saveRecordVersion } = harness(expected);
        assert.equal(await saveRecordVersion("set_violation_status", 4, version, { p_status: "Pending" }, () => true), expected);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].args.p_expected_version, version);
    }
});

test("does not send a write without a version or accept incoherent acknowledgments", async () => {
    const { calls, saveRecordVersion } = harness({ outcome: "updated", record: { id: "4", record_version: version } });
    await assert.rejects(saveRecordVersion("set_violation_status", 4, null, {}, () => true), /Reload/);
    assert.equal(calls.length, 0);
    await assert.rejects(saveRecordVersion("set_violation_status", 4, version, {}, () => true), /Unexpected/);
});

test("call-slip intake supplies schedule fields without forwarding client attribution", async () => {
    const { calls, createCallSlipRecord } = harness({ id: "1" });
    await createCallSlipRecord({ complaint_id: 9, call_number: 2, date: "2026-12-02", student_name: "Fixture",
        course_year: null, schedule_type: "At Once", scheduled_date: null, scheduled_time: null, remarks: null,
        received_by: "untrusted", interview_status: "Show" });
    const [{ name, args }] = calls;
    assert.equal(name, "create_call_slip_record");
    assert.deepEqual(Object.keys(args).sort(), ["p_call_number", "p_complaint_id", "p_course_year", "p_date", "p_remarks",
        "p_schedule_type", "p_scheduled_date", "p_scheduled_time", "p_student_name"]);
});

test("reschedule keeps the form draft and requires review before retrying a stale version", async () => {
    const calls = [];
    const save = { disabled: false, textContent: "Save" };
    const date = { value: "2026-12-04", focus() {} };
    const time = { value: "09:30" };
    const remarks = { value: "Keep my draft" };
    const form = { reportValidity: () => true, querySelectorAll: () => [save], querySelector: () => save };
    let feedback;
    let closed = false;
    let refreshed = 0;
    const context = {
        rescheduleForm: form, newScheduledDate: date, newScheduledTime: time, rescheduleRemarks: remarks,
        selectedCallSlipId: 9, rescheduleVersion: version, rescheduleNeedsReview: false, isSavingReschedule: false,
        callSlipMutations: new Set(), callSlipsComplete: true,
        updateLoadedCallSlip() {}, renderCallSlips() {}, closeReschedule() { closed = true; },
        loadCallSlips() { refreshed++; },
        recordWriteFeedback(_message, options) { feedback = options; },
        async saveRecordVersion(_rpc, _id, expected, payload) {
            calls.push({ expected, payload });
            return calls.length === 1 ? { outcome: "conflict", record: { record_version: changed, interview_status: "Show",
                scheduled_date: "2026-12-03", scheduled_time: "10:00", remarks: "Newer value" } } : { outcome: "updated", record: {} };
        },
    };
    const pageScript = readFileSync(new URL("../js/call-slips.js", import.meta.url), "utf8");
    const start = pageScript.indexOf("async function saveReschedule(");
    const end = pageScript.indexOf("/*", start);
    const submit = runInNewContext(`${pageScript.slice(start, end)}\n;saveReschedule`, context);
    const event = { preventDefault() {} };
    await submit(event);
    assert.equal(save.disabled, true);
    assert.equal(remarks.value, "Keep my draft");
    assert.equal(refreshed, 0);
    assert.match(feedback.review, /Newer value/);
    await submit(event);
    assert.equal(calls.length, 1);
    feedback.retry.run();
    assert.equal(save.disabled, false);
    await submit(event);
    assert.deepEqual(calls.map(call => call.expected), [version, changed]);
    assert.equal(calls[1].payload.p_remarks, "Keep my draft");
    assert.equal(closed, true);
    assert.equal(refreshed, 1);
});
