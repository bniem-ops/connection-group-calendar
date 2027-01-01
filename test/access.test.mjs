// Runs the real SQL files in an in-memory Postgres with a stand-in for Supabase auth.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const dir = new URL("../supabase/", import.meta.url);
const sql = (f) => readFile(new URL(f, dir), "utf8");
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const MEMBER = U(1), PUSH = U(2), STRANGER = U(3), ADMIN = U(4);

test("group invite code", async () => {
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
  // 06 needs pg_net and real secrets, and adds no tables.
  const files = (await readdir(dir)).filter((f) => /^(0[1-9]|1[0-2])_/.test(f) && !f.startsWith("06")).sort();
  for (const f of files) await db.exec(await sql(f));
  await db.exec(`
    insert into auth.users values ('${MEMBER}'),('${PUSH}'),('${STRANGER}'),('${ADMIN}');
    insert into admins values ('boss@example.com');
    insert into members (user_id, display_name) values ('${MEMBER}', 'Sam');
    insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ('${PUSH}','e','p','a');
    insert into events (title, starts_at) values ('Meeting', now());
    insert into messages (user_id, body, deleted_at) values ('${MEMBER}','oops', now()), ('${MEMBER}','hi', null);`);

  const as = async (sub, q, email) => {
    await db.exec(`select set_config('app.jwt', '${sub ? JSON.stringify({ sub, email }) : ""}', false); set role ${sub ? "authenticated" : "anon"};`);
    try { return (await db.query(q)).rows; } finally { await db.exec("reset role"); }
  };
  const tables = ["categories", "events", "members", "messages"];
  const visible = async (sub, email) => {
    const out = [];
    for (const t of tables) if ((await as(sub, `select 1 from ${t}`, email)).length) out.push(t);
    return out;
  };
  const join = async (sub, code) => (await as(sub, `select join_group('${code}') r`))[0].r;

  assert.deepEqual(await visible(STRANGER), tables, "open before the script");
  await db.exec(await sql("13_group_access.sql"));
  const code = (await db.query("select code from group_invite")).rows[0].code;

  assert.deepEqual(await visible(null), [], "signed-out visitor");
  assert.deepEqual(await visible(STRANGER), [], "stranger");
  assert.deepEqual(await visible(MEMBER), tables, "existing member keeps access");
  assert.deepEqual(await visible(PUSH), tables, "existing subscriber keeps access");
  assert.deepEqual(await visible(ADMIN, "boss@example.com"), tables, "admin");

  await assert.rejects(as(STRANGER, `insert into members values ('${STRANGER}','X')`), /row-level security/);
  await assert.rejects(as(STRANGER, `insert into group_access values ('${STRANGER}')`), /row-level security/);
  await assert.rejects(as(STRANGER, "select new_invite_code()"), /permission denied/);
  assert.equal((await as(MEMBER, "select * from group_invite")).length, 0, "members can't read the code");

  assert.equal(await join(STRANGER, "nope"), "wrong");
  assert.deepEqual(await visible(STRANGER), []);
  assert.equal(await join(STRANGER, ` ${code.toLowerCase().slice(0, 4)}-${code.slice(4)} `), "ok");
  assert.deepEqual(await visible(STRANGER), tables);
  await as(STRANGER, `insert into members values ('${STRANGER}','New') returning 1`);
  // Group access doesn't loosen the older rules.
  assert.equal((await as(STRANGER, "update messages set body='x' returning 1")).length, 0);

  assert.equal((await as(ADMIN, "select code from group_invite", "boss@example.com")).length, 1);
  const next = (await as(ADMIN, "select new_invite_code() c", "boss@example.com"))[0].c;
  assert.notEqual(next, code);

  // A removed person stays out when the script is run again.
  await db.exec(`delete from group_access where user_id='${STRANGER}'`);
  await db.exec(await sql("13_group_access.sql"));
  assert.deepEqual(await visible(STRANGER), []);
  assert.equal((await db.query("select code from group_invite")).rows[0].code, next);
  assert.equal(await join(STRANGER, code), "wrong", "old code");

  for (let i = 0; i < 30; i++) await join(STRANGER, "bad");
  assert.equal(await join(STRANGER, next), "wait");

  const bodies = (await db.query("select body from messages order by body")).rows.map((r) => r.body);
  assert.deepEqual(bodies, ["[removed]", "hi"]);

  // 14: reminder schedule. pg_cron and pg_net are stand-ins.
  await db.exec(`create schema cron; create schema net;
    create table cron.job (jobname text primary key, schedule text, command text, active boolean default true);
    create table cron.job_run_details (end_time timestamptz);
    create function cron.schedule(n text, s text, c text) returns int language sql as
      $$ insert into cron.job values (n, s, c) on conflict (jobname) do update set schedule = s, command = c; select 1 $$;
    create table net.calls (url text, headers jsonb);
    create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns int language sql as
      $$ insert into net.calls values (url, headers); select 1 $$;`);
  const schedule = (await sql("14_reminder_schedule.sql")).replace(/^create extension.*$/gm, "");
  await db.exec(schedule);
  await db.exec(schedule);
  const jobs = (await db.query("select command from cron.job order by jobname")).rows;
  assert.equal(jobs.length, 2);
  for (const j of jobs) await db.exec(j.command);
  const [call] = (await db.query("select headers->>'x-reminder-secret' h, (select secret from reminder_secret) s from net.calls")).rows;
  assert.ok(call.s.length >= 64 && call.h === call.s);
  for (const who of [[null], [MEMBER], [ADMIN, "boss@example.com"]])
    assert.equal((await as(who[0], "select * from reminder_secret", who[1])).length, 0, "secret stays hidden");
  assert.equal((await as(MEMBER, "select * from reminder_status")).length, 0);
  assert.equal((await as(ADMIN, "select * from reminder_status", "boss@example.com")).length, 1);
});
