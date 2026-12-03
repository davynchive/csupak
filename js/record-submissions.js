async function submissionDigest(bytes) {
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function describeSubmissionPhoto(file) {
    return { name: file.name, size: file.size, type: file.type, digest: await submissionDigest(await file.arrayBuffer()) };
}

function createSubmissionSession(kind, actorId) {
    const key = `csupak:submission:${supabaseUrl}:${actorId}:${kind}`;
    function pending() {
        const value = localStorage.getItem(key);
        return value ? JSON.parse(value) : null;
    }
    async function begin(record, extra) {
        const hash = await submissionDigest(new TextEncoder().encode(JSON.stringify([record, extra])));
        const reserve = () => {
            const current = pending();
            if (current) {
                if (current.hash !== hash) throw new Error("An earlier submission is unresolved. Check Recent submissions before changing its details.");
                return current.id;
            }
            const id = crypto.randomUUID();
            localStorage.setItem(key, JSON.stringify({ id, hash }));
            return id;
        };
        return navigator.locks ? navigator.locks.request(key, reserve) : reserve();
    }
    function finish(id) {
        if (pending()?.id === id) localStorage.removeItem(key);
    }
    async function clearRejected(id, error) {
        // A database rejection can follow an earlier committed request for the same operation.
        if (!/^(22\w{3}|23502|23503|23514|P730[1-4])$/.test(error?.code || "")) return;
        try {
            const receipt = await supabaseClient.rpc("list_my_record_submissions", { p_kind: kind, p_operation_id: id });
            if (!receipt.error && Array.isArray(receipt.data) && receipt.data.length === 0) finish(id);
        } catch { /* Keep the operation for recovery when the outcome cannot be read. */ }
    }
    return { pending, begin, finish, clearRejected };
}

function submissionActionButton(label, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ml-2 rounded-lg border px-3 py-1 text-sm font-semibold";
    button.textContent = label;
    button.addEventListener("click", action);
    return button;
}

function mountSubmissionReceipts(form, kind, session, { resume, cancel, acknowledge, busy = () => false } = {}) {
    const panel = document.createElement("details");
    panel.className = "submission-receipts";
    const title = document.createElement("summary");
    title.className = "cursor-pointer font-semibold";
    title.textContent = "Recent submissions";
    const output = document.createElement("div");
    output.className = "mt-3 space-y-2";
    output.setAttribute("aria-live", "polite");
    let loading = false;
    async function refresh() {
        if (loading) return;
        loading = true;
        try {
            const pending = session.pending();
            const result = await supabaseClient.rpc("list_my_record_submissions", { p_kind: kind });
            if (result.error || !Array.isArray(result.data)) throw new Error();
            const rows = result.data.slice();
            if (pending && !rows.some(row => row.operation_id === pending.id)) {
                const lookup = await supabaseClient.rpc("list_my_record_submissions", { p_kind: kind, p_operation_id: pending.id });
                if (lookup.error || !Array.isArray(lookup.data)) throw new Error();
                rows.unshift(...lookup.data);
            }
            const active = rows.find(row => row.operation_id === pending?.id);
            output.replaceChildren();
            if (pending && !active) {
                const message = document.createElement("p");
                message.textContent = `No receipt is visible yet for ${pending.id}. If you still have the original details, retry the same submission.`;
                if (cancel) message.append(submissionActionButton("Cancel unresolved request", () => {
                    if (!busy()) cancel({ operation_id: pending.id });
                }));
                output.append(message);
            }
            for (const receipt of rows) {
                const line = document.createElement("p");
                const state = receipt.state === "completed" ?
                    `${kind === "complaint" ? "Complaint" : "Violation"} #${receipt.record_id}${receipt.call_slip_id ? ` · Call Slip #${receipt.call_slip_id}` : ""}` :
                    receipt.state === "awaiting_photo" ? "Waiting for evidence" : "Cancelled";
                line.textContent = `${state} · ${new Date(receipt.submitted_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })} · ${receipt.operation_id}`;
                if (receipt.state === "awaiting_photo" && resume) {
                    line.append(submissionActionButton("Resume evidence", () => { if (!busy()) void resume(receipt); }));
                    if (cancel) line.append(submissionActionButton("Cancel draft", () => { if (!busy()) cancel(receipt); }));
                }
                if (receipt === active && receipt.state !== "awaiting_photo" && acknowledge) {
                    line.append(submissionActionButton("Acknowledge and clear form", () => { if (!busy()) acknowledge(receipt); }));
                }
                output.append(line);
            }
            if (!rows.length && !pending) output.textContent = "No submissions yet.";
        } catch {
            output.textContent = "Receipts could not be loaded. Retry when the connection is available.";
        } finally {
            loading = false;
        }
    }
    panel.append(title, submissionActionButton("Refresh receipts", refresh), output);
    form.before(panel);
    panel.addEventListener("toggle", () => { if (panel.open) void refresh(); });
    try { if (session.pending()) panel.open = true; } catch { /* A storage error is reported when saving. */ }
    return () => { if (panel.open) void refresh(); };
}

function confirmSubmissionCancellation(kind, onConfirm) {
    const dialog = document.createElement("dialog");
    dialog.className = "dialog-compact submission-cancel-dialog";
    const title = document.createElement("h2");
    title.id = "cancel-submission-title";
    title.textContent = `Cancel this ${kind} submission?`;
    dialog.setAttribute("aria-labelledby", title.id);
    const text = document.createElement("p");
    text.textContent = "A completed record will stay saved. A pending draft will be cancelled.";
    const keep = submissionActionButton("Keep submission", () => dialog.close());
    keep.autofocus = true;
    const discard = submissionActionButton("Cancel submission", () => { dialog.close(); void onConfirm(); });
    dialog.append(title, text, keep, discard);
    dialog.addEventListener("close", async () => {
        await Promise.allSettled(dialog.getAnimations().map(animation => animation.finished));
        dialog.remove();
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
}

function cancelRecordSubmission(kind, operationId) {
    return supabaseClient.rpc("cancel_record_submission", { p_kind: kind, p_operation_id: operationId });
}
