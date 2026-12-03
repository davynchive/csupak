(() => {
    const byId = id => document.getElementById(id);
    const open = byId("openSemesters");
    const dialog = byId("semesterManagementDialog");
    const confirm = byId("semesterConfirmation");
    const details = byId("semesterDetails");
    const detailsContent = byId("semesterDetailsContent");
    const detailsStatus = byId("semesterDetailsStatus");
    const editor = byId("semesterEditor");
    const listStatus = byId("semesterListStatus");
    const create = byId("newSemester");
    const refresh = byId("refreshSemesters");
    const rows = byId("semesterRows");
    const editorStatus = byId("semesterEditorStatus");
    const actionStatus = byId("semesterConfirmationStatus");
    const fields = byId("semesterFields");
    let editing = null;
    let action = null;
    let busy = false;
    let loading = false;
    let actionTrigger;
    let detailsTrigger;
    let detailsRequest = 0;
    const clearanceStatuses = ["Pending", "Blocked Clearance", "Unblocked Clearance", "Rendered Do-Day"];
    const eventDate = new Intl.DateTimeFormat("en-PH", {
        timeZone: "Asia/Manila", year: "numeric", month: "short", day: "numeric",
        hour: "numeric", minute: "2-digit", timeZoneName: "short",
    });

    function actionButton(label, run) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "um-button";
        button.textContent = label;
        button.addEventListener("click", () => { if (!busy && !loading) run(button); });
        return button;
    }

    function edit(term) {
        editing = term;
        for (const name of ["academic_year", "name", "start_date", "end_date"]) {
            editor.elements[name].value = term?.[name] ?? "";
        }
        byId("semesterEditorTitle").textContent = term ? "Edit upcoming semester" : "New semester";
        editorStatus.textContent = "";
        editor.hidden = false;
        editor.elements.academic_year.focus();
    }

    function confirmChange(kind, term, trigger) {
        action = { p_action: kind, p_id: term.id, p_revision: term.revision };
        actionTrigger = trigger;
        const closing = kind === "close";
        byId("semesterConfirmationTitle").textContent = closing ? "Close semester?" : "Activate semester?";
        byId("semesterConfirmationDescription").textContent = closing
            ? `Close ${semesters.label(term)}? Existing cases will remain available. Routine intake will pause until another semester is activated.`
            : `Activate ${semesters.label(term)}? This makes it the default semester for recording and reporting.`;
        actionStatus.textContent = "";
        confirm.showModal();
    }

    function renderDetailsList(container, entries) {
        container.replaceChildren(...entries.map(([label, value]) => {
            const entry = document.createElement("div");
            const title = document.createElement("dt");
            const description = document.createElement("dd");
            title.textContent = label;
            description.textContent = value ?? "Unavailable";
            entry.append(title, description);
            return entry;
        }));
    }

    async function viewDetails(term, trigger) {
        const request = ++detailsRequest;
        const isCurrent = () => request === detailsRequest && details.open;
        detailsTrigger = trigger;
        detailsContent.hidden = true;
        detailsStatus.textContent = "Loading semester details…";
        details.showModal();
        try {
            const { data, error } = await supabaseClient.rpc("admin_get_semester_details", { p_id: term.id });
            if (!isCurrent()) return;
            if (error || data?.id !== String(term.id) || !data.counts) throw error ?? new Error();
            const timestamp = value => value ? eventDate.format(new Date(value)) : "Not recorded";
            renderDetailsList(byId("semesterDetailsOverview"), [
                ["Semester", semesters.label(data)],
                ["Start date", data.start_date], ["End date", data.end_date],
                ["Status", semesters.status(data)], ["Activated", timestamp(data.activated_at)],
                ["Activated by", data.activated_by], ["Closed", timestamp(data.closed_at)], ["Closed by", data.closed_by],
            ]);
            const counts = [["Total recorded violations", data.counts.total], ...clearanceStatuses.map(status => [status, data.counts[status]])];
            if (data.counts.other > 0) counts.push(["Other or unclassified", data.counts.other]);
            renderDetailsList(byId("semesterDetailsCounts"), counts);
            const selection = new URLSearchParams({ semester: data.id, period: "all" });
            byId("semesterViolationLink").href = "violations.html?" + selection;
            byId("semesterDashboardLink").href = "dashboard.html?" + selection;
            detailsStatus.textContent = "";
            detailsContent.hidden = false;
        } catch (error) {
            if (isCurrent()) detailsStatus.textContent = errors[error?.code] ?? "Details could not be loaded. Close this dialog and try again.";
        }
    }

    function render(terms) {
        const otherActive = terms.some(term => term.is_active);
        rows.replaceChildren();
        for (const term of semesters.newestFirst(terms)) {
            const row = document.createElement("tr");
            const state = semesters.status(term);
            for (const value of [semesters.label(term), term.start_date, term.end_date, state, term.violation_count]) {
                const cell = row.insertCell();
                cell.textContent = value;
            }
            const controls = row.insertCell();
            controls.append(actionButton("View Details", button => void viewDetails(term, button)));
            if (state === "Upcoming") {
                if (!term.violation_count) controls.append(actionButton("Edit", () => edit(term)));
                const activate = actionButton("Activate", button => confirmChange("activate", term, button));
                activate.disabled = otherActive;
                if (otherActive) activate.title = "Close the active semester first.";
                controls.append(activate);
            } else if (state === "Active") {
                controls.append(actionButton("Close", button => confirmChange("close", term, button)));
            }
            rows.append(row);
        }
        byId("semesterTable").hidden = terms.length === 0;
        listStatus.textContent = terms.length ? "" : "No semesters are configured.";
    }

    async function load() {
        if (loading) return;
        loading = true;
        create.disabled = refresh.disabled = true;
        listStatus.textContent = "Loading semesters…";
        try {
            const { data, error } = await supabaseClient.rpc("admin_list_semesters");
            if (error || !Array.isArray(data)) throw error ?? new Error();
            render(data);
            create.disabled = false;
        } catch {
            byId("semesterTable").hidden = true;
            listStatus.textContent = "Semesters could not be loaded. Select Refresh to try again.";
        } finally {
            loading = refresh.disabled = false;
        }
    }

    const errors = {
        "23P01": "These dates overlap a configured semester. Start and end dates are both inclusive.",
        "23505": "Another semester is already active. Refresh to review the calendar.",
        "40001": "This semester changed in another session. Refresh and reopen the action.",
        "55000": "This semester is no longer eligible for that action. Review the current calendar.",
        "22023": "Enter consecutive academic years, a semester name, and valid dates for an upcoming semester.",
        "42501": "An eligible OSWE administrator is required.",
    };

    async function save(args, status) {
        if (busy || loading) return;
        busy = fields.disabled = byId("confirmSemesterAction").disabled = byId("cancelSemesterAction").disabled = true;
        status.textContent = "Saving semester…";
        try {
            const { data, error } = await supabaseClient.rpc("admin_manage_semester", args);
            if (error || !data?.revision) throw error ?? new Error();
            editor.hidden = true;
            if (confirm.open) confirm.close();
            showToast("Semester " + ({ create: "created", edit: "updated", activate: "activated", close: "closed" })[args.p_action] + ".", "success");
            await load();
            if (dialog.open) refresh.focus();
        } catch (error) {
            status.textContent = errors[error?.code] ?? "The change could not be confirmed. Refresh the calendar before retrying.";
        } finally {
            busy = fields.disabled = byId("confirmSemesterAction").disabled = byId("cancelSemesterAction").disabled = false;
        }
    }

    open.addEventListener("click", () => {
        if (settingsAccount?.profile.role !== "oswe_admin" || dialog.open) return;
        editor.hidden = true;
        dialog.showModal();
        void load();
    });
    create.addEventListener("click", () => { if (!busy) edit(null); });
    refresh.addEventListener("click", () => { if (!busy) void load(); });
    byId("closeSemesters").addEventListener("click", () => { if (!busy) dialog.close(); });
    byId("closeSemesterDetails").addEventListener("click", () => details.close());
    byId("cancelSemesterEdit").addEventListener("click", () => { editor.hidden = true; create.focus(); });
    byId("cancelSemesterAction").addEventListener("click", () => confirm.close());
    byId("confirmSemesterAction").addEventListener("click", () => void save(action, actionStatus));
    for (const modal of [dialog, confirm]) {
        modal.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
    }
    dialog.addEventListener("close", () => open.focus());
    details.addEventListener("close", () => detailsTrigger?.focus());
    confirm.addEventListener("close", () => { if (actionTrigger?.isConnected && !busy) actionTrigger.focus(); });
    editor.addEventListener("submit", event => {
        event.preventDefault();
        const value = name => editor.elements[name].value.trim();
        if (value("start_date") > value("end_date")) {
            editorStatus.textContent = "End date must be on or after the start date.";
            editor.elements.end_date.focus();
            return;
        }
        void save({
            p_action: editing ? "edit" : "create", p_id: editing?.id ?? null, p_revision: editing?.revision ?? null,
            p_academic_year: value("academic_year"), p_name: value("name"),
            p_start: value("start_date"), p_end: value("end_date"),
        }, editorStatus);
    });
})();
