import test from "node:test";
import assert from "node:assert/strict";
import { fetchAll } from "../public/lib/pages.js";
import { usualTime } from "../public/lib/calendar.js";

test("fetchAll reads past the server's row limit", async () => {
  for (const n of [0, 999, 1000, 2345]) {
    const rows = Array.from({ length: n }, (_, i) => i);
    const got = await fetchAll(() => ({ range: async (a, b) => ({ data: rows.slice(a, b + 1), error: null }) }));
    assert.deepEqual(got, rows);
  }
  await assert.rejects(fetchAll(() => ({ range: async () => ({ data: null, error: new Error("no") }) })));
});

test("usualTime names the most common day and time, in the group's zone", () => {
  const at = (...s) => s.map((x) => new Date(x));
  assert.equal(usualTime([]), "");
  assert.equal(usualTime(at("2027-02-14T18:00-05:00", "2027-01-19T18:45-05:00", "2027-03-23T18:45-04:00")), "Tuesdays 6:45 PM");
  assert.equal(usualTime(at("2027-01-19T19:00-05:00")), "Tuesdays 7 PM");
});
