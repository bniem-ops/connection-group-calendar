// Changing one date of a repeating event, and the calendar people subscribe to.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { expandEvent, occurrenceOn } from "../public/lib/recurrence.js";
import { fieldsToInstant, hm } from "../public/lib/tz.js";
import { toIcs } from "../public/lib/ics.js";
import { buildFeed, keyFrom } from "../scripts/calendar-feed-core.mjs";

const at = (d, t) => fieldsToInstant(d, t).toISOString();
const range = (ev, a, b) => expandEvent(ev, fieldsToInstant(a, "00:00"), fieldsToInstant(b, "00:00"));
// Tuesdays 7-9 PM. 16 Feb moves to Sunday the 14th, 23 Feb starts late, 2 Mar is skipped, 9 Mar has another place.
const series = () => ({
  id: "e1", title: "C-Group", location: "Beth's", description: "Bring a friend", all_day: false,
  starts_at: at("2027-01-12", "19:00"), ends_at: at("2027-01-12", "21:00"), rrule: "FREQ=WEEKLY", recurrence_end: null,
  exceptions: [
    { occurrence_date: "2027-02-16", status: "modified", override_title: "Super Bowl Party", override_starts_at: at("2027-02-14", "18:00"), override_ends_at: null },
    { occurrence_date: "2027-02-23", status: "modified", override_starts_at: at("2027-02-23", "19:30"), override_ends_at: at("2027-02-23", "21:00") },
    { occurrence_date: "2027-03-02", status: "cancelled" },
    { occurrence_date: "2027-03-09", status: "modified", override_location: "Church", override_description: "" },
    { occurrence_date: "2027-03-11", status: "modified", override_starts_at: at("2027-03-12", "19:00") },   // not a Tuesday: ignored
  ],
});
const show = (o) => `${o.date}>${o.day} ${hm(o.start)}-${o.end ? hm(o.end) : ""} ${o.title}, ${o.location}, ${o.note}`;

test("changed dates show the change; the others don't", () => {
  assert.deepEqual(range(series(), "2027-02-08", "2027-03-17").map(show), [
    "2027-02-09>2027-02-09 19:00-21:00 C-Group, Beth's, Bring a friend",
    "2027-02-16>2027-02-14 18:00- Super Bowl Party, Beth's, Bring a friend",
    "2027-02-23>2027-02-23 19:30-21:00 C-Group, Beth's, Bring a friend",
    "2027-03-09>2027-03-09 19:00-21:00 C-Group, Church, ",
    "2027-03-16>2027-03-16 19:00-21:00 C-Group, Beth's, Bring a friend",
  ]);
});
test("a moved date shows up where it went, and only there", () => {
  assert.deepEqual(range(series(), "2027-02-14", "2027-02-15").map((o) => o.date), ["2027-02-16"]);
  assert.deepEqual(range(series(), "2027-02-16", "2027-02-17"), []);
  assert.equal(occurrenceOn(series(), "2027-02-16").day, "2027-02-14");
  assert.equal(occurrenceOn(series(), "2027-02-09").day, "2027-02-09");
  assert.equal(occurrenceOn(series(), "2027-03-02"), null, "skipped");
  assert.equal(occurrenceOn(series(), "2027-03-11"), null, "not in the series");
});
test("an event that no longer repeats ignores old single-date changes", () => {
  const ev = { ...series(), rrule: null, starts_at: at("2027-03-02", "19:00"), ends_at: null };
  assert.equal(range(ev, "2027-03-01", "2027-03-05").length, 1);
});

test("calendar file", () => {
  const ics = buildFeed([series(), { id: "bad", title: "x", starts_at: at("2027-02-01", "09:00"), rrule: "NOPE" }], new Date("2027-02-10T12:00:00Z"));
  assert.match(ics, /^BEGIN:VCALENDAR\r\n[\s\S]*END:VCALENDAR\r\n$/);
  assert.match(ics, /UID:e1-2027-02-16@connection-group\r\n[^]*?DTSTART:20270214T230000Z\r\nDTEND:20270215T000000Z\r\nSUMMARY:Super Bowl Party/);
  assert.doesNotMatch(ics, /2027-03-02@/);
  const allDay = range({ id: "d", title: "Retreat; day, one 🎉".repeat(6), all_day: true, starts_at: at("2027-10-31", "00:00"), rrule: null }, "2027-10-31", "2027-11-02");
  const file = toIcs(allDay);
  assert.match(file, /DTSTART;VALUE=DATE:20271031\r\nDTEND;VALUE=DATE:20271101/);
  assert.ok(file.split("\r\n").every((l) => Buffer.byteLength(l) <= 75 && !l.includes("\uFFFD")));
  assert.ok(file.replace(/\r\n /g, "").includes("SUMMARY:" + "Retreat\\; day\\, one 🎉".repeat(6)));
  const key = "ab".repeat(32);
  assert.equal(keyFrom(`https://x.supabase.co/calendar-feed/${key}.ics`), key);
  assert.equal(keyFrom("https://x.supabase.co/calendar-feed/nope.ics"), null);
});

