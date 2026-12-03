let complaintInitReady = false;
let complaintInitReason = "Loading account information and courses...";
let complaintCoursesReady = false;
let complaintCourseIds = new Set();
let complaintCourseCodes = new Map();
const APPROVED_COMPLAINT_CATEGORIES = [
    "Offenses Against Security",
    "Offenses Against Property",
    "Offenses Against Order",
    "Offenses Involving Dishonesty",
    "Offenses Against Public Morals"
];
const COMPLAINANT_YEAR_LEVELS = ["1st Year", "2nd Year", "3rd Year", "4th Year", "5th Year", "6th Year"];
/* =====================================================
   CSUPAK - ADD COMPLAINT
===================================================== */


/* =====================================================
   ELEMENTS
===================================================== */

const pageContent =
    document.getElementById("pageContent");

const userName =
    document.getElementById("userName");

const userRole =
    document.getElementById("userRole");

const logoutButton =
    document.getElementById("logoutButton");


const complaintsNav =
    document.getElementById("complaintsNav");

const complaintTrackingNav =
    document.getElementById(
        "complaintTrackingNav"
    );

const interviewTrackingNav =
    document.getElementById(
        "interviewTrackingNav"
    );


/* =====================================================
   COMPLAINT FORM
===================================================== */

const complaintForm =
    document.getElementById(
        "complaintForm"
    );

const whatHappened =
    document.getElementById(
        "whatHappened"
    );

/* =====================================================
   CUSTOM OFFENSE CATEGORY DROPDOWN
===================================================== */

const offenseDropdown = document.getElementById("offenseDropdown");
const offenseButton = document.getElementById("offenseDropdownButton");
const offenseLabel = document.getElementById("offenseDropdownLabel");
const offenseMenu = document.getElementById("offenseDropdownMenu");
const offenseArrow = document.getElementById("offenseDropdownArrow");
const offenseOptions = document.querySelectorAll(".offense-dropdown-option");

function toggleOffenseDropdown(show) {
    if (!offenseMenu || !offenseButton || !offenseArrow) return;

    offenseMenu.classList.toggle("hidden", !show);
    offenseButton.setAttribute("aria-expanded", String(show));
    offenseArrow.classList.toggle("rotated", show);
}

if (offenseButton && offenseMenu && whatHappened) {
    offenseButton.addEventListener("click", () => {
        toggleOffenseDropdown(offenseMenu.classList.contains("hidden"));
    });

    offenseOptions.forEach((option) => {
        option.addEventListener("click", () => {
            const value = option.dataset.value;

            if (!APPROVED_COMPLAINT_CATEGORIES.includes(value)) return;

            whatHappened.value = value;
            offenseLabel.textContent = value;
            offenseLabel.classList.remove("text-gray-500");

            offenseOptions.forEach((item) => {
                const selected = item === option;

                item.classList.toggle("selected", selected);
                item.setAttribute("aria-selected", String(selected));

                const check = item.querySelector(".offense-check");
                if (check) check.classList.toggle("hidden", !selected);
            });

            toggleOffenseDropdown(false);
        });
    });

    document.addEventListener("click", (event) => {
        if (offenseDropdown && !offenseDropdown.contains(event.target)) {
            toggleOffenseDropdown(false);
        }
    });
}

const whoInvolved =
    document.getElementById(
        "whoInvolved"
    );

const incidentDatetime =
    document.getElementById(
        "incidentDatetime"
    );

const locationInput =
    document.getElementById(
        "location"
    );

const howHappened =
    document.getElementById(
        "howHappened"
    );

const otherDetails =
    document.getElementById(
        "otherDetails"
    );

const complainantName =
    document.getElementById(
        "complainantName"
    );

const complainantStudentId =
    document.getElementById(
        "complainantStudentId"
    );

const complainantCourseId = document.getElementById("complainantCourseId");
const complaineeProgram = document.getElementById("complaineeProgram");
const complaineeIncidentRow = document.getElementById("complaineeIncidentRow");
const complaineeExternalAffiliationField = document.getElementById("complaineeExternalAffiliationField");
const complaineeExternalAffiliation = document.getElementById("complaineeExternalAffiliation");
const OTHERS_PROGRAM_VALUE = "__others__";

const complainantYearLevel = document.getElementById("complainantYearLevel");

const complainantCellphone =
    document.getElementById(
        "complainantCellphone"
    );

const complainantResidenceTel =
    document.getElementById(
        "complainantResidenceTel"
    );

