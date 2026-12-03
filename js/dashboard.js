let dashboardLoading = true;
/* =====================================================
   CSUPAK DASHBOARD
===================================================== */



/* =====================================================
   ELEMENTS
===================================================== */

const welcomeMessage =
    document.getElementById(
        "welcomeMessage"
    );

const roleMessage =
    document.getElementById(
        "roleMessage"
    );

const logoutButton =
    document.getElementById(
        "logoutButton"
    );


const complaintsNav =
    document.getElementById(
        "complaintsNav"
    );

const complaintTrackingNav =
    document.getElementById(
        "complaintTrackingNav"
    );

const interviewTrackingNav =
    document.getElementById(
        "interviewTrackingNav"
    );

const complaintsCard =
    document.getElementById(
        "complaintsCard"
    );

const recordViolationCard =
    document.getElementById(
        "recordViolationCard"
    );


/* =====================================================
   REPORT
===================================================== */

const monthlyReportSection =
    document.getElementById(
        "monthlyReportSection"
    );

const reportMonth =
    document.getElementById(
        "reportMonth"
    );

const reportMonthTitle =
    document.getElementById(
        "reportMonthTitle"
    );

const reportSemesterName =
    document.getElementById(
        "reportSemesterName"
    );

const generateReportButton =
    document.getElementById(
        "generateReportButton"
    );

const totalViolations =
    document.getElementById(
        "totalViolations"
    );

const violationTypeCards =
    document.getElementById(
        "violationTypeCards"
    );

const collegeCards =
    document.getElementById(
        "collegeCards"
    );

const recentRecords =
    document.getElementById(
        "recentRecords"
    );


/* =====================================================
   COLLEGE MODAL
===================================================== */

const collegeModal =
    document.getElementById(
        "collegeModal"
    );

const modalCollegeName =
    document.getElementById(
        "modalCollegeName"
    );

const modalCollegeMonth =
    document.getElementById(
        "modalCollegeMonth"
    );

const modalCollegeTotal =
    document.getElementById(
        "modalCollegeTotal"
    );

const modalViolationBreakdown =
    document.getElementById(
        "modalViolationBreakdown"
    );

const closeCollegeModal =
    document.getElementById(
        "closeCollegeModal"
    );

const closeCollegeModalBottom =
    document.getElementById(
        "closeCollegeModalBottom"
    );


/* =====================================================
   GLOBAL DATA
===================================================== */

let currentUser = null;

let currentProfile = null;

let selectedSemester = null;
let semesterCalendar = [];
const semesterPicker = document.getElementById("reportSemester");
const semesterBanner = document.getElementById("semesterBanner");

let dashboardPeriodData = null;
let dashboardRequest = 0;
let dashboardCounts = { types: new Map(), colleges: new Map() };
let violationsComplete = false;
let violationsLoadError = null;
let violationsErrorMessage = null;

if (generateReportButton) generateReportButton.disabled = true;


/* =====================================================
   LOAD PROFILE
===================================================== */

async function loadUserProfile() {

    const userResult =
        await supabaseClient
            .auth
            .getUser();


    requireUserResult(userResult);


    currentUser =
        userResult.data.user;


    const profileResult =
        await supabaseClient
            .from("profiles")
            .select(
                "full_name, role"
            )
            .eq(
                "id",
                currentUser.id
            )
            .single();


    if (profileResult.error) throw profileResult.error;


    currentProfile =
        profileResult.data;


    welcomeMessage.textContent =
        "Welcome, " +
        currentProfile.full_name;


    roleMessage.textContent =
        getRoleDisplayName(
            currentProfile.role
        );


    applyRolePermissions();


    return true;
}


/* =====================================================
   ROLE NAME
===================================================== */

function getRoleDisplayName(role) {

    if (role === "oswe_admin") {

        return "OSWE Administrator";
    }


    if (role === "oswe_staff") {

        return "OSWE Staff";
    }


    if (role === "security_office") {

        return "Security Office";
    }


    return "Authorized User";
}


