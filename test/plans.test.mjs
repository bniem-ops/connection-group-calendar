// Reading plans: dates, the hide-after-a-week rule, filling in days, and who
// the database lets join, post and manage.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import {
  planEnd, planLastShown, planStatus, planHidden, planDayOn, parsePassages, bookPassages,
} from "../public/lib/plans.js";

const plan = (starts_on, n, extra) => ({
  starts_on, is_active: true, ...extra,
  days: Array.from({ length: n }, (_, i) => ({ day_index: i + 1, reference: `John ${i + 1}` })),
});

test("a plan shows for a week after its last day, then hides", () => {
  const p = plan("2027-01-12", 21);
  assert.equal(planEnd(p), "2027-02-01");
  assert.equal(planLastShown(p), "2027-02-08");
  assert.equal(planStatus(p, "2027-01-11"), "upcoming");
  assert.equal(planStatus(p, "2027-02-01"), "active");
  assert.equal(planStatus(p, "2027-02-02"), "ended");
  assert.equal(planHidden(p, "2027-01-01"), false, "an upcoming plan can be joined early");
  assert.equal(planHidden(p, "2027-02-08"), false);
  assert.equal(planHidden(p, "2027-02-09"), true);
  assert.equal(planHidden(plan("2027-01-12", 21, { is_active: false }), "2027-01-15"), true);
});

test("plan days line up with dates across a clock change", () => {
  const p = plan("2027-03-10", 10);   // clocks change March 14
  assert.equal(planDayOn(p, "2027-03-10").day_index, 1);
  assert.equal(planDayOn(p, "2027-03-19").day_index, 10);
  assert.equal(planDayOn(p, "2027-03-20"), null);
  assert.equal(planDayOn(p, "2027-03-09"), null);
});

test("passages come from pasted lines or whole books", () => {
  assert.deepEqual(parsePassages("Day 1: John 1\n\n  1 John 2 \r\nDay 3 - Psalm 23"), ["John 1", "1 John 2", "Psalm 23"]);
  assert.deepEqual(bookPassages("James", 2), ["James 1-2", "James 3-4", "James 5"]);
  assert.deepEqual(bookPassages("Jude", 1), ["Jude"]);
  assert.equal(bookPassages("Psalms", 1)[22], "Psalm 23");
  assert.equal(bookPassages("Psalms", 2)[0], "Psalms 1-2");
});

const dir = new URL("../supabase/", import.meta.url);
const sql = (f) => readFile(new URL(f, dir), "utf8");
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const SAM = U(1), ANA = U(2), STRANGER = U(3), ADMIN = U(4), OLD = U(8), NEW = U(9);

test("plan sign-ups and posts in the database", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('app.jwt', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    create publication supabase_realtime;`);
  const files = (await readdir(dir)).filter((f) => /^(0[1-9]|1[0-3])_/.test(f) && !f.startsWith("06") && !f.startsWith("13")).sort();
  for (const f of files) await db.exec(await sql(f));
  await db.exec(`
    insert into auth.users values ('${SAM}'),('${ANA}'),('${STRANGER}'),('${ADMIN}');
    insert into admins values ('boss@example.com');
    insert into members (user_id, display_name) values ('${SAM}','Sam'),('${ANA}','Ana');
    insert into reading_plans (id, name, starts_on) values ('${OLD}','John','2026-12-01');
    insert into reading_plan_days values ('${OLD}',1,'John 1'),('${OLD}',2,'John 2');
    insert into readings (user_id, reading_date, reference, note) values
      ('${SAM}','2026-12-02','john 2 ','kept'),('${SAM}','2026-12-01','Psalm 1',null),('${ANA}','2026-12-05','John 1',null);`);
  await db.exec(await sql("13_group_access.sql"));
  await db.exec(await sql("15_reading_plans.sql"));

  const as = async (sub, q, email) => {
    await db.exec(`select set_config('app.jwt', '${JSON.stringify({ sub, email })}', false); set role authenticated;`);
    try { return (await db.query(q)).rows; } finally { await db.exec("reset role"); }
  };
  const boss = (q) => as(ADMIN, q, "boss@example.com");
  const denied = /row-level security/;

  // Existing data: only the matching reading is tied to the plan, and it's all still there.
  assert.deepEqual((await db.query("select plan_day, note from readings where plan_id is not null")).rows, [{ plan_day: 2, note: "kept" }]);
  assert.equal((await db.query("select 1 from readings where kind = 'reading'")).rows.length, 3);
  assert.deepEqual((await db.query("select user_id from reading_plan_members")).rows, [{ user_id: SAM }]);

  // Leaving sticks, even if the script is run again.
  await as(SAM, `delete from reading_plan_members where user_id = '${SAM}'`);
  await db.exec(await sql("15_reading_plans.sql"));
  assert.equal((await db.query("select 1 from reading_plan_members")).rows.length, 0);

  // Plans are the admins' to make; anyone in the group can join, only as themselves.
  await assert.rejects(as(SAM, `insert into reading_plans (name, starts_on) values ('Mine', now())`), denied);
  await boss(`insert into reading_plans (id, name, starts_on) values ('${NEW}','Psalms','2027-01-01')`);
  const join = (who, uid = who) => as(who, `insert into reading_plan_members (plan_id, user_id) values ('${NEW}','${uid}')`);
  await join(SAM);
  await assert.rejects(join(SAM, ANA), denied);
  await assert.rejects(join(STRANGER), denied);
  assert.equal((await as(ANA, "select 1 from reading_plan_members")).length, 1, "the group sees who joined");
  assert.equal((await as(STRANGER, "select 1 from reading_plan_members")).length, 0);
  await as(ANA, `delete from reading_plan_members where user_id = '${SAM}'`);
  assert.equal((await db.query("select 1 from reading_plan_members")).rows.length, 1, "can't remove someone else");

  // Deleting a plan keeps logged readings, drops posts about the whole plan.
  await as(SAM, `insert into readings (user_id, reading_date, reference, note, plan_id, plan_day, kind) values
    ('${SAM}','2027-01-01','Psalm 1','a','${NEW}',1,'reading'), ('${SAM}','2027-01-01','Psalms','b','${NEW}',null,'reflection')`);
  await boss(`delete from reading_plans where id = '${NEW}'`);
  assert.deepEqual((await db.query("select note, plan_id from readings where reading_date = '2027-01-01'")).rows, [{ note: "a", plan_id: null }]);
});
