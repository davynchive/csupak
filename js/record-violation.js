let recordInitReady = false;
let recordInitReason = "Loading account, semester, and courses...";
/* =====================================================
   CSUPAK - RECORD VIOLATION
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
   STUDENT
===================================================== */

const studentId =
    document.getElementById("studentId");

const studentName =
    document.getElementById("studentName");

const courseId =
    document.getElementById("courseId");

const yearLevel =
    document.getElementById("yearLevel");


/* =====================================================
   VIOLATION
===================================================== */

const violationForm =
    document.getElementById(
        "violationForm"
    );

const violationType =
    document.getElementById(
        "violationType"
    );

const specifyViolationContainer =
    document.getElementById("specifyViolationContainer");

const specifyViolation =
    document.getElementById("specifyViolation");

function updateSpecifyViolation() {
    const isOther = violationType.value === "Others";
    specifyViolationContainer.classList.toggle("hidden", !isOther);
    specifyViolation.required = isOther;
    if (!isOther) specifyViolation.value = "";
}

const locationInput =
    document.getElementById(
        "location"
    );

const caughtBy =
    document.getElementById(
        "caughtBy"
    );

const dateTime =
    document.getElementById(
        "dateTime"
    );

const remarks =
    document.getElementById(
        "remarks"
    );


/* =====================================================
   PHOTO
===================================================== */

const photoInput =
    document.getElementById(
        "photoInput"
    );

const photoPreviewContainer =
    document.getElementById(
        "photoPreviewContainer"
    );

const photoPreview =
    document.getElementById(
        "photoPreview"
    );

const photoName =
    document.getElementById(
        "photoName"
    );

const photoSize =
    document.getElementById(
        "photoSize"
    );

const removePhotoButton =
    document.getElementById(
        "removePhotoButton"
    );


/* =====================================================
   ACTIONS
===================================================== */

const formMessage =
    document.getElementById(
        "formMessage"
    );

const clearButton =
    document.getElementById(
        "clearButton"
    );

const submitButton =
    document.getElementById(
        "submitButton"
    );


/* =====================================================
   GLOBAL DATA
===================================================== */

let currentUser = null;

let currentProfile = null;

let semesterCalendar = [];
const semesterBanner = document.getElementById("semesterBanner");
const incidentSemester = document.getElementById("incidentSemester");
const lateIntakeFields = document.getElementById("lateIntakeFields");
const lateIntakeReason = document.getElementById("lateIntakeReason");
const semesterErrors = {
    P7301: "The incident date is outside the configured semester dates.",
    P7302: "Only OSWE administrators can record a late incident in a closed semester.",
    P7303: "Enter a reason for recording this incident after the semester closed.",
    P7304: "This semester has not been activated.",
};

let selectedPhoto = null;
let pendingEvidence = null;
let violationSubmission;
let refreshViolationRecovery = () => {};
let isSaving = false;

let courses = [];


/* =====================================================
   CONSTANTS
===================================================== */

const MAX_PHOTO_SIZE =
    2 * 1024 * 1024;


const ALLOWED_PHOTO_TYPES = [
    "image/jpeg",
    "image/png",
    "image/webp"
];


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
   LOAD USER
===================================================== */

async function loadUser() {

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


    if (
        currentProfile.role !==
            "security_office" &&
        currentProfile.role !==
            "oswe_staff" &&
        currentProfile.role !==
            "oswe_admin"
    ) {

        window.location.href =
            "dashboard.html";

        return false;
    }


    userName.textContent =
        currentProfile.full_name;


    userRole.textContent =
        getRoleDisplayName(
            currentProfile.role
        );


    applyNavigationPermissions();


    pageContent.classList.remove(
        "hidden"
    );


    return true;
}


/* =====================================================
   NAVIGATION
===================================================== */

function applyNavigationPermissions() {
    if (!currentProfile) {
        return;
    }

    // Hide role-specific navigation links first.
    hideNav(complaintsNav);
    hideNav(complaintTrackingNav);
    hideNav(interviewTrackingNav);

    // Admin and staff can access Complaints and Interview Tracking.
    if (
        currentProfile.role === "oswe_admin" ||
        currentProfile.role === "oswe_staff"
    ) {
        showNav(complaintsNav);
        showNav(interviewTrackingNav);
    }

    // Only admin can access Complaint Tracking.
    if (currentProfile.role === "oswe_admin") {
        showNav(complaintTrackingNav);
    }
}