/* =====================================================
   ROLE PERMISSIONS
===================================================== */

function applyRolePermissions() {

    if (!currentProfile) {

        return;
    }


    if (recordViolationCard) {

        recordViolationCard
            .classList
            .remove(
                "hidden"
            );
    }


    /* =================================================
       OSWE ADMIN
    ================================================= */

    if (
        currentProfile.role ===
        "oswe_admin"
    ) {

        showElement(
            complaintsNav
        );

        showElement(
            complaintTrackingNav
        );

        showElement(
            interviewTrackingNav
        );

        showElement(
            complaintsCard
        );


        if (complaintTrackingNav) {

            complaintTrackingNav.href =
                "complaint-tracking.html";
        }
    }


    /* =================================================
       OSWE STAFF
    ================================================= */

    else if (
        currentProfile.role ===
        "oswe_staff"
    ) {

        showElement(
            complaintsNav
        );

        hideElement(
            complaintTrackingNav
        );

        showElement(
            interviewTrackingNav
        );

        showElement(
            complaintsCard
        );
    }


    /* =================================================
       SECURITY
    ================================================= */

    else {

        hideElement(
            complaintsNav
        );

        hideElement(
            complaintTrackingNav
        );

        hideElement(
            interviewTrackingNav
        );

        hideElement(
            complaintsCard
        );
    }


    /* =================================================
       REPORT ACCESS

       Admin: YES
       Staff: YES
       Security: NO
    ================================================= */

    if (
        currentProfile.role ===
            "oswe_admin" ||
        currentProfile.role ===
            "oswe_staff"
    ) {

        monthlyReportSection
            .classList
            .remove(
                "hidden"
            );

    } else {

        monthlyReportSection
            .classList
            .add(
                "hidden"
            );
    }
}


/* =====================================================
   SHOW ELEMENT
===================================================== */

function showElement(element) {

    if (!element) {

        return;
    }


    element.classList.remove(
        "hidden"
    );


    element.classList.add(
        "flex"
    );
}


/* =====================================================
   HIDE ELEMENT
===================================================== */

function hideElement(element) {

    if (!element) {

        return;
    }


    element.classList.add(
        "hidden"
    );


    element.classList.remove(
        "flex"
    );
}


/* =====================================================
   REPORTING SEMESTER
===================================================== */

async function refreshDashboardSemester(preferredPeriod) {
    semesterPicker.disabled = true;
    const term = selectedSemester;
    document.getElementById("dashboardAcademicYear").textContent = term?.academic_year || "";
    reportSemesterName.textContent = term ? term.name + " (" + semesters.status(term) + ")" : "No semesters configured";
    try {
        await loadViolations(preferredPeriod);
        showPageStatus("");
    } finally {
        semesterPicker.disabled = semesterCalendar.length === 0;
    }
}

/* =====================================================
   LOAD VIOLATIONS

   Violation
   → Student
   → Course
   → College
===================================================== */

async function loadViolations(preferredPeriod, includeMonths = true) {
    const token = ++dashboardRequest;
    const term = selectedSemester;
    dashboardLoading = true;
    violationsComplete = false;
    violationsLoadError = null;
    dashboardPeriodData = null;
    if (violationsErrorMessage) violationsErrorMessage.hidden = true;
    renderDashboard();

    if (!term) {
        dashboardLoading = false;
        violationsLoadError = "No semesters are configured.";
        renderDashboard();
        return;
    }

    try {
        if (includeMonths) semesters.populateMonths(reportMonth, term, [], preferredPeriod);
        const period = reportMonth.value;
        const { data, error } = await supabaseClient.rpc("get_dashboard_period", {
            p_semester: term.id,
            p_month: period === "all" ? null : period + "-01",
            p_include_months: includeMonths,
        });
        if (token !== dashboardRequest) return;
        if (error || !Number.isSafeInteger(data?.total) || data.total < 0 ||
            !Array.isArray(data.counts) || !Array.isArray(data.recent) || data.recent.length > 5 ||
            (includeMonths && !Array.isArray(data.months))) throw error ?? new Error("Invalid dashboard result.");
        dashboardCounts = prepareDashboardCounts(data);
        if (includeMonths) {
            semesters.populateMonths(reportMonth, term, [], preferredPeriod, data.months);
            if (reportMonth.value !== period) return loadViolations(reportMonth.value, false);
        }
        dashboardPeriodData = data;
        violationsComplete = true;
        dashboardLoading = false;
        renderDashboard();
    } catch {
        if (token !== dashboardRequest) return;
        dashboardLoading = false;
        violationsLoadError = "Unable to load complete violation totals. Select a reporting period or reload to try again.";
        renderDashboard();
    }
}

