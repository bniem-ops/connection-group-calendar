// Linking devices (supabase/16_devices.sql), on the real SQL files.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const dir = new URL("../supabase/", import.meta.url);
const sql = (f) => readFile(new URL(f, dir), "utf8");
const U = (n) => `00000000-0000-0000-0000-0000000000${String(n).padStart(2, "0")}`;
const PHONE = U(1), LAPTOP = U(2), OTHER = U(3), BOSS = U(4), FRESH = U(5), FRESH2 = U(6);
const EMAIL = "boss@example.com";

test("one person on several devices", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('app.jwt', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;
    create publication supabase_realtime;`);
  const files = (await readdir(dir)).filter((f) => /^(0[1-9]|1[0-356])_/.test(f) && !f.startsWith("06")).sort();
  for (const f of files.filter((f) => !f.startsWith("16"))) await db.exec(await sql(f));

  const all = async (q) => (await db.query(q)).rows;
  const one = async (q) => Object.values((await all(q))[0])[0];
  const as = async (sub, q, email) => {
    await db.exec(`select set_config('app.jwt', '${JSON.stringify({ sub, email })}', false); set role authenticated;`);
    try { return (await db.query(q)).rows; } finally { await db.exec("reset role"); }
  };
  const val = async (...a) => Object.values((await as(...a))[0])[0];
  const link = (sub, code, confirm = false, email) => val(sub, `select link_device('${code}', ${confirm})`, email);

  await db.exec(`
    insert into auth.users select ('00000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid from generate_series(1, 6) n;
    insert into admins values ('${EMAIL}');
    insert into members (user_id, display_name, created_at) values
      ('${PHONE}', 'Sam', '2026-09-01'), ('${LAPTOP}', 'Sam L', '2026-10-01'), ('${OTHER}', 'Pat', now()), ('${BOSS}', 'Boss', now());
    insert into group_access (user_id) values ('${PHONE}'), ('${LAPTOP}'), ('${OTHER}');
    insert into events (id, title, starts_at, created_by) values ('${U(50)}', 'Hers', now(), '${LAPTOP}'), ('${U(51)}', 'B', now(), null);
    insert into rsvps (event_id, occurrence_date, user_id, status, updated_at) values
      ('${U(50)}', '2027-01-12', '${PHONE}', 'yes', '2027-01-01'), ('${U(50)}', '2027-01-12', '${LAPTOP}', 'no', '2027-01-02'),
      ('${U(50)}', '2027-01-19', '${PHONE}', 'yes', '2027-01-02'), ('${U(50)}', '2027-01-19', '${LAPTOP}', 'no', '2027-01-01'),
      ('${U(51)}', '2027-01-12', '${LAPTOP}', 'yes', now());
    insert into event_signups (event_id, occurrence_date, user_id, note) values
      ('${U(50)}', '2027-01-12', '${PHONE}', null), ('${U(50)}', '2027-01-12', '${LAPTOP}', 'chips');
    insert into messages (id, user_id, body) values ('${U(60)}', '${OTHER}', 'hi'), ('${U(61)}', '${LAPTOP}', 'mine');
    insert into message_reactions (message_id, user_id, emoji) values
      ('${U(60)}', '${PHONE}', 'x'), ('${U(60)}', '${LAPTOP}', 'x'), ('${U(60)}', '${LAPTOP}', 'y');
    insert into reading_plans (id, name, starts_on) values ('${U(70)}', 'P', now()), ('${U(71)}', 'Q', now());
    insert into reading_plan_members (plan_id, user_id) values
      ('${U(70)}', '${PHONE}'), ('${U(70)}', '${LAPTOP}'), ('${U(71)}', '${LAPTOP}');
    insert into readings (id, user_id, reading_date, reference) values ('${U(80)}', '${LAPTOP}', now(), 'John 1');
    insert into reading_reactions (reading_id, user_id, emoji) values ('${U(80)}', '${PHONE}', 'x'), ('${U(80)}', '${LAPTOP}', 'x');
    insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ('${LAPTOP}', 'e', 'p', 'a');`);

  const policies = () => all("select tablename, policyname, cmd, roles::text, permissive, qual, with_check from pg_policies order by 1, 2");
  const before = await policies();
  await db.exec(await sql("16_devices.sql"));
  const after = await policies();
  await db.exec(await sql("16_devices.sql"));
  assert.deepEqual(await policies(), after, "re-running changes nothing");
  // Apart from who "you" are, every rule is exactly what it was.
  const undo = (s) => s && s.replace(/\( SELECT (public\.)?current_person\(\)( AS current_person)?\)/g, "auth.uid()");
  assert.deepEqual(after.map((p) => ({ ...p, qual: undo(p.qual), with_check: undo(p.with_check) })), before);
  assert.ok(!JSON.stringify(after).includes("auth.uid()"));

  // Every table that hangs off a member is handled before that member goes.
  const src = await one("select prosrc from pg_proc where proname = 'merge_person'");
  for (const { t, c } of await all(`select conrelid::regclass::text t, attname c from pg_constraint
      join pg_attribute on attrelid = conrelid and attnum = conkey[1] where contype = 'f' and confrelid = 'members'::regclass`))
    assert.match(src, new RegExp(`update ${t}\\s+set ${c}\\s+= dst`), `${t} isn't merged`);

  // Codes: yours only, never an invite code, and only from inside the group.
  await assert.rejects(as(FRESH, "select create_link_code()"), /permission denied/);
  await assert.rejects(as(OTHER, `select create_link_code('${PHONE}')`), /permission denied/);
  await assert.rejects(as(OTHER, `select merge_person('${PHONE}', '${OTHER}')`), /permission denied/);
  assert.equal((await as(PHONE, "select * from link_codes")).length, 0);
  const old = await val(PHONE, "select create_link_code()");
  const code = await val(PHONE, "select create_link_code()");
  assert.match(code, /^[G-Z]{8}$/);
  assert.deepEqual(await link(LAPTOP, old), { status: "wrong" }, "a newer code replaces the last");
  assert.deepEqual(await link(PHONE, code), { status: "same", name: "Sam" });

  // Preview changes nothing; confirming folds the laptop's person into the phone's.
  assert.deepEqual(await link(LAPTOP, code), { status: "preview", name: "Sam", moves: "Sam L" });
  assert.equal(await one("select count(*)::int from members"), 4);
  assert.deepEqual(await link(LAPTOP, ` ${code.toLowerCase().slice(0, 4)}-${code.slice(4)}`, true), { status: "ok", name: "Sam" });
  assert.deepEqual(await link(FRESH, code), { status: "wrong" }, "codes work once");
  assert.equal(await val(LAPTOP, "select current_person()"), PHONE);
  assert.deepEqual(await all("select display_name from members order by 1"), [{ display_name: "Boss" }, { display_name: "Pat" }, { display_name: "Sam" }]);
  assert.deepEqual(await all(`select event_id, occurrence_date::text d, status, user_id from rsvps order by 1, 2`), [
    { event_id: U(50), d: "2027-01-12", status: "no", user_id: PHONE },
    { event_id: U(50), d: "2027-01-19", status: "yes", user_id: PHONE },
    { event_id: U(51), d: "2027-01-12", status: "yes", user_id: PHONE },
  ]);
  assert.deepEqual(await all("select user_id, note from event_signups"), [{ user_id: PHONE, note: "chips" }]);
  for (const [t, c, n] of [["messages", "user_id", 1], ["message_reactions", "user_id", 2], ["readings", "user_id", 1],
    ["reading_reactions", "user_id", 1], ["reading_plan_members", "user_id", 2], ["events", "created_by", 1], ["push_subscriptions", "user_id", 1]]) {
    assert.equal(await one(`select count(*)::int from ${t} where ${c} = '${PHONE}'`), n, t);
    assert.equal(await one(`select count(*)::int from ${t} where ${c} = '${LAPTOP}'`), 0, t);
  }

  // Both devices now act as Sam, and still not as anyone else.
  await as(LAPTOP, `insert into messages (user_id, body) values ('${PHONE}', 'from laptop') returning 1`);
  assert.equal((await as(PHONE, "update messages set body = 'edited' where body = 'from laptop' returning 1")).length, 1);
  await assert.rejects(as(LAPTOP, `insert into messages (user_id, body) values ('${LAPTOP}', 'x')`), /row-level security/);
  await assert.rejects(as(LAPTOP, `insert into messages (user_id, body) values ('${OTHER}', 'x')`), /row-level security/);
  assert.equal((await as(LAPTOP, `update messages set body = 'x' where user_id = '${OTHER}' returning 1`)).length, 0);
  assert.equal(await val(LAPTOP, "select is_admin()"), false);

  // A brand new device gets into the group with the code alone.
  assert.equal(await val(FRESH, "select has_group_access()"), false);
  assert.deepEqual(await link(FRESH, await val(LAPTOP, "select create_link_code()"), true), { status: "ok", name: "Sam" });
  assert.equal(await val(FRESH, "select has_group_access()"), true);

  // Typed the wrong person's code? Typing the right one moves just this device.
  const pat = await val(OTHER, "select create_link_code()");
  assert.deepEqual(await link(FRESH, pat), { status: "preview", name: "Pat", moves: null });
  await link(FRESH, pat, true);
  assert.equal(await val(FRESH, "select current_person()"), OTHER);
  assert.equal(await one(`select count(*)::int from members where user_id = '${PHONE}'`), 1, "Sam is untouched");

  // Lost the only device: an admin makes the code. It lasts longer.
  const help = await val(BOSS, `select create_link_code('${PHONE}')`, EMAIL);
  assert.ok(await one("select expires_at > now() + interval '23 hours' from link_codes"));
  await link(FRESH2, help, true);
  assert.equal(await val(FRESH2, "select current_person()"), PHONE);
  assert.equal(await val(FRESH2, "select is_admin()"), false);

  // An admin's email sign-in joined to their phone is still an admin.
  await link(BOSS, await val(FRESH2, "select create_link_code()"), true, EMAIL);
  assert.equal(await val(BOSS, "select current_person()", EMAIL), PHONE);
  assert.equal(await val(BOSS, "select is_admin()", EMAIL), true);

  // Removing a person shuts out all their devices, and expired codes are dead.
  const late = await val(PHONE, "select create_link_code()");
  await db.exec(`update link_codes set expires_at = now() - interval '1 second'; delete from group_access where user_id = '${PHONE}'`);
  assert.deepEqual(await link(OTHER, late), { status: "wrong" });
  for (const d of [PHONE, LAPTOP, FRESH2]) assert.equal(await val(d, "select has_group_access()"), false);
  for (let i = 0; i < 30; i++) await link(FRESH2, "GGGGGGGG");
  assert.deepEqual(await link(FRESH2, "GGGGGGGG"), { status: "wait" });
});
