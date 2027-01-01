import test from "node:test";
import assert from "node:assert/strict";
import { expandEvent } from "../public/lib/recurrence.js";
import { fieldsToInstant, hm } from "../public/lib/tz.js";

const range = (a, b) => [fieldsToInstant(a, "00:00"), fieldsToInstant(b, "00:00")];
const show = (ev, a, b) => expandEvent(ev, ...range(a, b)).map((o) => `${o.date} ${hm(o.start)}`);

test("weekly 7 PM stays 7 PM across both clock changes", () => {
  const ev = { starts_at: "2026-09-15T23:00:00Z", rrule: "FREQ=WEEKLY" };
  assert.deepEqual(show(ev, "2026-10-26", "2026-11-11"), ["2026-10-27 19:00", "2026-11-03 19:00", "2026-11-10 19:00"]);
  assert.deepEqual(show(ev, "2027-03-08", "2027-03-17"), ["2027-03-09 19:00", "2027-03-16 19:00"]);
});
test("weekly all-day event stays on its own day", () => {
  const ev = { starts_at: "2026-09-16T04:00:00Z", rrule: "FREQ=WEEKLY", all_day: true };
  assert.deepEqual(show(ev, "2026-10-28", "2026-11-05"), ["2026-10-28 00:00", "2026-11-04 00:00"]);
});
test("last date is included, skipped date is not", () => {
  const ev = { starts_at: "2026-09-16T01:00:00Z", rrule: "FREQ=WEEKLY", recurrence_end: "2026-10-06",
    exceptions: [{ occurrence_date: "2026-09-22", status: "cancelled" }] };
  assert.deepEqual(show(ev, "2026-09-01", "2026-12-01"), ["2026-09-15 21:00", "2026-09-29 21:00", "2026-10-06 21:00"]);
});
test("wall-clock times right after a clock change round-trip", () => {
  for (const [d, t] of [["2026-11-01", "03:00"], ["2026-11-01", "00:00"], ["2027-03-14", "04:00"]])
    assert.equal(hm(fieldsToInstant(d, t)), t);
});