function prepareDashboardCounts(data) {
    const types = new Map();
    const colleges = new Map();
    let total = 0;
    for (const row of data.counts) {
        if (!Number.isSafeInteger(row.amount) || row.amount < 1 || typeof row.violation_type !== "string") {
            throw new Error("Invalid dashboard count.");
        }
        const key = row.college_id;
        if (!colleges.has(key)) colleges.set(key, {
            code: row.college_code || "UNMAPPED", name: row.college_name || "Unmapped College", total: 0, types: new Map(),
        });
        const college = colleges.get(key);
        college.total += row.amount;
        college.types.set(row.violation_type, (college.types.get(row.violation_type) || 0) + row.amount);
        types.set(row.violation_type, (types.get(row.violation_type) || 0) + row.amount);
        total += row.amount;
    }
    if (total !== data.total || data.recent.length !== Math.min(total, 5)) throw new Error("Dashboard count mismatch.");
    return { types, colleges };
}

/* =====================================================
   RENDER DASHBOARD
===================================================== */

function renderDashboard() {
    if (!violationsComplete) {
        if (totalViolations) totalViolations.textContent = dashboardLoading ? "Loading..." : "Unavailable";
        if (reportMonth) reportMonth.disabled = !reportMonth.options.length;
        if (generateReportButton) generateReportButton.disabled = true;
        if (reportMonthTitle) reportMonthTitle.textContent = dashboardLoading ? "Loading report..." : "Report unavailable";
        if (violationTypeCards) {
            violationTypeCards.querySelectorAll("[data-violation-type-card]").forEach(function (card) {
                card.remove();
            });
        }
        if (collegeCards) collegeCards.innerHTML = "";
        if (recentRecords) recentRecords.innerHTML = "";
        if (violationsLoadError) {
            if (!violationsErrorMessage) {
                violationsErrorMessage = document.createElement("div");
                violationsErrorMessage.className = "mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700";
                violationsErrorMessage.setAttribute("role", "alert");
                welcomeMessage.insertAdjacentElement("afterend", violationsErrorMessage);
            }
            violationsErrorMessage.textContent = violationsLoadError;
            violationsErrorMessage.hidden = false;
        }
        return;
    }


    reportMonth.disabled = false;
    generateReportButton.disabled = !canGenerateReport();
    updateMonthTitle();

    renderViolationTypes();

    renderCollegeCards();

    renderRecentRecords();
}


/* =====================================================
   MONTH TITLE
===================================================== */

function updateMonthTitle() {

    if (
        !reportMonth ||
        !reportMonthTitle
    ) {

        return;
    }


    const option =
        reportMonth.options[
            reportMonth.selectedIndex
        ];


    if (option) {

        reportMonthTitle.textContent =
            option.textContent;
    }
}


/* =====================================================
   FILTER BY MONTH
===================================================== */

/* =====================================================
   RENDER VIOLATION TYPES
===================================================== */

