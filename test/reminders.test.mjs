import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runReminders } from "../scripts/reminders-core.mjs";

// Just enough of supabase-js for the job.
function fakeDb(data) {
  const same = (a, b) => ["event_id", "occurrence_date", "reminder_offset_minutes"].every((k) => a[k] === b[k]);
  return { from: (t) => {
    const ok = { data: data[t], error: null };
    const sel = { eq: async () => ok, gte: async () => ok, then: (r) => r(ok) };
    return {
      select: () => sel,
      insert: async (r) => data[t].some((x) => same(x, r)) ? { error: { code: "23505" } } : (data[t].push(r), { error: null }),
      delete: () => ({
        match: async (r) => { data[t] = data[t].filter((x) => !same(x, r)); },
        in: async (_, eps) => { data[t] = data[t].filter((x) => !eps.includes(x.endpoint)); },
      }),
    };
  } };
}
const world = () => ({
  events: [{ id: "e1", title: "C-Group", starts_at: "2026-09-15T23:00:00Z", rrule: "FREQ=WEEKLY" }],
  event_reminders: [{ event_id: "e1", offset_minutes: 60 }],
  event_exceptions: [], notification_log: [],
  push_subscriptions: [{ endpoint: "https://a", p256dh: "p", auth: "a" }, { endpoint: "https://gone", p256dh: "p", auth: "a" }],
});

test("sends once, at 6 PM for a 7 PM event, after the clock change", async () => {
  const data = world(), db = fakeDb(data), sent = [];
  const send = async (sub, payload) => {
    if (sub.endpoint === "https://gone") throw Object.assign(new Error(), { statusCode: 410 });
    sent.push(JSON.parse(payload));
  };
  const at = (now) => runReminders({ db, send, now: new Date(now) });
  assert.equal(await at("2026-11-10T22:50:00Z"), 0, "5:50 PM is too early");
  assert.equal(await at("2026-11-10T23:00:00Z"), 1, "6:00 PM");
  assert.equal(await at("2026-11-10T23:05:00Z"), 0, "not twice");
  assert.match(sent[0].body, /Nov 10.*7:00/);
  assert.match(sent[0].url, /event=e1&date=2026-11-10$/);
  assert.deepEqual(data.push_subscriptions.map((s) => s.endpoint), ["https://a"], "dead device removed");
});
test("retries a failed send, but not once the event has started", async () => {
  const data = world(), db = fakeDb(data);
  const now = new Date("2026-11-10T23:00:00Z");
  assert.equal(await runReminders({ db, now, send: async () => { throw Object.assign(new Error(), { statusCode: 500 }); } }), 0);
  assert.equal(data.notification_log.length, 0);
  assert.equal(await runReminders({ db, now: new Date("2026-11-11T00:01:00Z"), send: async () => {} }), 0);
  assert.equal(await runReminders({ db, now, send: async () => {} }), 1);
});
test("the deployable function is up to date with its source", async () => {
  const { build } = await import("esbuild");
  const root = new URL("../", import.meta.url).pathname;
  const r = await build({ entryPoints: [`${root}scripts/reminders-function.js`], write: false, bundle: true,
    format: "esm", platform: "neutral", target: "es2022", external: ["npm:*"] });
  const file = await readFile(`${root}supabase/functions/send-reminders/index.ts`, "utf8");
  assert.ok(file.includes(r.outputFiles[0].text.trim().slice(0, 5000)) && file.endsWith(r.outputFiles[0].text.slice(-3000)), "run npm run build:vendor");
});
