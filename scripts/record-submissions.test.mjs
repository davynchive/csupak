import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";

const shared = readFileSync(new URL("../js/record-submissions.js", import.meta.url), "utf8");
const violation = readFileSync(new URL("../js/record-violation.js", import.meta.url), "utf8");
const evidence = violation.slice(violation.indexOf("async function advanceEvidence"), violation.indexOf("function completeViolationReceipt"));

function harness(rpc = async () => ({ data: [] }), upload) {
    const storage = new Map();
    const context = createContext({
        crypto: webcrypto, TextEncoder, navigator: {}, supabaseUrl: "https://example.invalid",
        localStorage: {
            getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
            removeItem: key => storage.delete(key),
        },
        supabaseClient: { rpc, storage: { from: () => ({ upload }) } },
        showMessage() {},
    });
    runInContext(shared + "\n" + evidence, context);
    return { ...context, storage };
}

test("an interrupted save reuses its ID across page loads without storing the form", async () => {
    const { createSubmissionSession, storage } = harness();
    const form = { description: "private description" };
    const operation = await createSubmissionSession("complaint", "staff").begin(form);
    const reopened = createSubmissionSession("complaint", "staff");
    assert.equal(await reopened.begin(form), operation);
    await assert.rejects(reopened.begin({ description: "changed" }), /earlier submission/);
    assert.doesNotMatch([...storage.values()].join(), /private description/);
    assert.equal(createSubmissionSession("complaint", "different-staff").pending(), null);
    reopened.finish(operation);
    assert.notEqual(await reopened.begin(form), operation);
});

test("transport, permission, and inconclusive receipt failures preserve the pending ID", async () => {
    let data = [{ operation_id: "a receipt" }];
    const { createSubmissionSession } = harness(async () => ({ data }));
    const session = createSubmissionSession("violation", "staff");
    const operation = await session.begin({});
    await session.clearRejected(operation, { code: "22023" });
    assert.equal(session.pending().id, operation);
    data = null;
    await session.clearRejected(operation, { code: "22023" });
    assert.equal(session.pending().id, operation);
    data = [];
    await session.clearRejected(operation, new Error("offline"));
    await session.clearRejected(operation, { code: "42501" });
    assert.equal(session.pending().id, operation);
    await session.clearRejected(operation, { code: "22023" });
    assert.equal(session.pending(), null);
});

const photo = { size: 1, type: "image/png", name: "example.png", arrayBuffer: async () => Uint8Array.of(42).buffer };

test("an upload interruption checks the same operation for a committed result", async () => {
    let checks = 0;
    let uploads = 0;
    const { advanceEvidence, describeSubmissionPhoto } = harness(async (method, args) => {
        assert.equal(method, "submit_violation_record");
        assert.equal(args.p_operation_id, "operation");
        return { data: checks++ ? { state: "completed" } : staged };
    }, async (path, _, options) => {
        assert.equal(path, "submissions/operation");
        assert.equal(options.upsert, false);
        uploads++;
        throw new Error("upload response lost");
    });
    const staged = { operation_id: "operation", path: "submissions/operation", state: "awaiting_photo", photo: await describeSubmissionPhoto(photo) };
    assert.equal((await advanceEvidence(staged, photo)).state, "completed");
    assert.equal(checks, 2);
    assert.equal(uploads, 1);
});

test("an already reconciled upload or a changed photo never triggers another upload", async () => {
    let result = { state: "completed" };
    const { advanceEvidence, describeSubmissionPhoto } = harness(async () => ({ data: result }), () => assert.fail("unexpected upload"));
    const staged = { operation_id: "operation", path: "submissions/operation", state: "awaiting_photo", photo: await describeSubmissionPhoto(photo) };
    assert.equal((await advanceEvidence(staged, photo)).state, "completed");
    result = staged;
    assert.equal((await advanceEvidence(staged, { ...photo, arrayBuffer: async () => Uint8Array.of(24).buffer })).state, "awaiting_photo");
});
