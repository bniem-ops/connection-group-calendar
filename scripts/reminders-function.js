// Source of the Supabase Edge Function `send-reminders`. `npm run build:vendor`
// bundles it into supabase/functions/send-reminders/index.ts, the file to deploy.
//
// Called every 5 minutes by supabase/14_reminder_schedule.sql. Uses the same
// VAPID_* secrets as notify-message. Turn JWT verification off: callers prove
// themselves with a secret that only the database and this function can read.

import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";
import { runReminders } from "./reminders-core.mjs";

const env = (k) => Deno.env.get(k);
// Prefer the new secret key; fall back to the legacy one being retired in 2027.
const serviceKey = JSON.parse(env("SUPABASE_SECRET_KEYS") ?? "{}").default ?? env("SUPABASE_SERVICE_ROLE_KEY");
const db = createClient(env("SUPABASE_URL"), serviceKey, { auth: { persistSession: false } });
webpush.setVapidDetails(
  env("VAPID_SUBJECT") ?? "mailto:admin@example.com", env("VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY"));

Deno.serve(async (req) => {
  const { data, error } = await db.from("reminder_secret").select("secret").maybeSingle();
  if (error || !data || req.headers.get("x-reminder-secret") !== data.secret) {
    return new Response("forbidden", { status: 403 });
  }
  try {
    const sent = await runReminders({ db, send: (sub, payload) => webpush.sendNotification(sub, payload) });
    await db.from("reminder_status").update({ last_run_at: new Date().toISOString() }).eq("id", true);
    return Response.json({ sent });
  } catch (e) {
    console.error(e);
    return Response.json({ error: "failed" }, { status: 500 });
  }
});
