const semesters = (() => {
    const manila = new Intl.DateTimeFormat("en", {
        timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
    });
    const monthLabel = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", month: "long", year: "numeric" });

    function day(value) {
        if (typeof value === "string") {
            const datePart = value.slice(0, 10);
            const calendarDate = new Date(datePart + "T00:00:00Z");
            if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value) ||
                !Number.isFinite(calendarDate.getTime()) || calendarDate.toISOString().slice(0, 10) !== datePart) return null;
            if (value.length === 10) return value;
            value = new Date(value);
        }
        if (!(value instanceof Date) || !Number.isFinite(value.getTime())) return null;
        const parts = Object.fromEntries(manila.formatToParts(value).map(part => [part.type, part.value]));
        return `${parts.year}-${parts.month}-${parts.day}`;
    }

    function month(value) { return day(value)?.slice(0, 7) ?? null; }
    function status(term) { return term.is_active ? "Active" : term.closed_at ? "Closed" : "Upcoming"; }

    const storedYearPattern = /^([0-9]{4})\s*[-–—]\s*([0-9]{4})$/;
    const yearPrefix = /^(?:(?:AY|SY)\s+)?([0-9]{4})\s*[-–—]\s*([0-9]{4})(?:\s*(?:[·:]\s*|[-–—]\s+)|\s+|$)/i;
    const yearSuffix = /(?:\s+[·:–—-]\s*|\s+)(?:(?:AY|SY)\s+)?([0-9]{4})\s*[-–—]\s*([0-9]{4})$/i;

    function academicYear(term) {
        const name = term.name?.trim() ?? "";
        const year = storedYearPattern.exec(term.academic_year?.trim() ?? "") ?? yearPrefix.exec(name) ?? yearSuffix.exec(name);
        return year ? year[1] + "–" + year[2] : null;
    }

    function label(term) {
        const year = academicYear(term);
        const name = term.name?.trim() ?? "";
        const embedded = yearPrefix.exec(name) ?? yearSuffix.exec(name);
        const title = embedded && embedded[1] + "–" + embedded[2] === year ? name.replace(embedded[0], "").trim() : name;
        return year ? "AY " + year + " · " + (title || "Semester") : title || "Unnamed semester";
    }

    function newestFirst(terms) {
        return [...terms].sort((a, b) => (b.start_date ?? "").localeCompare(a.start_date ?? "") ||
            (b.end_date ?? "").localeCompare(a.end_date ?? "") ||
            String(b.id).length - String(a.id).length || String(b.id).localeCompare(String(a.id)));
    }

    function option(term) {
        return new Option(label(term) + (term.is_active ? " (Active)" : ""), String(term.id));
    }

    async function load() {
        const { data, error } = await supabaseClient.from("semesters")
            .select("id,name,academic_year,start_date,end_date,is_active,closed_at")
            .order("start_date", { ascending: false }).order("id", { ascending: false });
        if (error || !Array.isArray(data)) throw error ?? new Error("Semester calendar unavailable.");
        return data;
    }

    function readReportSelection(search) {
        const params = new URLSearchParams(search);
        return { semesterId: params.get("semester"), period: params.get("period") === "all" ? "all" : undefined };
    }

    function initializePicker(calendar, picker, banner, role, semesterId) {
        const ordered = newestFirst(calendar);
        const active = ordered.find(term => term.is_active);
        const requested = ordered.find(term => String(term.id) === semesterId);
        const selected = requested ?? active ?? ordered.find(term => term.closed_at) ?? ordered[0];
        picker.replaceChildren(...ordered.map(option));
        picker.value = selected ? String(selected.id) : "";
        picker.disabled = !selected;
        banner.hidden = Boolean(active);
        banner.querySelector("a").hidden = role !== "oswe_admin";
        return selected;
    }

    function applicableMonths(term, records, additionalMonths = []) {
        const keys = new Set(records.map(row => month(row.date_time)).filter(Boolean));
        for (const value of additionalMonths) if (month(value + "-01") === value) keys.add(value);
        const start = month(term.start_date);
        const end = month(term.end_date);
        if (start && end) {
            let [year, part] = start.split("-").map(Number);
            for (let key = start; key <= end; key = `${year}-${String(part).padStart(2, "0")}`) {
                keys.add(key);
                if (++part === 13) { part = 1; year++; }
            }
        }
        return [...keys].sort();
    }

    function populateMonths(picker, term, records, preferred, additionalMonths) {
        const keys = applicableMonths(term, records, additionalMonths);
        picker.replaceChildren(new Option("Entire semester", "all"),
            ...keys.map(key => new Option(monthLabel.format(new Date(key + "-15T00:00:00Z")), key)));
        const current = month(new Date());
        picker.value = [...picker.options].some(option => option.value === preferred) ? preferred :
            term.is_active && keys.includes(current) ? current : "all";
    }

    function forPeriod(records, period) {
        return period === "all" ? records : records.filter(row => month(row.date_time) === period);
    }

    function intake(calendar, incidentDate, role) {
        if (!incidentDate) return { message: "Enter the incident date and time in Philippine time." };
        const term = calendar.find(row => incidentDate >= row.start_date && incidentDate <= row.end_date);
        if (!term) return { message: "The incident date is outside the configured semester dates." };
        if (term.is_active) return { term, allowed: true };
        if (!term.closed_at) return { term, message: "This semester has not been activated." };
        return role === "oswe_admin" ? { term, allowed: true, needsReason: true } :
            { term, message: "Only OSWE administrators can record a late incident in a closed semester." };
    }

    return { day, month, status, academicYear, label, newestFirst, option, load, readReportSelection, initializePicker, applicableMonths, populateMonths, forPeriod, intake };
})();
