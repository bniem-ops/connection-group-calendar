// Removing someone stops their notifications (supabase/19_removed_members.sql), on the real SQL files.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const dir = new URL("../supabase/", import.meta.url);
const sql = (f) => readFile(new URL(f, dir), "utf8");
const U = (n) => `00000000-0000-0000-0000-0000000000${String(n).padStart(2, "0")}`;
const SAM = U(1), LAPTOP = U(2), PAT = U(3), BOSS = U(4), GONE = U(5);
const EMAIL = "boss@example.com";

test("people no longer in the group stop getting notifications", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users (id uuid primary key, email varchar(255));
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('app.jwt', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;
    create publication supabase_realtime;`);
  const files = (await readdir(dir)).filter((f) => /^(0[1-57-9]|1[0-35-7])_/.test(f)).sort();
  for (const f of files) await db.exec(await sql(f));

  const as = async (sub, q, email) => {
    await db.exec(`select set_config('app.jwt', '${JSON.stringify({ sub, email })}', false); set role authenticated;`);
    try { return (await db.query(q)).rows; } finally { await db.exec("reset role"); }
  };
  const val = async (...a) => Object.values((await as(...a))[0])[0];
  const notified = async () => (await db.query("select endpoint from push_subscriptions where active order by 1")).rows.map((r) => r.endpoint);
  const remove = (id) => db.exec(`delete from group_access where user_id = '${id}'`);

  await db.exec(`
    insert into auth.users (id, email) values ('${SAM}', null), ('${LAPTOP}', null), ('${PAT}', null), ('${BOSS}', 'Boss@example.com'), ('${GONE}', null);
    delete from admins; insert into admins values ('${EMAIL}');
    insert into members (user_id, display_name) values ('${SAM}', 'Sam'), ('${LAPTOP}', 'Sam L'), ('${PAT}', 'Pat'), ('${BOSS}', 'Boss'), ('${GONE}', 'Gone');
    insert into group_access (user_id) values ('${SAM}'), ('${LAPTOP}'), ('${PAT}');
    insert into messages (user_id, body) values ('${SAM}', 'hi');
    insert into push_subscriptions (user_id, endpoint, p256dh, auth) values
      ('${SAM}', 'sam', 'p', 'a'), ('${LAPTOP}', 'laptop', 'p', 'a'), ('${PAT}', 'pat', 'p', 'a'), ('${BOSS}', 'boss', 'p', 'a'), ('${GONE}', 'gone', 'p', 'a');`);

  // Installing it catches anyone removed earlier, and keeps an admin who never used a code.
  await db.exec(await sql("19_removed_members.sql"));
  await db.exec(await sql("19_removed_members.sql"));
  assert.deepEqual(await notified(), ["boss", "laptop", "pat", "sam"]);

  // Joining two devices removes a leftover person, which must not silence either device.
  await as(LAPTOP, `select link_device('${await val(SAM, "select create_link_code()")}', true)`);
  assert.deepEqual(await notified(), ["boss", "laptop", "pat", "sam"]);

  // Removed: every device goes quiet, nobody else's does, and what they wrote stays.
  await remove(SAM);
  assert.deepEqual(await notified(), ["boss", "pat"]);
  assert.equal((await db.query("select 1 from messages where body = 'hi'")).rows.length, 1);

  // They can't switch it back on themselves.
  await as(SAM, "update push_subscriptions set active = true");
  await assert.rejects(as(SAM, `insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ('${SAM}', 'new', 'p', 'a')`), /row-level security/);
  await assert.rejects(as(SAM, "select stop_removed_notifications()"), /permission denied/);
  assert.deepEqual(await notified(), ["boss", "pat"]);

  // Back in with the code: notifications resume.
  const code = (await db.query("select code from group_invite")).rows[0].code;
  assert.equal(await val(LAPTOP, `select join_group('${code}')`), "ok");
  assert.deepEqual(await notified(), ["boss", "laptop", "pat", "sam"]);

  // An admin keeps access by email until they stop being one.
  await db.exec("delete from admins");
  assert.deepEqual(await notified(), ["laptop", "pat", "sam"]);
});
