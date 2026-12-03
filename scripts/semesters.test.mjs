import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../js/semesters.js", import.meta.url), "utf8");
const model = runInNewContext(source + "\nsemesters", {
    Date, Intl, URLSearchParams,
    Option: function Option(text, value) { Object.assign(this, { text, value }); },
});
const closed = { id: 1, name: "First semester", start_date: "2026-12-01", end_date: "2027-01-10", closed_at: "2027-01-11", is_active: false };
const active = { id: 2, name: "Second semester", start_date: "2027-01-11", end_date: "2027-05-31", is_active: true };

test("uses the Manila calendar across midnight, both inclusive boundaries and year rollover", () => {
    assert.equal(model.day("2026-11-30T16:00:00Z"), closed.start_date);
    assert.equal(model.day("2027-01-10T15:59:59Z"), closed.end_date);
    assert.equal(model.day("2027-01-10T16:00:00Z"), active.start_date);
    assert.equal(model.day("2027-02-30T00:00:00Z"), null);
    assert.deepEqual([...model.applicableMonths(closed, [])], ["2026-12", "2027-01"]);
});

test("only an administrator can enter a new incident in a closed semester", () => {
    const calendar = [closed, active];
    assert.equal(model.intake(calendar, "2027-01-10", "security_office").allowed, undefined);
    assert.equal(model.intake(calendar, "2027-01-10", "oswe_admin").needsReason, true);
    assert.equal(model.intake(calendar, "2027-01-11", "oswe_staff").term.id, active.id);
    assert.equal(model.intake([{ ...active, is_active: false }], "2027-01-11", "oswe_admin").allowed, undefined);
    assert.equal(model.intake(calendar, "2026-11-30", "oswe_admin").term, undefined);
});

test("keeps legacy out-of-range assignments visible and separates month and semester totals", () => {
    const records = [
        { date_time: "2026-11-30T15:59:59Z" },
        { date_time: "2026-12-31T16:00:00Z" },
    ];
    assert.deepEqual([...model.applicableMonths(closed, records)], ["2026-11", "2026-12", "2027-01"]);
    assert.equal(model.forPeriod(records, "all").length, 2);
    assert.equal(model.forPeriod(records, "2027-01")[0], records[1]);
    assert.equal(model.forPeriod(records, "2026-12").length, 0);
});

test("no active term selects history and shows the management action only to administrators", () => {
    const picker = { replaceChildren() {} };
    const link = {};
    const banner = { querySelector: () => link };
    assert.equal(model.initializePicker([closed], picker, banner, "oswe_admin"), closed);
    assert.equal(banner.hidden, false);
    assert.equal(link.hidden, false);
    assert.equal(model.initializePicker([closed], picker, banner, "oswe_staff"), closed);
    assert.equal(link.hidden, true);
    assert.equal(model.initializePicker([closed, active], picker, banner, "oswe_admin"), active);
    assert.equal(banner.hidden, true);
});

test("a linked semester is selected locally and unknown semesters keep the default", () => {
    const picker = { replaceChildren(...options) { this.options = options; } };
    const banner = { querySelector: () => ({}) };
    const selection = model.readReportSelection("?semester=1&period=all");
    assert.equal(model.initializePicker([closed, active], picker, banner, "oswe_admin", selection.semesterId), closed);
    assert.equal(picker.value, "1");
    assert.equal(banner.hidden, true);
    model.populateMonths(picker, active, [], selection.period);
    assert.equal(picker.value, "all");
    assert.equal(active.is_active, true);
    assert.equal(model.initializePicker([closed, active], picker, banner, "oswe_admin", "404"), active);
});

test("formats stored academic years and legacy name prefixes without duplicating the year", () => {
    assert.equal(model.label({ name: "1st Semester", academic_year: "2026-2027" }), "AY 2026–2027 · 1st Semester");
    assert.equal(model.label({ name: "2026-2027 2nd Semester", academic_year: "2026-2027" }), "AY 2026–2027 · 2nd Semester");
    assert.equal(model.label({ name: "AY 2025–2026 · 1st Semester" }), "AY 2025–2026 · 1st Semester");
    assert.equal(model.label({ name: "1st Semester — SY 2025-2026" }), "AY 2025–2026 · 1st Semester");
    assert.equal(model.label({ name: "Summer Term", start_date: "2026-05-01" }), "Summer Term");
});

test("orders options by date and preserves explicit, active, and history defaults by ID", () => {
    const earlier = { ...closed, id: "99", name: "1st Semester", academic_year: "2025-2026", start_date: "2025-08-01" };
    const later = { ...active, id: "2", name: "2nd Semester", academic_year: "2026-2027" };
    const picker = { replaceChildren(...options) { this.options = options; } };
    const banner = { querySelector: () => ({}) };
    assert.equal(model.initializePicker([earlier, later], picker, banner, "oswe_admin"), later);
    assert.deepEqual(picker.options.map(x => [x.value, x.text]), [
        ["2", "AY 2026–2027 · 2nd Semester (Active)"], ["99", "AY 2025–2026 · 1st Semester"],
    ]);
    assert.equal(model.initializePicker([earlier, later], picker, banner, "oswe_admin", "99"), earlier);
    assert.equal(picker.value, "99");
});
