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

const recordToastTypes = {
    success: { icon: "✓", duration: 4500 },
    error: { icon: "×", duration: 15000 },
    warning: { icon: "!", duration: 10000 },
    info: { icon: "i", duration: 6000 },
};

function showRecordToast(message, tone = "info") {
    if (!message) return;
    const type = Object.hasOwn(recordToastTypes, tone) ? tone : "info";
    const { icon, duration } = recordToastTypes[type];
    let stack = document.getElementById("record-toast-stack");
    if (!stack) {
        stack = document.createElement("div");
        stack.id = "record-toast-stack";
        document.body.append(stack);
    }

    const toast = document.createElement("div");
    toast.className = "record-toast";
    toast.dataset.tone = type;
    toast.style.setProperty("--toast-duration", `${duration}ms`);
    const symbol = document.createElement("span");
    symbol.className = "record-toast-icon";
    symbol.setAttribute("aria-hidden", "true");
    symbol.textContent = icon;
    const text = document.createElement("p");
    text.setAttribute("role", type === "error" ? "alert" : "status");
    text.textContent = message;
    const close = document.createElement("button");
    close.type = "button";
    close.className = "record-toast-close";
    close.setAttribute("aria-label", "Dismiss notification");
    close.textContent = "×";
    const progress = document.createElement("span");
    progress.className = "record-toast-progress";
    progress.setAttribute("aria-hidden", "true");
    toast.append(symbol, text, close, progress);

    let timer;
    let remaining = duration;
    let started;
    let hovered = false;
    let previousFocus;
    let closing = false;
    function dismiss() {
        if (closing) return;
        closing = true;
        clearTimeout(timer);
        if (toast.contains(document.activeElement) && previousFocus?.isConnected) previousFocus.focus();
        close.disabled = true;
        toast.dataset.closing = "true";
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) toast.remove();
        else setTimeout(() => toast.remove(), 220);
    }
    function updateTimer(focused) {
        if (closing) return;
        if (hovered || focused) {
            if (started !== undefined) {
                clearTimeout(timer);
                remaining = Math.max(0, remaining - (performance.now() - started));
                started = undefined;
            }
            toast.dataset.paused = "true";
        } else if (started === undefined) {
            delete toast.dataset.paused;
            started = performance.now();
            timer = setTimeout(dismiss, remaining);
        }
    }
    toast.addEventListener("pointerenter", () => { hovered = true; updateTimer(toast.contains(document.activeElement)); });
    toast.addEventListener("pointerleave", () => { hovered = false; updateTimer(toast.contains(document.activeElement)); });
    toast.addEventListener("focusin", event => { previousFocus = event.relatedTarget; updateTimer(true); });
    toast.addEventListener("focusout", event => updateTimer(toast.contains(event.relatedTarget)));
    close.addEventListener("click", dismiss);
    stack.append(toast);
    updateTimer(false);
}

function recordWriteFeedback(message, { container = document.body, tone = "info", review, retry } = {}) {
    if (container === document.body && tone !== "conflict" && !review && !retry) {
        showRecordToast(message, tone);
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