const complainantAddress =
    document.getElementById(
        "complainantAddress"
    );

const dateReported =
    document.getElementById(
        "dateReported"
    );

const receivedBy =
    document.getElementById(
        "receivedBy"
    );

const clearFormButton =
    document.getElementById(
        "clearFormButton"
    );

const submitComplaintButton =
    document.getElementById(
        "submitComplaintButton"
    );

const formMessage =
    document.getElementById(
        "formMessage"
    );


/* =====================================================
   CALL SLIP
===================================================== */

const callSlipOption =
    document.getElementById(
        "callSlipOption"
    );

const addCallSlipCheckbox =
    document.getElementById(
        "addCallSlipCheckbox"
    );

const callSlipFields =
    document.getElementById(
        "callSlipFields"
    );

const callStudentName =
    document.getElementById(
        "callStudentName"
    );

const callCourseYear =
    document.getElementById(
        "callCourseYear"
    );

const callDate =
    document.getElementById(
        "callDate"
    );

const callNumber =
    document.getElementById(
        "callNumber"
    );

const scheduleType =
    document.getElementById(
        "scheduleType"
    );

const scheduledDate =
    document.getElementById(
        "scheduledDate"
    );

const scheduledTime =
    document.getElementById(
        "scheduledTime"
    );

const callRemarks =
    document.getElementById(
        "callRemarks"
    );


/* =====================================================
   GLOBAL DATA
===================================================== */

let currentProfile = null;
let isSavingComplaint = false;
let complaintSubmission;
let refreshComplaintRecovery = () => {};

function validateCallSlipFields() {
    const validDate = value => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const date = new Date(value + "T00:00:00Z");
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    };
    const invalid = (field, message) => {
        showMessage(message, false);
        field.focus();
        return false;
    };
    if (!callDate.value.trim()) return invalid(callDate, "Please enter the Call Slip date.");
    if (!validDate(callDate.value)) return invalid(callDate, "Please enter a valid Call Slip date.");
    if (!["1", "2", "3"].includes(callNumber.value)) return invalid(callNumber, "Please select Call Number 1, 2, or 3.");
    if (!["At Once", "After Class Period", "During Vacant Time", "Specific Date / Time"].includes(scheduleType.value)) {
        return invalid(scheduleType, "Please select a supported schedule.");
    }
    if (scheduleType.value === "Specific Date / Time" && (!scheduledDate.value || !scheduledTime.value)) {
        return invalid(!scheduledDate.value ? scheduledDate : scheduledTime,
            "Please enter the scheduled date and time for Specific Date / Time.");
    }
    if (scheduledDate.value && !validDate(scheduledDate.value)) return invalid(scheduledDate, "Please enter a valid scheduled date.");
    if (scheduledTime.value && !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?$/.test(scheduledTime.value)) {
        return invalid(scheduledTime, "Please enter a valid scheduled time.");
    }
    return true;
}

function updateComplaineeAffiliationField() {
    const isOthers = complaineeProgram.value === OTHERS_PROGRAM_VALUE;

    complaineeExternalAffiliationField.classList.toggle("hidden", !isOthers);
    complaineeIncidentRow.classList.toggle("has-external", isOthers);
    complaineeExternalAffiliation.required = isOthers;
    complaineeExternalAffiliation.disabled = isSavingComplaint || !isOthers;

    if (!isOthers) {
        complaineeExternalAffiliation.value = "";
        complaineeExternalAffiliation.setCustomValidity("");
    }
}

function updateComplaintFormState() {
    [whatHappened, whoInvolved, incidentDatetime, locationInput, howHappened,
        otherDetails, complainantName, complainantStudentId, complainantYearLevel, complainantCourseId,
        complaineeProgram, complainantCellphone, complainantResidenceTel, complainantAddress, dateReported]
        .forEach(field => { field.disabled = isSavingComplaint; });
    [callStudentName, callCourseYear, callDate, callNumber, scheduleType,
        scheduledDate, scheduledTime, callRemarks].forEach(field => { field.disabled = isSavingComplaint; });
    if (addCallSlipCheckbox) {
        addCallSlipCheckbox.disabled = isSavingComplaint;
    }
    if (callSlipFields) callSlipFields.classList.toggle("hidden", !addCallSlipCheckbox?.checked);
    complainantCourseId.disabled = isSavingComplaint || !complaintCoursesReady;
    complaineeProgram.disabled = isSavingComplaint || !complaintCoursesReady;
    updateComplaineeAffiliationField();
    submitComplaintButton.disabled = isSavingComplaint || !complaintInitReady;
    submitComplaintButton.textContent = isSavingComplaint ? "Saving..." : "Save Complaint";
    clearFormButton.disabled = isSavingComplaint;
}

