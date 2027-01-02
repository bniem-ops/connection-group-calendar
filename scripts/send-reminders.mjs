// Runs the reminder job once, by hand. The scheduled version is the Supabase
// function send-reminders (see supabase/14_reminder_schedule.sql).
//
// Non-secret config comes from public/config.js. Secrets come from env:
//   SUPABASE_SECRET_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT

import { createClient } from "@supabase/supabase-js";
import webpush from "web-push";
import {
  SUPABASE_URL, VAPID_PUBLIC_KEY,
} from "../public/config.js";
import { runReminders } from "./reminders-core.mjs";

const SERVICE_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "mailto:admin@example.com";

function fail(msg) { console.error("ERROR:", msg); process.exit(1); }

if (!SERVICE_KEY) fail("SUPABASE_SECRET_KEY is not set.");
if (!VAPID_PRIVATE_KEY) fail("VAPID_PRIVATE_KEY is not set.");
if (String(SUPABASE_URL).startsWith("TODO")) fail("public/config.js still has placeholder SUPABASE_URL.");
if (String(VAPID_PUBLIC_KEY).startsWith("TODO")) fail("public/config.js still has placeholder VAPID_PUBLIC_KEY.");

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

runReminders({ db, send: (sub, payload) => webpush.sendNotification(sub, payload) })
  .then((n) => console.log(`Done. ${n} reminder(s) sent.`))
  .catch((e) => fail(e.stack || e.message));
