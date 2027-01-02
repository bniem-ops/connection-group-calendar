// Turning on notifications saves the device under the person, not the browser's
// own sign-in: once a device is linked the database refuses anything else.
import test from "node:test";
import assert from "node:assert/strict";

const BROWSER = "00000000-0000-0000-0000-000000000001", PERSON = "00000000-0000-0000-0000-000000000002";
const store = new Map();
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: BROWSER, exp })}.c2ln`;
const user = { id: BROWSER, is_anonymous: true, aud: "authenticated" };
const saved = [];
const sub = { toJSON: () => ({ endpoint: "https://push/1", keys: { p256dh: "p", auth: "a" } }), unsubscribe: async () => true };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const define = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
define("localStorage", { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) });
define("Notification", { permission: "granted", requestPermission: async () => "granted" });
define("navigator", { userAgent: "test", serviceWorker: { ready: Promise.resolve({ pushManager: { getSubscription: async () => sub, subscribe: async () => sub } }) } });
define("window", { PushManager: true, Notification: true });
define("fetch", async (url, init = {}) => {
  url = String(url.url ?? url);
  if (url.includes("/auth/v1/signup")) return json({ access_token: token, refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: exp, user });
  if (url.includes("/rpc/current_person")) return json(PERSON);
  if (url.includes("/push_subscriptions")) {
    const row = JSON.parse(init.body);
    if (row.user_id !== PERSON) return json({ code: "42501", message: "new row violates row-level security policy" }, 403);
    saved.push(row);
    return json(null, 201);
  }
  throw new Error("unexpected request: " + url);
});

test("a linked device can turn on notifications", async () => {
  const { subscribe } = await import("../public/lib/push.js");
  await subscribe();
  assert.deepEqual(saved.map((r) => [r.user_id, r.active]), [[PERSON, true]]);
});