function renderViolationTypes() {

    if (
        !violationTypeCards ||
        !totalViolations
    ) {

        return;
    }


    totalViolations.textContent =
        dashboardPeriodData.total;


    const oldCards =
        violationTypeCards
            .querySelectorAll(
                "[data-violation-type-card]"
            );


    oldCards.forEach(
        function (card) {

            card.remove();
        }
    );


    const counts =
        dashboardCounts.types;


    Array.from(counts.keys())
        .sort()
        .forEach(
            function (type) {

                const card =
                    document.createElement(
                        "div"
                    );


                card.setAttribute(
                    "data-violation-type-card",
                    "true"
                );


                card.className =
                    "min-w-[145px] flex-1 rounded-xl bg-white/95 px-4 py-4";


                const number =
                    document.createElement(
                        "p"
                    );


                number.className =
                    "text-2xl font-bold text-[#006B21]";


                number.textContent =
                    counts.get(type);


                const label =
                    document.createElement(
                        "p"
                    );


                label.className =
                    "mt-1 text-xs font-medium text-gray-500";


                label.textContent =
                    type;


                card.appendChild(
                    number
                );


                card.appendChild(
                    label
                );


                violationTypeCards
                    .appendChild(
                        card
                    );
            }
        );
}


/* =====================================================
   GET COURSE
===================================================== */

function getViolationCourse(
    violation
) {

    if (
        !violation.students ||
        !violation.students.courses
    ) {

        return null;
    }


    return violation.students.courses;
}


/* =====================================================
   GET COLLEGE
===================================================== */

function sortedCollegeKeys(colleges) {
    return Array.from(colleges.keys()).sort((a, b) => {
        const left = String(colleges.get(a).code), right = String(colleges.get(b).code);
        return left < right ? -1 : left > right ? 1 : 0;
    });
}

/* =====================================================
   RENDER COLLEGE CARDS
===================================================== */

function renderCollegeCards() {

    if (!collegeCards) {

        return;
    }


    collegeCards.innerHTML =
        "";


    const colleges =
        dashboardCounts.colleges;


    const codes =
        sortedCollegeKeys(colleges);


    if (
        codes.length === 0
    ) {

        collegeCards.innerHTML =
            "<div class=\"col-span-full rounded-xl bg-white/10 px-4 py-6 text-center text-sm text-green-100\">" +
                "No violation records for this reporting period." +
            "</div>";


        return;
    }


    codes.forEach(
        function (code) {

            const data =
                colleges.get(code);


            const button =
                document.createElement(
                    "button"
                );


            button.type =
                "button";


            button.className =
                "rounded-xl bg-white px-4 py-4 text-left transition hover:-translate-y-0.5 hover:shadow-md";


            const number =
                document.createElement(
                    "p"
                );


            number.className =
                "text-2xl font-bold text-[#006B21]";


            number.textContent =
                data.total;


            const codeText =
                document.createElement(
                    "p"
                );


            codeText.className =
                "mt-1 text-xs font-bold text-gray-700";


            codeText.textContent =
                data.code;


            const name =
                document.createElement(
                    "p"
                );


            name.className =
                "mt-1 text-xs text-gray-500";


            name.textContent =
                data.name;


            button.appendChild(
                number
            );


            button.appendChild(
                codeText
            );


            button.appendChild(
                name
            );


            button.addEventListener(
                "click",
                function () {

                    openCollegeModal(
                        data
                    );
                }
            );


            collegeCards.appendChild(
                button
            );
        }
    );
}


/* =====================================================
   COLLEGE MODAL
===================================================== */

function openCollegeModal(
    data
) {

    modalCollegeName.textContent =
        data.code +
        " - " +
        data.name;


    const monthOption =
        reportMonth.options[
            reportMonth.selectedIndex
        ];


    modalCollegeMonth.textContent =
        monthOption
            ? monthOption.textContent
            : "Selected Period";


    modalCollegeTotal.textContent =
        data.total;


    modalViolationBreakdown.innerHTML =
        "";


    const types =
        Array.from(data.types.keys()).sort();


    if (
        types.length === 0
    ) {

        modalViolationBreakdown.innerHTML =
            "<div class=\"px-4 py-5 text-center text-sm text-gray-500\">" +
                "No violation records." +
            "</div>";

    } else {

        types.forEach(
            function (type, index) {

                const row =
                    document.createElement(
                        "div"
                    );


                row.className =
                    "flex items-center justify-between px-4 py-3";


                if (
                    index <
                    types.length - 1
                ) {

                    row.classList.add(
                        "border-b",
                        "border-gray-100"
                    );
                }


                const label =
                    document.createElement(
                        "p"
                    );


                label.className =
                    "text-sm text-gray-700";


                label.textContent =
                    type;


                const count =
                    document.createElement(
                        "span"
                    );


                count.className =
                    "rounded-full bg-[#F3F7F3] px-3 py-1 text-xs font-bold text-[#006B21]";


                count.textContent =
                    data.types.get(type);


                row.appendChild(
                    label
                );


                row.appendChild(
                    count
                );


                modalViolationBreakdown
                    .appendChild(
                        row
                    );
            }
        );
    }


    collegeModal.classList.remove(
        "hidden"
    );


    collegeModal.classList.add(
        "flex"
    );
}