function resetComplaintForm() {
    complaintForm.reset();
    for (const [field] of requiredComplaintFields()) field.setCustomValidity("");
    if (complaintCoursesReady) complainantCourseId.value = "";
    complainantYearLevel.value = "";
    if (receivedBy) receivedBy.value = currentProfile ? currentProfile.full_name : "";
    setToday();
    updateComplaintFormState();
}

/* =====================================================
   ROLE DISPLAY
===================================================== */

function getRoleName(role) {

    if (role === "oswe_admin") {

        return "OSWE Administrator";
    }


    if (role === "oswe_staff") {

        return "OSWE Staff";
    }


    return "Authorized User";
}


/* =====================================================
   TODAY
===================================================== */

function setToday() {

    const today =
        new Date();


    const year =
        today.getFullYear();


    const month =
        String(
            today.getMonth() + 1
        ).padStart(
            2,
            "0"
        );


    const day =
        String(
            today.getDate()
        ).padStart(
            2,
            "0"
        );


    const value =
        year +
        "-" +
        month +
        "-" +
        day;


    if (dateReported) {

        dateReported.value =
            value;
    }


    if (callDate) {

        callDate.value = "";
    }
    // Require explicit Call Slip values instead of accepting untouched defaults.
    if (callNumber) callNumber.selectedIndex = -1;
    if (scheduleType) scheduleType.selectedIndex = -1;
}


/* =====================================================
   LOAD PROFILE
===================================================== */

async function loadProfile() {

    const userResult =
        await supabaseClient
            .auth
            .getUser();


    requireUserResult(userResult);


    const profileResult =
        await supabaseClient
            .from("profiles")
            .select(
                "full_name, role"
            )
            .eq(
                "id",
                userResult.data.user.id
            )
            .single();


    if (profileResult.error) throw profileResult.error;


    currentProfile =
        profileResult.data;
    complaintSubmission = createSubmissionSession("complaint", userResult.data.user.id);


    /*
        ADD COMPLAINT ACCESS

        OSWE Admin: YES
        OSWE Staff: YES
        Security: NO
    */

    if (
        currentProfile.role !==
            "oswe_admin" &&
        currentProfile.role !==
            "oswe_staff"
    ) {

        window.location.href =
            "dashboard.html";

        return false;
    }


    /*
        USER INFORMATION
    */

    if (userName) {

        userName.textContent =
            currentProfile.full_name;
    }


    if (userRole) {

        userRole.textContent =
            getRoleName(
                currentProfile.role
            );
    }


    if (receivedBy) {

        receivedBy.value =
            currentProfile.full_name;
    }


    /*
        ADD COMPLAINT

        Both Staff and Admin
    */

    if (complaintsNav) {

        complaintsNav
            .classList
            .remove(
                "hidden"
            );

        complaintsNav
            .classList
            .add(
                "flex"
            );
    }


    /*
        INTERVIEW TRACKING

        Both Staff and Admin
    */

    if (interviewTrackingNav) {

        interviewTrackingNav
            .classList
            .remove(
                "hidden"
            );

        interviewTrackingNav
            .classList
            .add(
                "flex"
            );
    }


    /*
        ADD CALL SLIP WHILE
        CREATING COMPLAINT

        Both Staff and Admin
    */

    if (callSlipOption) {

        callSlipOption
            .classList
            .remove(
                "hidden"
            );
    }


    /*
        COMPLAINT TRACKING

        ADMIN ONLY
    */

    if (
        currentProfile.role ===
        "oswe_admin"
    ) {

        if (complaintTrackingNav) {

            complaintTrackingNav
                .classList
                .remove(
                    "hidden"
                );

            complaintTrackingNav
                .classList
                .add(
                    "flex"
                );
        }

    } else {

        if (complaintTrackingNav) {

            complaintTrackingNav
                .classList
                .add(
                    "hidden"
                );

            complaintTrackingNav
                .classList
                .remove(
                    "flex"
                );
        }
    }


    /*
        SHOW PAGE ONLY AFTER
        ROLE HAS BEEN VERIFIED
    */

    if (pageContent) {

        pageContent.classList.remove(
            "hidden"
        );
    }


    return true;
}


/* =====================================================
   MESSAGE
===================================================== */