function showNav(element) {
    if (!element) return;

    element.classList.remove("hidden");
    element.classList.add("flex");
}

function hideNav(element) {
    if (!element) return;

    element.classList.add("hidden");
    element.classList.remove("flex");
}

/* =====================================================
   SEMESTER CALENDAR
===================================================== */

async function loadSemesterCalendar() {
    semesterCalendar = await semesters.load();
    semesterBanner.hidden = semesterCalendar.some(term => term.is_active);
    semesterBanner.querySelector("a").hidden = currentProfile.role !== "oswe_admin";
}

function refreshIncidentSemester() {
    const date = semesters.day(dateTime.value.slice(0, 10));
    const choice = semesters.intake(semesterCalendar, date, currentProfile?.role);
    if (recordInitReady) {
        const label = choice.term ? semesters.label(choice.term) + " (" + semesters.status(choice.term) + ")" : "";
        incidentSemester.textContent = [label, choice.message].filter(Boolean).join(". ");
    }
    lateIntakeFields.hidden = !choice.needsReason;
    return choice;
}

/* =====================================================
   LOAD COURSES
===================================================== */

async function loadCourses() {

    const result =
        await supabaseClient
            .from("courses")
            .select(
                "id, course_code, course_name, colleges(college_name)"
            )
            .order(
                "course_code",
                {
                    ascending: true
                }
            );


    if (result.error) throw result.error;


    courses =
        result.data || [];


    courseId.innerHTML =
        "";


    const defaultOption =
        document.createElement(
            "option"
        );


    defaultOption.value =
        "";


    if (
        courses.length === 0
    ) {

        defaultOption.textContent =
            "No courses available";

    } else {

        defaultOption.textContent =
            "Select course";
    }


    courseId.appendChild(
        defaultOption
    );


    courses.forEach(
        function (course) {

            const option =
                document.createElement(
                    "option"
                );


            option.value =
                course.id;


            option.textContent =
                course.course_code +
                " - " +
                course.course_name;


            courseId.appendChild(
                option
            );
        }
    );


    return true;
}


/* =====================================================
   CURRENT DATE/TIME
===================================================== */