/* =====================================================
   CLOSE COLLEGE MODAL
===================================================== */

function hideCollegeModal() {

    if (!collegeModal) {

        return;
    }


    collegeModal.classList.add(
        "hidden"
    );


    collegeModal.classList.remove(
        "flex"
    );
}


/* =====================================================
   RECENT RECORDS
===================================================== */

function renderRecentRecords() {

    if (!recentRecords) {

        return;
    }


    recentRecords.innerHTML =
        "";


    const records =
        dashboardPeriodData.recent;


    if (
        records.length === 0
    ) {

        recentRecords.innerHTML =
            "<div class=\"rounded-xl bg-gray-50 px-4 py-8 text-center\">" +
                "<p class=\"text-sm text-gray-500\">" +
                    "No violation records for this reporting period." +
                "</p>" +
            "</div>";


        return;
    }


    const container =
        document.createElement(
            "div"
        );


    container.className =
        "space-y-2";


    records.forEach(
        function (violation) {

            const row =
                document.createElement(
                    "div"
                );


            row.className =
                "flex items-center justify-between rounded-xl border border-gray-100 px-4 py-3";


            const left =
                document.createElement(
                    "div"
                );


            const name =
                document.createElement(
                    "p"
                );


            name.className =
                "text-sm font-semibold text-gray-800";


            name.textContent =
                violation.students &&
                violation.students.student_name
                    ? violation.students.student_name
                    : "Unknown Student";


            const course =
                getViolationCourse(
                    violation
                );


            const detail =
                document.createElement(
                    "p"
                );


            detail.className =
                "mt-1 text-xs text-gray-500";


            let detailText =
                violation.violation_type ||
                "Unspecified";


            if (
                course &&
                course.course_code
            ) {

                detailText +=
                    " • " +
                    course.course_code;
            }


            if (
                violation.students &&
                violation.students.year_level
            ) {

                detailText +=
                    " " +
                    violation.students.year_level;
            }


            detail.textContent =
                detailText;


            left.appendChild(
                name
            );


            left.appendChild(
                detail
            );


            const status =
                document.createElement(
                    "span"
                );


            status.className =
                "text-xs font-semibold text-[#006B21]";


            status.textContent =
                violation.status ||
                "Pending";


            row.appendChild(
                left
            );


            row.appendChild(
                status
            );


            container.appendChild(
                row
            );
        }
    );


    recentRecords.appendChild(
        container
    );
}


/* =====================================================
   ESCAPE HTML
===================================================== */

function escapeHtml(value) {

    return String(
        value || ""
    )
        .replace(
            /&/g,
            "&amp;"
        )
        .replace(
            /</g,
            "&lt;"
        )
        .replace(
            />/g,
            "&gt;"
        )
        .replace(
            /"/g,
            "&quot;"
        )
        .replace(
            /'/g,
            "&#039;"
        );
}


/* =====================================================
   REPORT - VIOLATIONS PER TYPE
===================================================== */