function showMessage(
    message,
    success
) {

    if (!formMessage) {

        return;
    }


    formMessage.className =
        "mt-6 rounded-xl px-4 py-3 text-sm";


    if (success) {

        formMessage.classList.add(
            "bg-green-50",
            "text-green-700"
        );

    } else {

        formMessage.classList.add(
            "bg-red-50",
            "text-red-700"
        );
    }


    formMessage.textContent =
        message;
}


/* =====================================================
   HIDE MESSAGE
===================================================== */

function hideMessage() {

    if (!formMessage) {

        return;
    }


    formMessage.classList.add(
        "hidden"
    );


    formMessage.textContent =
        "";
}


/* =====================================================
   CREATE CALL SLIP
===================================================== */

/* =====================================================
   SAVE COMPLAINT
===================================================== */

// HTML required does not reject whitespace in text controls; keep native and JS feedback aligned.
function requiredComplaintFields() {
    return [
        [whoInvolved, "Who Was Involved"],
        [incidentDatetime, "When"],
        [locationInput, "Where"],
        [howHappened, "How"],
        [complainantName, "Complainant Name"],
        [complainantStudentId, "Student ID"]
    ];
}
function updateRequiredComplaintValidity(field, label) {
    const invalid = !!field.value && !field.value.trim();
    field.setCustomValidity(invalid ? "Please complete " + label + "." : "");
}
function validateRequiredComplaintFields() {
    for (const [field, label] of requiredComplaintFields()) {
        updateRequiredComplaintValidity(field, label);
        if (!field.value.trim()) {
            showMessage("Please complete " + label + ".", false);
            field.focus();
            return false;
        }
    }
    return true;
}

function validateComplaineeSelection() {
    const selection = complaineeProgram.value;
    complaineeProgram.setCustomValidity("");
    complaineeExternalAffiliation.setCustomValidity("");

    if (!selection) {
        showMessage("Please select the complainee's program, or choose Others.", false);
        complaineeProgram.focus();
        return null;
    }

    if (selection === OTHERS_PROGRAM_VALUE) {
        const affiliation = complaineeExternalAffiliation.value.trim();
        if (!affiliation) {
            complaineeExternalAffiliation.setCustomValidity("Please enter the person's organization or origin.");
            showMessage("Please enter the complainee's organization or origin.", false);
            complaineeExternalAffiliation.focus();
            return null;
        }
        return { courseId: null, externalAffiliation: affiliation };
    }

    if (!complaintCourseIds.has(selection)) {
        showMessage("Please select a complainee program from the loaded list, or choose Others.", false);
        complaineeProgram.focus();
        return null;
    }

    return { courseId: selection, externalAffiliation: null };
}