function setCurrentDateTime() {
    const dateTime = document.getElementById("dateTime");

    const now = new Date();

    const formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Manila",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
    });

    const parts = formatter.formatToParts(now);
    const values = {};

    parts.forEach(part => {
        if (part.type !== "literal") {
            values[part.type] = part.value;
        }
    });

    dateTime.value =
        `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}


/* =====================================================
   PHOTO VALIDATION
===================================================== */

function validatePhoto(file) {

    if (!file) {

        return true;
    }


    if (
        !ALLOWED_PHOTO_TYPES.includes(
            file.type
        )
    ) {

        showMessage(
            "Only JPG, PNG, and WEBP images are allowed.",
            false
        );


        return false;
    }


    if (
        file.size >
        MAX_PHOTO_SIZE
    ) {

        showMessage(
            "The selected photo is larger than 2 MB.",
            false
        );


        return false;
    }


    return true;
}


/* =====================================================
   PHOTO PREVIEW
===================================================== */

function showPhotoPreview(file) {

    const reader =
        new FileReader();


    reader.addEventListener(
        "load",
        function () {

            photoPreview.src =
                reader.result;


            photoName.textContent =
                file.name;


            photoSize.textContent =
                formatFileSize(
                    file.size
                );


            photoPreviewContainer
                .classList
                .remove(
                    "hidden"
                );
        }
    );


    reader.readAsDataURL(
        file
    );
}


/* =====================================================
   REMOVE PHOTO
===================================================== */

function removeSelectedPhoto(force = false) {
    if (isSaving && force !== true) return;

    selectedPhoto =
        null;


    photoInput.value =
        "";


    photoPreview.src =
        "";


    photoName.textContent =
        "";


    photoSize.textContent =
        "";


    photoPreviewContainer
        .classList
        .add(
            "hidden"
        );
    if (pendingEvidence !== null) {
        showMessage("Select the original photo or try completing the staged evidence without another upload.", false);
    }

}


/* =====================================================
   FILE SIZE
===================================================== */

function formatFileSize(bytes) {

    if (
        bytes <
        1024
    ) {

        return (
            bytes +
            " bytes"
        );
    }


    if (
        bytes <
        1024 * 1024
    ) {

        return (
            (
                bytes / 1024
            ).toFixed(
                1
            ) +
            " KB"
        );
    }


    return (
        (
            bytes /
            (
                1024 *
                1024
            )
        ).toFixed(
            2
        ) +
        " MB"
    );
}


/* =====================================================
   MESSAGE
===================================================== */

function showMessage(
    message,
    success
) {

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

    formMessage.classList.add(
        "hidden"
    );


    formMessage.textContent =
        "";
}


/* =====================================================
   FIND OR CREATE STUDENT
===================================================== */

function lookupStudent(id) {
    return supabaseClient.from("students")
        .select("id, student_id, student_name, course_id, year_level, college")
        .eq("student_id", id)
        .maybeSingle();
}

const studentLookupDialog = document.getElementById("studentLookupDialog");
const studentLookupStatus = document.getElementById("studentLookupStatus");
const studentLookupProfileNote = document.getElementById("studentLookupProfileNote");
const handledStudentIds = new Map();
const filledStudentFields = new Map();
let studentLookupTimer, studentLookupOffer, studentLookupFocus;
let studentLookupVersion = 0;
let pendingLookupVersion = -1;
let lookupInputId = studentId.value.trim();

function invalidateStudentLookup() {
    clearTimeout(studentLookupTimer);
    studentLookupVersion++;
}

function syncStudentLookupId() {
    const id = studentId.value.trim();
    if (id === lookupInputId) return id;
    lookupInputId = id;
    invalidateStudentLookup();
    studentLookupStatus.textContent = "";
    studentLookupProfileNote.hidden = handledStudentIds.get(id) !== true;
    for (const [field, value] of filledStudentFields) {
        if (field.value === value) field.value = "";
    }
    filledStudentFields.clear();
    if (studentLookupDialog.open) studentLookupDialog.close();
    return id;
}

function scheduleStudentLookup() {
    const id = syncStudentLookupId();
    clearTimeout(studentLookupTimer);
    if (!recordInitReady || isSaving || pendingEvidence !== null || !id || /[\u0000-\u001f\u007f]/.test(id) ||
        !studentId.validity.valid || handledStudentIds.has(id) || pendingLookupVersion === studentLookupVersion) return;
    const version = studentLookupVersion;
    studentLookupTimer = setTimeout(() => findStudentForAutofill(id, version), 250);
}

async function findStudentForAutofill(id, version) {
    const isCurrent = () => version === studentLookupVersion && !isSaving && pendingEvidence === null && studentId.value.trim() === id;
    if (!isCurrent()) return;
    pendingLookupVersion = version;
    try {
        const { data, error } = await lookupStudent(id);
        if (!isCurrent()) return;
        if (error) throw error;
        handledStudentIds.set(id, Boolean(data));
        studentLookupStatus.textContent = "";
        if (!data) return;
        studentLookupProfileNote.hidden = false;

        const course = courses.find(item => String(item.id) === String(data.course_id));
        const year = Array.from(yearLevel.options).find(option => option.value && option.value === String(data.year_level));
        const updates = new Map([[studentName, data.student_name], [courseId, course ? String(course.id) : ""], [yearLevel, year?.value]]);
        for (const [field, value] of updates) if (!value?.trim()) updates.delete(field);
        const preview = {
            lookupPreviewId: data.student_id,
            lookupPreviewName: data.student_name,
            lookupPreviewCollege: course?.colleges?.college_name || data.college,
            lookupPreviewCourse: course ? `${course.course_code} - ${course.course_name}` : "",
            lookupPreviewYear: year?.textContent.trim()
        };
        for (const [key, value] of Object.entries(preview)) {
            document.getElementById(key).textContent = value || "Not available";
        }
        document.getElementById("studentLookupConflict").hidden = !Array.from(updates).some(([field, value]) =>
            field.value.trim() && field.value.trim() !== value.trim());
        studentLookupOffer = { id, updates };
        studentLookupFocus = document.activeElement;
        studentLookupDialog.showModal();
    } catch {
        if (isCurrent()) studentLookupStatus.textContent = "Student lookup is unavailable. You can continue entering details manually.";
    } finally {
        if (pendingLookupVersion === version) pendingLookupVersion = -1;
    }
}

studentId.addEventListener("input", syncStudentLookupId);
studentId.addEventListener("blur", scheduleStudentLookup);
studentId.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    studentName.focus();
    scheduleStudentLookup();
});
for (const field of [studentName, courseId, yearLevel]) {
    field.addEventListener("input", () => filledStudentFields.delete(field));
    field.addEventListener("change", () => filledStudentFields.delete(field));
}
document.getElementById("enterStudentManually").addEventListener("click", () => studentLookupDialog.close());
document.getElementById("useExistingStudent").addEventListener("click", () => {
    const offer = studentLookupOffer;
    if (offer?.id === studentId.value.trim()) {
        for (const [field, value] of offer.updates) {
            if (field.value !== value) filledStudentFields.set(field, value);
            field.value = value;
        }
        studentLookupFocus = studentName;
        studentLookupDialog.close();
        showToast("Student details successfully filled.", "success");
        return;
    }
    studentLookupDialog.close();
});
studentLookupDialog.addEventListener("close", () => {
    studentLookupOffer = null;
    const focus = studentLookupFocus;
    studentLookupFocus = null;
    if (!isSaving) (focus?.isConnected && focus !== document.body && !focus.disabled ? focus : studentName).focus();
});

async function advanceEvidence(receipt, photo) {
    const operationId = receipt.operation_id;
    const finish = () => supabaseClient.rpc("submit_violation_record", { p_operation_id: operationId });
    const first = await finish();
    if (first.error || !first.data) throw first.error || new Error();
    if (first.data.state !== "awaiting_photo" || !photo) return first.data;

    const expected = first.data.photo;
    const chosen = await describeSubmissionPhoto(photo);
    if (!expected || chosen.digest !== expected.digest || chosen.size !== expected.size || chosen.type !== expected.type) {
        showMessage("Select the original photo to complete this submission. The staged draft is still available.", false);
        return first.data;
    }
    if (first.data.path !== "submissions/" + operationId) throw new Error();
    // A timeout or an existing object may mean the upload already landed. Always reconcile.
    await supabaseClient.storage.from("violation-photos").upload(first.data.path, photo, {
        upsert: false, contentType: chosen.type,
    }).catch(() => null);
    const final = await finish();
    if (final.error || !final.data) throw final.error || new Error();
    return final.data;
}

function completeViolationReceipt(receipt) {
    const active = violationSubmission.pending()?.id === receipt.operation_id;
    violationSubmission.finish(receipt.operation_id);
    if (active) resetViolationForm();
    else pendingEvidence = null;
    showToast("Violation #" + receipt.record_id + " saved successfully.", "success");
}

function acknowledgeViolation(receipt) {
    if (violationSubmission.pending()?.id === receipt.operation_id) resetViolationForm();
    else if (pendingEvidence?.operation_id === receipt.operation_id) {
        pendingEvidence = null;
        updateFormState();
    }
    violationSubmission.finish(receipt.operation_id);
    refreshViolationRecovery();
}

async function resumeEvidence(receipt) {
    if (!recordInitReady || isSaving) return;
    try {
        const unresolved = pendingEvidence?.operation_id || violationSubmission.pending()?.id;
        if (unresolved && unresolved !== receipt.operation_id) {
            showMessage("Resolve the current submission before resuming another evidence draft.", false);
            return;
        }
    } catch { showMessage("Submission recovery is unavailable in this browser.", false); return; }
    pendingEvidence = receipt;
    updateFormState();
    await saveViolation({ preventDefault() {} });
}

function cancelViolation(receipt) {
    confirmSubmissionCancellation("violation", async () => {
        if (isSaving) return;
        isSaving = true;
        updateFormState();
        try {
            let result = await cancelRecordSubmission("violation", receipt.operation_id);
            if (result.error?.code === "55000" && receipt.path === "submissions/" + receipt.operation_id) {
                // Delete bytes through Storage; a concurrent completion blocks this deletion.
                await supabaseClient.storage.from("violation-photos").remove([receipt.path]).catch(() => null);
                result = await cancelRecordSubmission("violation", receipt.operation_id);
            }
            if (result.error || !result.data) throw new Error();
            if (result.data.state === "completed") {
                showToast("The violation already saved. Review its receipt before clearing the form.", "info");
            } else {
                acknowledgeViolation(result.data);
                hideMessage();
                showToast("Violation draft cancelled.", "info");
            }
        } catch { showMessage("The cancellation could not be confirmed. Check Submission recovery and retry cleanup if needed.", false); }
        finally { isSaving = false; updateFormState(); refreshViolationRecovery(); }
    });
}

async function saveViolation(
    event
) {

    event.preventDefault();


    if (isSaving) return;
    if (!recordInitReady && pendingEvidence === null) { showMessage(recordInitReason, false); return; }

    hideMessage();


    if (pendingEvidence === null) {
        if (
            !studentId
                .value
                .trim()
        ) {

            showMessage(
                "Please enter the student ID.",
                false
            );


            studentId.focus();


            return;
        }


        if (
            !studentName
                .value
                .trim()
        ) {

            showMessage(
                "Please enter the student name.",
                false
            );


            studentName.focus();


            return;
        }


        if (!courseId.value) {

            showMessage(
                "Please select the student's course.",
                false
            );


            courseId.focus();


            return;
        }


        if (!yearLevel.value) {

            showMessage(
                "Please select the student's year level.",
                false
            );


            yearLevel.focus();


            return;
        }


        if (
            !violationType
                .value
                .trim()
        ) {

            showMessage(
                "Please select a violation type.",
                false
            );


            violationType.focus();


            return;
        }

        if (violationType.value === "Others" && !specifyViolation.value.trim()) {
            showMessage("Please specify the violation.", false);
            specifyViolation.focus();
            return;
        }

        if (violationType.value === "Others" && specifyViolation.value.trim() === "Others") {
            showMessage("Please enter a specific violation instead of Others.", false);
            specifyViolation.focus();
            return;
        }


        if (!dateTime.value) {

            showMessage(
                "Please enter the violation date and time.",
                false
            );


            dateTime.focus();


            return;
        }


        const choice = refreshIncidentSemester();
        if (!choice.allowed) {
            showMessage(choice.message, false);
            dateTime.focus();
            return;
        }
        if (choice.needsReason && !lateIntakeReason.value.trim()) {
            showMessage(semesterErrors.P7303, false);
            lateIntakeReason.focus();
            return;
        }
    }

    if (pendingEvidence === null && violationType.value === "Illegal Parking" && !selectedPhoto) {
    showMessage("A photo attachment is required for Illegal Parking.", false);

    photoInput.click();

    return;
    }

    if (
        selectedPhoto &&
        !validatePhoto(
            selectedPhoto
        )
    ) {

        return;
    }


    invalidateStudentLookup();
    isSaving = true;
    updateFormState();
    let operationId;
    try {
        let data = pendingEvidence;
        if (!data) {
            const payload = {
                student_id: studentId.value.trim(), student_name: studentName.value.trim(),
                course_id: courseId.value, year_level: yearLevel.value,
                violation_type: violationType.value === "Others" ? specifyViolation.value.trim() : violationType.value,
                location: locationInput.value.trim() || null, caught_apprehended_by: caughtBy.value.trim() || null,
                date_time: new Date(dateTime.value + "+08:00").toISOString(), remarks: remarks.value.trim() || null,
                late_reason: lateIntakeFields.hidden ? null : lateIntakeReason.value.trim(),
            };
            const photo = selectedPhoto ? await describeSubmissionPhoto(selectedPhoto) : null;
            operationId = await violationSubmission.begin(payload, photo);
            const result = await supabaseClient.rpc("submit_violation_record", {
                p_operation_id: operationId, p_record: payload, p_photo: photo,
            });
            if (result.error) {
                await violationSubmission.clearRejected(operationId, result.error);
                throw result.error;
            }
            data = result.data;
        }
        if (!data || (operationId && data.operation_id !== operationId)) throw new Error();
        if (data.state === "awaiting_photo") {
            pendingEvidence = data;
            submitButton.textContent = "Checking evidence...";
            data = await advanceEvidence(data, selectedPhoto);
        }
        if (data.state === "completed" && data.record_id) {
            completeViolationReceipt(data);
        } else if (data.state === "cancelled") {
            acknowledgeViolation(data);
            showToast("This draft was cancelled. No violation was recorded.", "info");
        } else if (data.state === "awaiting_photo") {
            pendingEvidence = data;
            if (formMessage.classList.contains("hidden")) showMessage(
                "Evidence is still pending. Retry Photo, select the original photo, or resume this draft from Submission recovery.", false);
        } else {
            throw new Error();
        }
    } catch (error) {
        const semesterError = semesterErrors[error.code];
        if (semesterError) await loadSemesterCalendar().catch(() => {});
        showMessage(semesterError || (error.message?.startsWith("An earlier submission") ? error.message :
            "Submission could not be confirmed. Your draft is still available. Retry the same details or check Submission recovery."), false);
    } finally {
        isSaving = false;
        updateFormState();
        refreshViolationRecovery();
    }
}

function updateFormState() {
    const retryMode = pendingEvidence !== null;
    [studentId, studentName, courseId, yearLevel, violationType, specifyViolation,
        locationInput, caughtBy, dateTime, remarks].forEach(function (field) {
        field.disabled = isSaving || retryMode;
    });
    photoInput.disabled = isSaving;
    removePhotoButton.disabled = isSaving;
    clearButton.disabled = isSaving;
    clearButton.textContent = retryMode ? "Cancel Pending Draft" : "Clear";
    const choice = refreshIncidentSemester();
    lateIntakeReason.disabled = isSaving || retryMode;
    submitButton.disabled = isSaving || (!retryMode && (!recordInitReady || !choice.allowed));
    if (!isSaving) submitButton.textContent = retryMode ? "Retry Photo" : "Save Violation";
}

function resetViolationForm() {
    pendingEvidence = null;
    invalidateStudentLookup();
    handledStudentIds.clear();
    filledStudentFields.clear();
    studentLookupProfileNote.hidden = true;
    studentLookupStatus.textContent = "";
    violationForm.reset();
    lookupInputId = studentId.value.trim();
    violationType.value = "";
    specifyViolation.value = "";
    updateSpecifyViolation();
    removeSelectedPhoto(true);
    setCurrentDateTime();
    updateFormState();
}

/* =====================================================
   CLEAR
===================================================== */

function clearForm() {
    if (isSaving) return;
    if (pendingEvidence) { cancelViolation(pendingEvidence); return; }
    try {
        if (violationSubmission?.pending()) {
            showMessage("Review or cancel the pending request in Submission recovery before clearing the form.", false);
            return;
        }
    } catch { showMessage("Submission recovery is unavailable in this browser.", false); return; }
    resetViolationForm();
    hideMessage();
}


/* =====================================================
   PHOTO INPUT
===================================================== */

photoInput.addEventListener(
    "change",
    function () {

        if (isSaving) return;

        const file =
            photoInput.files[0];


        if (!file) {

            removeSelectedPhoto();

            return;
        }


        if (
            !validatePhoto(
                file
            )
        ) {

            removeSelectedPhoto();

            return;
        }


        selectedPhoto =
            file;


        if (pendingEvidence !== null) {
            showMessage("Use Retry Photo to complete the pending evidence submission.", true);
        } else {
            hideMessage();
        }

        showPhotoPreview(
            file
        );
    }
);


/* =====================================================
   EVENTS
===================================================== */

violationType.addEventListener("change", updateSpecifyViolation);

removePhotoButton.addEventListener(
    "click",
    removeSelectedPhoto
);


violationForm.addEventListener(
    "submit",
    saveViolation
);


clearButton.addEventListener(
    "click",
    clearForm
);


logoutButton.addEventListener(
    "click",
    async function () {

        await logout();
    }
);


/* =====================================================
   INITIALIZE
===================================================== */

dateTime.addEventListener("input", updateFormState);

async function initialize() {
    updateSpecifyViolation();
    setCurrentDateTime();
    updateFormState();
    showMessage(recordInitReason, false);
    try {
        if (!await loadUser()) throw new Error("Account unavailable.");
        const [, coursesLoaded] = await Promise.all([loadSemesterCalendar(), loadCourses()]);
        if (!coursesLoaded || !courses.length) throw new Error("Required form data unavailable.");
        violationSubmission = createSubmissionSession("violation", currentUser.id);
        refreshViolationRecovery = mountSubmissionRecovery(violationForm, "violation", violationSubmission, {
            busy: () => isSaving, resume: resumeEvidence, cancel: cancelViolation, acknowledge: acknowledgeViolation,
        });
        recordInitReady = true;
        recordInitReason = "";
        hideMessage();
        if (document.activeElement !== studentId) scheduleStudentLookup();
    } catch (error) {
        recordInitReason = safeNetworkMessage(error, "Recording is unavailable. Account, semester calendar, or courses could not be loaded. Reload to try again.");
        showMessage(recordInitReason, false);
    } finally { updateFormState(); }
}


initialize();


//FIX