function buildTypeReportRows(
    typeCounts
) {

    const types =
        Array.from(typeCounts.keys()).sort();


    if (
        types.length === 0
    ) {

        return (
            "<tr>" +
                "<td colspan=\"2\" class=\"empty\">" +
                    "No violation records." +
                "</td>" +
            "</tr>"
        );
    }


    let rows = "";


    types.forEach(
        function (type) {

            rows +=
                "<tr>" +

                    "<td>" +
                        escapeHtml(
                            type
                        ) +
                    "</td>" +

                    "<td class=\"number\">" +
                        typeCounts.get(type) +
                    "</td>" +

                "</tr>";
        }
    );


    return rows;
}


/* =====================================================
   REPORT - COLLEGE TOTALS
===================================================== */

function buildCollegeReportRows(
    collegeData
) {

    const codes =
        sortedCollegeKeys(collegeData);


    if (
        codes.length === 0
    ) {

        return (
            "<tr>" +
                "<td colspan=\"3\" class=\"empty\">" +
                    "No violation records." +
                "</td>" +
            "</tr>"
        );
    }


    let rows = "";


    codes.forEach(
        function (code) {

            const college =
                collegeData.get(code);


            rows +=
                "<tr>" +

                    "<td>" +
                        escapeHtml(
                            college.code
                        ) +
                    "</td>" +

                    "<td>" +
                        escapeHtml(
                            college.name
                        ) +
                    "</td>" +

                    "<td class=\"number\">" +
                        college.total +
                    "</td>" +

                "</tr>";
        }
    );


    return rows;
}


/* =====================================================
   REPORT - TYPES PER COLLEGE
===================================================== */

function buildCollegeTypeSections(
    collegeData
) {

    const codes =
        sortedCollegeKeys(collegeData);


    if (
        codes.length === 0
    ) {

        return (
            "<p class=\"empty-block\">" +
                "No violation records." +
            "</p>"
        );
    }


    let sections = "";


    codes.forEach(
        function (code) {

            const college =
                collegeData.get(code);


            const types =
                Array.from(college.types.keys()).sort();


            let rows = "";


            types.forEach(
                function (type) {

                    rows +=
                        "<tr>" +

                            "<td>" +
                                escapeHtml(
                                    type
                                ) +
                            "</td>" +

                            "<td class=\"number\">" +
                                college.types.get(type) +
                            "</td>" +

                        "</tr>";
                }
            );


            if (!rows) {

                rows =
                    "<tr>" +

                        "<td colspan=\"2\" class=\"empty\">" +
                            "No violation records." +
                        "</td>" +

                    "</tr>";
            }


            sections +=

                "<div class=\"college-section\">" +

                    "<h3>" +
                        escapeHtml(
                            college.code
                        ) +
                        " - " +
                        escapeHtml(
                            college.name
                        ) +
                    "</h3>" +

                    "<p class=\"college-total\">" +
                        "Total Violations: " +
                        college.total +
                    "</p>" +

                    "<table>" +

                        "<thead>" +

                            "<tr>" +

                                "<th>Violation Type</th>" +

                                "<th>Number of Violations</th>" +

                            "</tr>" +

                        "</thead>" +

                        "<tbody>" +

                            rows +

                        "</tbody>" +

                    "</table>" +

                "</div>";
        }
    );


    return sections;
}


/* =====================================================
   GENERATE REPORT
===================================================== */