async function saveComplaint(event) {
    event.preventDefault();
    if (isSavingComplaint) return;
    if (!complaintInitReady || !complaintSubmission) { showMessage(complaintInitReason, false); return; }
    if (!["oswe_admin", "oswe_staff"].includes(currentProfile.role)) return;
    const needsCallSlip = addCallSlipCheckbox?.checked;
    let incidentTimestamp = null;
    hideMessage();
    let selectedCourseId = null;
    let selectedComplaineeCourseId = null;
    let selectedComplaineeExternalAffiliation = null;
    let courseYearSnapshot = null;
    let selectedCategory = null;
    if (!validateRequiredComplaintFields()) return;
    if (!complaintCoursesReady) {
        showMessage("Courses are unavailable. Reload before saving a new complaint.", false);
        return;
    }
    const complaineeSelection = validateComplaineeSelection();
    if (!complaineeSelection) return;
    selectedComplaineeCourseId = complaineeSelection.courseId;
    selectedComplaineeExternalAffiliation = complaineeSelection.externalAffiliation;

    selectedCourseId = complainantCourseId.value || null;
    if (selectedCourseId !== null && !complaintCourseIds.has(selectedCourseId)) {
        showMessage("Please select a course from the loaded list, or choose Unmapped / Not applicable.", false);
        complainantCourseId.focus();
        return;
    }
    if (!COMPLAINANT_YEAR_LEVELS.includes(complainantYearLevel.value)) {
        showMessage("Please select a valid year level.", false);
        complainantYearLevel.focus();
        return;
    }
    courseYearSnapshot = selectedCourseId === null
        ? complainantYearLevel.value
        : complaintCourseCodes.get(selectedCourseId) + " - " + complainantYearLevel.value;
    if (incidentDatetime.value) {
        const value = incidentDatetime.value;
        const match = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?$/.exec(value);
        const incidentDate = new Date(value + "+08:00");
        const manilaDate = new Date(incidentDate.getTime() + 8 * 60 * 60 * 1000);
        if (!match || !Number.isFinite(incidentDate.getTime()) ||
            manilaDate.getUTCFullYear() !== Number(match[1]) ||
            manilaDate.getUTCMonth() + 1 !== Number(match[2]) ||
            manilaDate.getUTCDate() !== Number(match[3])) {
            showMessage("Please enter a valid incident date and time.", false);
            incidentDatetime.focus();
            return;
        }
        incidentTimestamp = incidentDate.toISOString();
    }
    selectedCategory = whatHappened.value;
    if (!APPROVED_COMPLAINT_CATEGORIES.includes(selectedCategory)) {
        showMessage("Please select a valid offense category.", false);
        whatHappened.focus();
        return;
    }
    const reportedDate = new Date(dateReported.value + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateReported.value) || !Number.isFinite(reportedDate.getTime()) ||
        reportedDate.toISOString().slice(0, 10) !== dateReported.value) {
        showMessage("Please enter a valid date reported.", false);
        dateReported.focus();
        return;
    }
    if (needsCallSlip && !validateCallSlipFields()) return;
    isSavingComplaint = true;
    updateComplaintFormState();
    let operationId;
    try {
        const record = {
        p_what_happened:
            selectedCategory,

        p_complaint_category:
            selectedCategory,

        p_who_involved:
            whoInvolved
                .value
                .trim() ||
            null,

        p_incident_datetime:
            incidentTimestamp,

        p_location:
            locationInput
                .value
                .trim() ||
            null,

        p_how_happened:
            howHappened
                .value
                .trim() ||
            null,

        p_other_details:
            otherDetails
                .value
                .trim() ||
            null,

        p_complainant_name:
            complainantName
                .value
                .trim() ||
            null,

        p_complainant_course_year_major:
            courseYearSnapshot,

        p_complainant_student_id:
            complainantStudentId
                .value
                .trim() ||
            null,

        p_complainant_address:
            complainantAddress
                .value
                .trim() ||
            null,

        p_complainant_residence_tel:
            complainantResidenceTel
                .value
                .trim() ||
            null,

        p_complainant_cellphone:
            complainantCellphone
                .value
                .trim() ||
            null,

        p_date_reported:
            dateReported.value,

        p_complainant_course_id:
            selectedCourseId,

        p_complainee_course_id:
            selectedComplaineeCourseId,

        p_complainee_external_affiliation:
            selectedComplaineeExternalAffiliation
        };
        const call = needsCallSlip ? {
            call_number: Number(callNumber.value), date: callDate.value, student_name: callStudentName.value.trim() || null,
            course_year: callCourseYear.value.trim() || null, schedule_type: scheduleType.value,
            scheduled_date: scheduledDate.value || null, scheduled_time: scheduledTime.value || null,
            remarks: callRemarks.value.trim() || null,
        } : null;
        operationId = await complaintSubmission.begin(record, call);
        const { data, error } = await supabaseClient.rpc("submit_complaint_record", {
            p_operation_id: operationId, p_record: record, p_call: call,
        });
        if (error) {
            await complaintSubmission.clearRejected(operationId, error);
            throw error;
        }
        if (data?.operation_id !== operationId || data.state !== "completed" || !data.record_id) throw new Error();
        complaintSubmission.finish(operationId);
        resetComplaintForm();
        showToast("Complaint #" + data.record_id + " saved" + (data.call_slip_id ? " with Call Slip #" + data.call_slip_id : "") + ".", "success");
    } catch (error) {
        showMessage(error.message?.startsWith("An earlier submission") ? error.message :
            "Complaint save was not confirmed. Your form is unchanged. Retry the same details or check Submission recovery.", false);
    } finally {
        isSavingComplaint = false;
        updateComplaintFormState();
        refreshComplaintRecovery();
    }
}

addCallSlipCheckbox?.addEventListener("change", updateComplaintFormState);

function clearComplaintForm() {
    if (isSavingComplaint) return;
    try {
        if (complaintSubmission?.pending()) {
            showMessage("Review or cancel the pending request in Submission recovery before clearing the form.", false);
            return;
        }
    } catch { showMessage("Submission recovery is unavailable in this browser.", false); return; }
    resetComplaintForm();
    hideMessage();
}

function acknowledgeComplaint(receipt) {
    complaintSubmission.finish(receipt.operation_id);
    resetComplaintForm();
    hideMessage();
    refreshComplaintRecovery();
}

