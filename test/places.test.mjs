// The place people see, the address Maps looks up, and keeping addresses in the app.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { knownPlaces, mapsQuery } from "../public/lib/places.js";
import { expandEvent } from "../public/lib/recurrence.js";
import { fieldsToInstant } from "../public/lib/tz.js";

test("Maps gets an address, never a name only the group knows", () => {
  assert.equal(mapsQuery("Smith household", "12 Oak St, Cary"), "12 Oak St, Cary");
  assert.equal(mapsQuery("12 Oak St, Cary, NC 27513", ""), "12 Oak St, Cary, NC 27513");
  for (const t of ["Smith household", "12 Oak St, Cary Smith household", "12 Oak St (Beth's)", "", null]) assert.equal(mapsQuery(t, null), "", t);
});

test("known places: most used first, newest address", () => {
  assert.deepEqual(knownPlaces([
    { location: "Church", starts_at: "2027-01-01" },
    { location: "Beth's", address: "1 Old Rd", starts_at: "2026-01-01" },
    { location: "beth's ", address: "2 New Rd", starts_at: "2027-01-01" },
    { location: null, starts_at: "2027-01-01", exceptions: [{ override_location: "Park", override_address: "3 Elm St", occurrence_date: "2027-02-02" }, { override_location: null }] },
    { location: "Beth's", address: null, starts_at: "2027-03-01" },
  ]), [{ name: "beth's", address: "2 New Rd" }, { name: "Church", address: "" }, { name: "Park", address: "3 Elm St" }]);
});

test("a date at another place never borrows the usual address", () => {
  const on = (d) => fieldsToInstant(d, "19:00").toISOString();
  const ev = { id: "e", title: "x", location: "Beth's", address: "1 Oak St", starts_at: on("2027-01-05"), rrule: "FREQ=WEEKLY", exceptions: [
    { occurrence_date: "2027-01-12", status: "modified", override_title: "Party" },
    { occurrence_date: "2027-01-19", status: "modified", override_location: "Church" },
    { occurrence_date: "2027-01-26", status: "modified", override_location: "Sam's", override_address: "9 Elm St" },
  ] };
  const got = expandEvent(ev, fieldsToInstant("2027-01-01", "00:00"), fieldsToInstant("2027-02-01", "00:00")).map((o) => o.address);
  assert.deepEqual(got, ["1 Oak St", "1 Oak St", "", "9 Elm St"]);
});

test("22 splits old places and keeps addresses out of the calendar feed", async () => {
  const sql = (f) => readFile(new URL(`../supabase/${f}`, import.meta.url), "utf8");
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated;
    create table events (id int primary key, title text, description text, location text, starts_at timestamptz, ends_at timestamptz, all_day boolean, rrule text, recurrence_end date, updated_at timestamptz);
    create table event_exceptions (event_id int, override_location text);
    create table calendar_links (token text, person_id int); create table group_access (user_id int); create table linked_devices (user_id int, person_id int);
    insert into calendar_links values ('k', 1); insert into group_access values (1);`);
  const cases = {
    "12 Oak St, Cary, NC 27513 Smith household": ["Smith household", "12 Oak St, Cary, NC 27513"],
    "12 Oak St, Cary, NC 27513, The Smith Household": ["The Smith Household", "12 Oak St, Cary, NC 27513"],
    "12 Oak St, Cary, NC 27513 - Sam & Jo Smith household": ["Sam & Jo Smith household", "12 Oak St, Cary, NC 27513"],
    "12 Oak St, Cary NC 27513 (Smith household)": ["Smith household", "12 Oak St, Cary NC 27513"],
    "12 Oak St Smith household": ["Smith household", "12 Oak St"],
    "12 Oak St the Smith household": ["The Smith household", "12 Oak St"],
    "12 Oak St, Cary, Smith household": ["Smith household", "12 Oak St, Cary"],
    "12 Oak St, Cary Smith household": ["Smith household", "12 Oak St, Cary"],
    "12 Oak St (Beth's)": ["Beth's", "12 Oak St"],
    "12 Oak St - The Smiths’ house": ["The Smiths’ house", "12 Oak St"],
    "12 Oak St, Beth's": ["Beth's", "12 Oak St"],
    "12 Oak St\nSmith household": ["Smith household", "12 Oak St"],
    "12B Oak St Apt 4, Smith household": ["Smith household", "12B Oak St Apt 4"],
    "Smith household, 12 Oak St, Cary": ["Smith household", "12 Oak St, Cary"],
    "Smith household (12 Oak St, Cary)": ["Smith household", "12 Oak St, Cary"],
  };
  const same = ["12 Oak St, Cary, NC 27513", "Smith household", "Beth's", "Church", "12 Oak St - Apt 4", "12 Park Place", "Church, Room 12", "12 Oak St (park in back)", "the house"];
  const all = [...Object.keys(cases), ...same];
  for (const [i, t] of all.entries()) await db.query("insert into events (id, title, location) values ($1, 'x', $2)", [i, t]);
  await db.query("insert into event_exceptions values (0, $1), (1, null)", [all[0]]);

  const report = (await db.exec(await sql("22_place_address.sql"))).at(-1).rows;
  assert.equal(report.length, all.length);
  assert.equal(report[0].events, 2);
  const rows = async () => (await db.query("select location, address from events order by id")).rows.map((r) => [r.location, r.address]);
  const want = [...Object.values(cases), ...same.map((t) => [t, null])];
  assert.deepEqual(await rows(), want);
  assert.deepEqual((await db.query("select override_location l, override_address a from event_exceptions order by event_id")).rows,
    [{ l: "Smith household", a: "12 Oak St, Cary, NC 27513" }, { l: null, a: null }]);

  const feed = async () => JSON.stringify((await db.query("select calendar_feed('k') f")).rows[0].f);
  assert.match(await feed(), /Smith household/);
  assert.doesNotMatch(await feed(), /address/);
  await db.exec(await sql("22_place_address.sql"));
  assert.deepEqual(await rows(), want, "safe to re-run");
});