const dir = new URL("../supabase/", import.meta.url);
const sql = (f) => readFile(new URL(f, dir), "utf8");
const U = (n) => `00000000-0000-0000-0000-0000000000${String(n).padStart(2, "0")}`;
const SAM = U(1), LAPTOP = U(2), STRANGER = U(3), BOSS = U(4), EV = U(50);

test("calendar links are private and follow the person", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users (id uuid primary key, email text);
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('app.jwt', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;
    create publication supabase_realtime;`);
  // 06 and 14 need pg_net and pg_cron.
  const files = (await readdir(dir)).filter((f) => /^(0[1-57-9]|1[0-35-9]|21)_/.test(f)).sort();
  for (const f of files) await db.exec(await sql(f));
  await db.exec(await sql("21_calendar_feed.sql"));   // safe to re-run
  await db.exec(`
    insert into auth.users (id) values ('${SAM}'),('${LAPTOP}'),('${STRANGER}'),('${BOSS}');
    insert into admins values ('boss@example.com');
    insert into members (user_id, display_name) values ('${SAM}','Sam'),('${LAPTOP}','Sam L');
    insert into group_access (user_id) values ('${SAM}'),('${LAPTOP}');
    insert into events (id, title, starts_at, rrule, created_by) values ('${EV}','C-Group','2027-01-13T00:00Z','FREQ=WEEKLY','${SAM}');`);
  const as = async (sub, q, email) => {
    await db.exec(`select set_config('app.jwt', '${sub ? JSON.stringify({ sub, email }) : ""}', false); set role ${sub ? "authenticated" : "anon"};`);
    try { return (await db.query(q)).rows; } finally { await db.exec("reset role"); }
  };
  const link = async (sub, fresh = false, email) => (await as(sub, `select calendar_link(${fresh}) k`, email))[0].k;
  const feed = async (key) => (await as(null, `select calendar_feed('${key}') f`))[0].f;

  const key = await link(SAM);
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(await link(SAM), key, "same link next time");
  const { events } = await feed(key);
  assert.equal(events.length, 1);
  assert.equal("created_by" in events[0], false, "nothing about people");
  assert.ok(buildFeed(events, new Date("2027-01-10")).includes("SUMMARY:C-Group"), "database rows work as they are");

  assert.equal(await feed("f".repeat(64)), null);
  await assert.rejects(link(STRANGER), /permission denied/);
  await assert.rejects(as(null, "select calendar_link()"), /permission denied/);
  assert.equal((await as(SAM, "select * from calendar_links")).length, 0, "nobody can list links");
  assert.ok(await feed(await link(BOSS, false, "boss@example.com")), "admin");

  // Combining two people keeps the calendar each had already added.
  const laptop = await link(LAPTOP);
  await db.exec(`select merge_person('${LAPTOP}', '${SAM}')`);
  assert.ok(await feed(laptop));
  assert.ok([key, laptop].includes(await link(LAPTOP)));
  const fresh = await link(SAM, true);
  assert.equal(await feed(key), null, "old link stops");
  assert.equal(await feed(laptop), null);
  assert.ok(await feed(fresh));
  await db.exec(`delete from group_access where user_id = '${SAM}'`);
  assert.equal(await feed(fresh), null, "removed from the group");
  await db.exec(`insert into group_access (user_id) values ('${SAM}'), ('${STRANGER}')`);

  // One date: only the owner or an admin can change it, and moving it resets its reminders.
  const change = (who, cols, vals) => as(who, `insert into event_exceptions (event_id, occurrence_date, status, ${cols}) values ('${EV}', '2027-02-16', 'modified', ${vals})
    on conflict (event_id, occurrence_date) do update set (${cols}, status) = row(${vals}, 'modified')`);
  const logged = async () => (await db.query("select occurrence_date::text d from notification_log order by 1")).rows.map((r) => r.d);
  await assert.rejects(change(STRANGER, "override_title", "'x'"), /row-level security/);
  await db.exec(`insert into notification_log (event_id, occurrence_date, reminder_offset_minutes) values ('${EV}','2027-02-16',1440),('${EV}','2027-02-09',1440)`);
  await change(SAM, "override_description", "'Chapter 3'");
  assert.deepEqual(await logged(), ["2027-02-09", "2027-02-16"], "a new note doesn't send reminders again");
  await change(SAM, "override_starts_at", "'2027-02-18T00:00Z'");
  assert.deepEqual(await logged(), ["2027-02-09"]);
});