function cancelComplaint(receipt) {
    confirmSubmissionCancellation("complaint", async () => {
        if (isSavingComplaint) return;
        isSavingComplaint = true;
        updateComplaintFormState();
        try {
            const { data, error } = await cancelRecordSubmission("complaint", receipt.operation_id);
            if (error || !data) throw new Error();
            if (data.state === "completed") {
                showToast("The complaint already saved. Review its receipt before clearing the form.", "info");
            } else {
                acknowledgeComplaint(data);
                showToast("Complaint draft cancelled.", "info");
            }
        } catch { showMessage("Cancellation could not be confirmed. Check Submission recovery before starting over.", false); }
        finally { isSavingComplaint = false; updateComplaintFormState(); refreshComplaintRecovery(); }
    });
}

/* =====================================================
   EVENTS
===================================================== */

if (complaintForm) {

    complaintForm.addEventListener(
        "submit",
        saveComplaint
    );
}


if (clearFormButton) {

    clearFormButton.addEventListener(
        "click",
        clearComplaintForm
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

async function loadComplaintCourses() {
    complaintCoursesReady = false;
    complaintCourseIds = new Set();
    complaintCourseCodes = new Map();
    const result = await supabaseClient.from("courses")
        .select("id, course_code, course_name")
        .order("course_code", { ascending: true });
    if (result.error) throw result.error;
    if (!Array.isArray(result.data)) throw new Error("Invalid course list.");
    const options = [];
    for (const course of result.data) {
        // Never round a bigint through Number; reject numeric IDs already outside its safe range.
        const id = String(course?.id ?? "");
        if (!/^[1-9]\d*$/.test(id) ||
            (typeof course.id === "number" && !Number.isSafeInteger(course.id)) ||
            complaintCourseIds.has(id) || typeof course.course_code !== "string" || typeof course.course_name !== "string") {
            throw new Error("Invalid course returned.");
        }
        complaintCourseIds.add(id);
        complaintCourseCodes.set(id, course.course_code);
        const option = document.createElement("option");
        option.value = id;
        option.textContent = course.course_code + " - " + course.course_name;
        options.push(option);
    }
    const blank = document.createElement("option");
    blank.value = "";
    blank.textContent = "Unmapped / Not applicable";
    complainantCourseId.replaceChildren(blank, ...options.map(option => option.cloneNode(true)));
    complainantCourseId.value = "";

    const programPrompt = document.createElement("option");
    programPrompt.value = "";
    programPrompt.textContent = "Select a CSU program or choose Others";

    const others = document.createElement("option");
    others.value = OTHERS_PROGRAM_VALUE;
    others.textContent = "Others (not affiliated with CSU)";

    complaineeProgram.replaceChildren(
        programPrompt,
        ...options.map(option => option.cloneNode(true)),
        others
    );
    complaineeProgram.value = "";
    complaintCoursesReady = true;
}

async function initialize() {
    setToday();
    updateComplaintFormState();
    showMessage(complaintInitReason, false);
    try {
        if (!await loadProfile()) throw new Error("Account unavailable.");
        await loadComplaintCourses();
        complaintInitReady = true;
        refreshComplaintRecovery = mountSubmissionRecovery(complaintForm, "complaint", complaintSubmission, {
            busy: () => isSavingComplaint, cancel: cancelComplaint, acknowledge: acknowledgeComplaint,
        });
        complaintInitReason = "";
        hideMessage();
    } catch (error) {
        if (!complaintCoursesReady) complainantCourseId.options[0].textContent = "Courses unavailable ? reload to retry";
        if (!complaintCoursesReady) complaineeProgram.options[0].textContent = "Programs unavailable ? reload to retry";
        complaintInitReason = safeNetworkMessage(error, "Complaints are unavailable. Account information or courses could not be loaded. Reload to try again.");
        showMessage(complaintInitReason, false);
    } finally { updateComplaintFormState(); }
}


for (const [field, label] of requiredComplaintFields()) {
    field.addEventListener("input", () => updateRequiredComplaintValidity(field, label));
}

complaineeProgram.addEventListener("change", () => {
    complaineeProgram.setCustomValidity("");
    updateComplaineeAffiliationField();
});

complaineeExternalAffiliation.addEventListener("input", () => {
    if (complaineeExternalAffiliation.value.trim()) {
        complaineeExternalAffiliation.setCustomValidity("");
    }
});

initialize();
