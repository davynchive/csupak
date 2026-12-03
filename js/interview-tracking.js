const interviewTracking = (() => {
    const labels = {
        first: "Needs first call",
        upcoming: "Upcoming interview",
        overdue: "Overdue interview",
        waiting: "Awaiting interview",
        reschedule: "Needs a new schedule",
        complete: "Interview completed",
        noShow: "No show recorded",
    };

    function complaintId(value) {
        if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
        const id = typeof value === "string" || typeof value === "number" ? String(value) : "";
        return /^[1-9][0-9]{0,18}$/.test(id) ? id : null;
    }

    function linkedComplaint(search) {
        const values = new URLSearchParams(search).getAll("complaint");
        return values.length === 1 ? complaintId(values[0]) : null;
    }

    function caseUrl(page, value) {
        return page + "?complaint=" + encodeURIComponent(complaintId(value));
    }

    function scheduleTime(call) {
        const { scheduled_date: date, scheduled_time: time } = call;
        if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date ?? "") ||
            !/^(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9](?:[.][0-9]+)?)?$/.test(time ?? "")) return null;
        const day = new Date(date + "T00:00:00Z");
        if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null;
        const value = Date.parse(`${date}T${time}+08:00`);
        return Number.isFinite(value) ? value : null;
    }

    function callState(call, now) {
        if (!call) return "first";
        if (call.interview_status === "Show") return "complete";
        if (call.interview_status === "No Show") return "noShow";
        const scheduled = scheduleTime(call);
        if (scheduled !== null) return scheduled < now ? "overdue" : "upcoming";
        return call.interview_status === "Reschedule" ? "reschedule" : "waiting";
    }

    function filterGroups(groups, { query = "", status = "", callNumber = "", workflow = "", linked = null } = {}, now = Date.now()) {
        const search = query.trim().toLowerCase();
        const results = [];
        for (const group of groups) {
            if (linked && group.complaintId !== linked) continue;
            const current = group.calls.at(-1);
            const state = callState(current, now);
            const needsFirst = !group.calls.some(call => Number(call.call_number) === 1);
            if (workflow === "first" ? !needsFirst : workflow && state !== workflow) continue;
            const matchesGroup = !search || group.complaintId.includes(search) || group.involvedName.toLowerCase().includes(search);
            const calls = ((workflow === "upcoming" || workflow === "overdue") ? [current] : group.calls).filter(call => {
                if (workflow !== "first" && ((status && (call.interview_status || "Pending") !== status) ||
                    (callNumber && Number(call.call_number) !== Number(callNumber)))) return false;
                return matchesGroup || [call.student_name, call.course_year, call.remarks, call.received_by]
                    .join(" ").toLowerCase().includes(search);
            });
            if (calls.length || (!group.calls.length && matchesGroup && (workflow === "first" || (!status && !callNumber)))) {
                results.push({ ...group, calls, state, needsFirst });
            }
        }
        return results.sort((a, b) => b.complaintId.length - a.complaintId.length || b.complaintId.localeCompare(a.complaintId));
    }

    return { labels, complaintId, linkedComplaint, caseUrl, callState, filterGroups };
})();
