// Wrong codes must only slow down whoever enters them (supabase/17_join_limit.sql).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const dir = new URL("../supabase/", import.meta.url);
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`;

test("a stranger's wrong codes don't lock anyone else out", async () => {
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
  const files = (await readdir(dir)).filter((f) => /^(0[1-9]|1[0-35-7])_/.test(f) && !f.startsWith("06")).sort();
  assert.ok(files.some((f) => f.startsWith("17")));
  for (const f of files) await db.exec(await readFile(new URL(f, dir), "utf8"));
  await db.exec(await readFile(new URL("17_join_limit.sql", dir), "utf8"));   // safe to re-run
  await db.exec(`insert into auth.users values ('${U(1)}'), ('${U(2)}'), ('${U(3)}');
    insert into members (user_id, display_name) values ('${U(3)}', 'Sam');
    insert into link_codes values ('${U(3)}', 'GHJKMNPQ', now() + interval '1 hour');`);
  const code = (await db.query("select code from group_invite")).rows[0].code;
  const as = async (uid, q) => {
    await db.exec(`select set_config('app.jwt', '{"sub":"${uid}"}', false); set role authenticated;`);
    try { return Object.values((await db.query(q)).rows[0])[0]; } finally { await db.exec("reset role"); }
  };
  for (let i = 0; i < 10; i++) assert.equal(await as(U(1), "select join_group('nope')"), "wrong");
  assert.equal(await as(U(1), `select join_group('${code}')`), "wait", "the guesser has to wait");
  assert.equal((await as(U(1), "select link_device('GHJKMNPQ')")).status, "wait", "for device codes too");
  assert.equal((await as(U(2), "select link_device('GHJKMNPQ')")).status, "preview");
  assert.equal(await as(U(2), `select join_group('${code}')`), "ok", "everyone else can still join");
});
