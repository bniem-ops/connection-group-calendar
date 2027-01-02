// Chat replies and photos (supabase/20_chat_replies_photos.sql): photos must be
// exactly as private as messages. Supabase's storage tables are stood in for.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const dir = new URL("../supabase/", import.meta.url);
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const SAM = U(1), LAPTOP = U(2), PAT = U(3), STRANGER = U(4), BOSS = U(5);

test("chat photos are only for the group", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('app.jwt', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, metadata jsonb, unique (bucket_id, name));
    alter table storage.objects enable row level security;
    grant usage on schema auth, public, storage to anon, authenticated;
    grant all on storage.objects to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;
    create publication supabase_realtime;`);
  const files = (await readdir(dir)).filter((f) => /^(0[1-9]|1[0-35-7]|20)_/.test(f) && !f.startsWith("06")).sort();
  for (const f of files) await db.exec(await readFile(new URL(f, dir), "utf8"));
  await db.exec(await readFile(new URL("20_chat_replies_photos.sql", dir), "utf8"));   // safe to re-run

  const as = async (sub, q, email, role = "authenticated") => {
    await db.exec(`select set_config('app.jwt', '${JSON.stringify(sub ? { sub, email } : {})}', false); set role ${role};`);
    try { return (await db.query(q)).rows; } finally { await db.exec("reset role"); }
  };
  const put = (who, name) => as(who, `insert into storage.objects (bucket_id, name, metadata) values ('chat-photos', '${name}', '{"size": 300000}') returning name`);
  const see = async (...a) => (await as(a[0], "select name from storage.objects", ...a.slice(1))).length;
  const del = async (who, name, email) => (await as(who, `delete from storage.objects where name = '${name}' returning 1`, email)).length;

  await db.exec(`insert into auth.users values ('${SAM}'), ('${LAPTOP}'), ('${PAT}'), ('${STRANGER}'), ('${BOSS}');
    insert into admins values ('boss@example.com');
    insert into members (user_id, display_name) values ('${SAM}', 'Sam'), ('${LAPTOP}', 'Sam L'), ('${PAT}', 'Pat');
    insert into group_access (user_id) values ('${SAM}'), ('${LAPTOP}'), ('${PAT}');`);
  assert.deepEqual((await db.query("select public from storage.buckets")).rows, [{ public: false }]);

  await put(SAM, `${SAM}/a.jpg`);
  await put(LAPTOP, `${LAPTOP}/b.jpg`);
  await assert.rejects(put(SAM, `${PAT}/x.jpg`), /row-level security/);
  await assert.rejects(put(STRANGER, `${STRANGER}/x.jpg`), /row-level security/);
  await assert.rejects(as(SAM, "insert into storage.objects (bucket_id, name) values ('other', 'x')"), /row-level security/);
  assert.equal(await see(PAT), 2);
  assert.equal(await see(STRANGER), 0);
  assert.equal(await see(null, undefined, "anon"), 0);

  const post = (who, path) => as(who, `insert into messages (user_id, body, photo_path, photo_w, photo_h) values ('${who}', 'p', '${path}', 4, 3) returning id`);
  const [{ id }] = await post(SAM, `${SAM}/a.jpg`);
  await post(LAPTOP, `${LAPTOP}/b.jpg`);
  await assert.rejects(post(PAT, `${SAM}/a.jpg`), /not your photo/);
  const [{ id: pats }] = await as(PAT, `insert into messages (user_id, body, reply_to) values ('${PAT}', 'nice', '${id}') returning id`);
  await assert.rejects(as(PAT, `update messages set photo_path = '${SAM}/a.jpg' where id = '${pats}'`), /not your photo/);
  assert.equal(await del(PAT, `${SAM}/a.jpg`), 0);

  // Combining two people: the photo stays deletable though its folder has the old id.
  const [{ create_link_code: code }] = await as(SAM, "select create_link_code()");
  await as(LAPTOP, `select link_device('${code}', true)`);
  assert.equal(await del(SAM, `${LAPTOP}/b.jpg`), 1);
  await put(LAPTOP, `${SAM}/c.jpg`);
  assert.equal(await del(BOSS, `${SAM}/a.jpg`, "boss@example.com"), 1);

  // Full, and then removed from the group.
  await db.exec(`update storage.objects set metadata = '{"size": 943718400}'`);
  await assert.rejects(put(PAT, `${PAT}/d.jpg`), /row-level security/);
  await db.exec(`delete from group_access where user_id = '${SAM}'`);
  assert.equal(await see(LAPTOP), 0);
  assert.equal(await del(SAM, `${SAM}/c.jpg`), 0);
});