function generateReport() {

    if (
        !currentProfile ||
        (
            currentProfile.role !== "oswe_admin" &&
            currentProfile.role !== "oswe_staff"
        )
    ) {

        showToast("You do not have permission to generate reports.", "error");

        return;
    }


    if (!violationsComplete) {
        showToast("Complete violation data is unavailable. Wait for loading to finish or reload the page before generating a report.", "warning");
        return;
    }

    const monthOption =
        reportMonth.options[
            reportMonth.selectedIndex
        ];


    const monthName =
        monthOption
            ? monthOption.textContent
            : "Selected Period";


    const semesterName = selectedSemester.name + " (" + semesters.status(selectedSemester) + ")";


    /*
        1. TOTAL VIOLATIONS
    */

    const total =
        dashboardPeriodData.total;


    /*
        2. NUMBER PER TYPE
    */

    const typeCounts =
        dashboardCounts.types;


    /*
        3. TOTAL PER COLLEGE

        4. NUMBER PER TYPE
           PER COLLEGE
    */

    const collegeData =
        dashboardCounts.colleges;


    const typeRows =
        buildTypeReportRows(
            typeCounts
        );


    const collegeRows =
        buildCollegeReportRows(
            collegeData
        );


    const collegeTypeSections =
        buildCollegeTypeSections(
            collegeData
        );


    const reportWindow =
        window.open(
            "",
            "_blank"
        );


    if (!reportWindow) {

        showToast("Please allow pop-ups to generate the report.", "warning");

        return;
    }


    reportWindow.document.write(

        "<!DOCTYPE html>" +

        "<html>" +

        "<head>" +

            "<meta charset=\"UTF-8\">" +

            "<title>CSUPAK Violation Report</title>" +

            "<style>" +

                "body{" +
                    "font-family:Arial,sans-serif;" +
                    "margin:40px;" +
                    "color:#222;" +
                    "font-size:14px;" +
                "}" +

                "h1{" +
                    "margin:0;" +
                    "color:#006B21;" +
                    "font-size:28px;" +
                "}" +

                "h2{" +
                    "margin-top:6px;" +
                    "margin-bottom:20px;" +
                    "font-size:20px;" +
                "}" +

                "h3{" +
                    "margin-top:0;" +
                    "margin-bottom:5px;" +
                    "font-size:16px;" +
                "}" +

                ".meta{" +
                    "margin:5px 0;" +
                    "color:#555;" +
                "}" +

                ".summary{" +
                    "margin-top:25px;" +
                    "padding:18px;" +
                    "border:1px solid #ddd;" +
                    "border-radius:8px;" +
                "}" +

                ".summary-label{" +
                    "margin:0;" +
                    "color:#555;" +
                    "font-size:13px;" +
                "}" +

                ".summary-number{" +
                    "margin:5px 0 0 0;" +
                    "font-size:32px;" +
                    "font-weight:bold;" +
                    "color:#006B21;" +
                "}" +

                ".section{" +
                    "margin-top:30px;" +
                "}" +

                ".section-title{" +
                    "margin-bottom:10px;" +
                    "font-size:17px;" +
                    "font-weight:bold;" +
                "}" +

                "table{" +
                    "width:100%;" +
                    "border-collapse:collapse;" +
                "}" +

                "th{" +
                    "background:#006B21;" +
                    "color:white;" +
                    "padding:10px;" +
                    "text-align:left;" +
                    "border:1px solid #006B21;" +
                "}" +

                "td{" +
                    "padding:10px;" +
                    "border:1px solid #ddd;" +
                "}" +

                ".number{" +
                    "width:160px;" +
                    "text-align:center;" +
                    "font-weight:bold;" +
                "}" +

                ".empty{" +
                    "padding:20px;" +
                    "text-align:center;" +
                    "color:#777;" +
                "}" +

                ".empty-block{" +
                    "padding:20px;" +
                    "text-align:center;" +
                    "border:1px solid #ddd;" +
                    "color:#777;" +
                "}" +

                ".college-section{" +
                    "margin-top:20px;" +
                    "page-break-inside:avoid;" +
                "}" +

                ".college-total{" +
                    "margin-top:0;" +
                    "margin-bottom:10px;" +
                    "color:#555;" +
                "}" +

                "@media print{" +

                    "body{" +
                        "margin:20px;" +
                    "}" +

                "}" +

            "</style>" +

        "</head>" +

        "<body>" +


            "<h1>CSUPAK</h1>" +

            "<h2>Violation Report</h2>" +


            "<p class=\"meta\">" +
                "<strong>Semester:</strong> " +
                escapeHtml(
                    semesterName
                ) +
            "</p>" +


            "<p class=\"meta\">" +
                "<strong>Reporting period:</strong> " +
                escapeHtml(
                    monthName
                ) +
            "</p>" +



            /* =============================================
               1. TOTAL VIOLATIONS
            ============================================= */

            "<div class=\"summary\">" +

                "<p class=\"summary-label\">" +
                    "Total Violations" +
                "</p>" +

                "<p class=\"summary-number\">" +
                    total +
                "</p>" +

            "</div>" +



            /* =============================================
               2. NUMBER PER TYPE
            ============================================= */

            "<div class=\"section\">" +

                "<div class=\"section-title\">" +
                    "Number of Violations per Type" +
                "</div>" +

                "<table>" +

                    "<thead>" +

                        "<tr>" +

                            "<th>Violation Type</th>" +

                            "<th>Number of Violations</th>" +

                        "</tr>" +

                    "</thead>" +

                    "<tbody>" +

                        typeRows +

                    "</tbody>" +

                "</table>" +

            "</div>" +



            /* =============================================
               3. TOTAL PER COLLEGE
            ============================================= */

            "<div class=\"section\">" +

                "<div class=\"section-title\">" +
                    "Total Violations per College" +
                "</div>" +

                "<table>" +

                    "<thead>" +

                        "<tr>" +

                            "<th>College Code</th>" +

                            "<th>College</th>" +

                            "<th>Total Violations</th>" +

                        "</tr>" +

                    "</thead>" +

                    "<tbody>" +

                        collegeRows +

                    "</tbody>" +

                "</table>" +

            "</div>" +



            /* =============================================
               4. TYPE PER COLLEGE
            ============================================= */

            "<div class=\"section\">" +

                "<div class=\"section-title\">" +
                    "Number of Violations per Type per College" +
                "</div>" +

                collegeTypeSections +

            "</div>" +


            "<script>" +

                "window.onload = function () {" +

                    "window.print();" +

                "};" +

            "</script>" +


        "</body>" +

        "</html>"
    );


    reportWindow.document.close();
}


