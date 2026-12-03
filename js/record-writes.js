// Shared by the three call-slip entry points and the record editors.
function createCallSlipRecord(payload) {
    return supabaseClient.rpc("create_call_slip_record", {
        p_complaint_id: payload.complaint_id, p_call_number: payload.call_number, p_date: payload.date,
        p_student_name: payload.student_name, p_course_year: payload.course_year,
        p_schedule_type: payload.schedule_type, p_scheduled_date: payload.scheduled_date,
        p_scheduled_time: payload.scheduled_time, p_remarks: payload.remarks,
    });
}

async function saveRecordVersion(rpc, id, version, changes, validRecord) {
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    if (typeof version !== "string" || !uuid.test(version)) throw new Error("Reload the record before saving.");
    const { data, error } = await supabaseClient.rpc(rpc, { p_id: id, p_expected_version: version, ...changes });
    if (error) throw error;
    if (!data || !["updated", "unchanged", "conflict"].includes(data.outcome) || String(data.record?.id) !== String(id) ||
        typeof data.record.record_version !== "string" || !uuid.test(data.record.record_version) ||
        (data.outcome === "unchanged") !== (data.record.record_version === version) || !validRecord(data)) {
        throw new Error("Unexpected record update response.");
    }
    return data;
}

function recordWriteFeedback(message, { container = document.body, tone = "info", review, retry } = {}) {
    if (container === document.body && tone !== "conflict" && !review && !retry) {
        showToast(message, tone);
        return;
    }
    let notice = container.querySelector(":scope > .record-write-feedback");
    if (!notice && !message) return;
    if (!notice) {
        notice = document.createElement("div");
        notice.className = "record-write-feedback";
        if (container === document.body) notice.classList.add("record-write-floating");
        notice.setAttribute("role", "status");
        container.prepend(notice);
    }
    notice.replaceChildren();
    notice.hidden = !message;
    if (!message) return;
    notice.dataset.tone = tone;
    const text = document.createElement("p");
    text.textContent = message;
    notice.append(text);
    if (review) {
        const latest = document.createElement("p");
        latest.textContent = review;
        notice.append(latest);
    }
    const action = document.createElement("button");
    action.type = "button";
    action.textContent = retry ? retry.label : "Dismiss";
    action.addEventListener("click", () => {
        notice.hidden = true;
        if (retry) retry.run();
    });
    notice.append(action);
    if (retry && container === document.body) {
        const dismiss = document.createElement("button");
        dismiss.type = "button";
        dismiss.textContent = "Dismiss";
        dismiss.addEventListener("click", () => { notice.hidden = true; });
        notice.append(dismiss);
    }
    if (retry) action.focus();
}