/* =====================================================
   MONTH
===================================================== */

function canGenerateReport() {
    return currentProfile && ["oswe_admin", "oswe_staff"].includes(currentProfile.role);
}

/* =====================================================
   EVENTS
===================================================== */

semesterPicker.addEventListener("change", () => {
    selectedSemester = semesterCalendar.find(term => String(term.id) === semesterPicker.value);
    hideCollegeModal();
    void refreshDashboardSemester();
});

if (reportMonth) {

    reportMonth.addEventListener(
        "change",
        () => { hideCollegeModal(); void loadViolations(reportMonth.value, false); }
    );
}


if (generateReportButton) {

    generateReportButton.addEventListener(
        "click",
        generateReport
    );
}


if (closeCollegeModal) {

    closeCollegeModal.addEventListener(
        "click",
        hideCollegeModal
    );
}


if (closeCollegeModalBottom) {

    closeCollegeModalBottom.addEventListener(
        "click",
        hideCollegeModal
    );
}


if (collegeModal) {

    collegeModal.addEventListener(
        "click",
        function (event) {

            if (
                event.target ===
                collegeModal
            ) {

                hideCollegeModal();
            }
        }
    );
}


if (logoutButton) {

    logoutButton.addEventListener(
        "click",
        async function () {

            await logout();
        }
    );
}


/* =====================================================
   INITIALIZE
===================================================== */

async function initializeDashboard() {
    showPageStatus("Loading dashboard...");
    renderDashboard();
    try {
        if (!await loadUserProfile()) throw new Error("Profile unavailable.");
        semesterCalendar = await semesters.load();
        const requested = semesters.readReportSelection(location.search);
        selectedSemester = semesters.initializePicker(semesterCalendar, semesterPicker, semesterBanner, currentProfile.role, requested.semesterId);
        await refreshDashboardSemester(String(selectedSemester?.id) === requested.semesterId ? requested.period : undefined);
    } catch (error) {
        dashboardLoading = false;
        showPageStatus(safeNetworkMessage(error));
        violationsComplete = false;
        dashboardPeriodData = null;
        violationsLoadError = "Dashboard and reports are unavailable. Account or semester information could not be loaded. Reload the page to try again.";
        renderDashboard();
    }
}

initializeDashboard();
