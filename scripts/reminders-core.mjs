// The reminder job itself, shared by the scheduled Supabase function
// (scripts/reminders-function.js) and the manual runner (send-reminders.mjs).

import { rrulestr } from "../public/vendor/rrule.js";
import { recurringStarts } from "../public/lib/expand.js";
import { APP_URL, GROUP_TIMEZONE } from "../public/config.js";

const LOOKBACK_MS = 90 * 60 * 1000; // catch reminders missed by a skipped run
const SLACK_MS = 2 * 60 * 1000;     // allow firing slightly early
const WINDOW_AHEAD_DAYS = 45;

const ymdInTz = (d) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: GROUP_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(d);
const timeInTz = (d) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: GROUP_TIMEZONE, weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit",
  }).format(d);

function expand(event, rangeStart, rangeEnd) {
  const start = new Date(event.starts_at);
  const cancelled = new Set(
    (event.exceptions || []).filter((x) => x.status === "cancelled").map((x) => x.occurrence_date)
  );
  let starts = [];
  if (!event.rrule) {
    if (start >= rangeStart && start < rangeEnd) starts = [start];
  } else {
    try {
      starts = recurringStarts(event, rangeStart, rangeEnd, rrulestr);
    } catch (e) {
      console.warn("bad rrule", event.id, e.message);
      return [];
    }
  }
  return starts
    .map((s) => ({ start: s, date: ymdInTz(s) }))
    .filter((o) => !cancelled.has(o.date));
}

// db: Supabase client with the service role. send(subscription, payload): Web Push.
// Safe to overlap or repeat: each reminder is claimed in notification_log first.
// Resolves to the number of reminders sent.
export async function runReminders({ db, send, now = new Date() }) {
  const rangeStart = new Date(now.getTime() - 2 * 86400000);
  const rangeEnd = new Date(now.getTime() + WINDOW_AHEAD_DAYS * 86400000);

  const [evRes, remRes, excRes, subRes, logRes] = await Promise.all([
    db.from("events").select("*"),
    db.from("event_reminders").select("*"),
    db.from("event_exceptions").select("*"),
    db.from("push_subscriptions").select("*").eq("active", true),
    db.from("notification_log").select("event_id, occurrence_date, reminder_offset_minutes")
      .gte("occurrence_date", ymdInTz(rangeStart)),
  ]);
  for (const r of [evRes, remRes, excRes, subRes, logRes]) if (r.error) throw new Error(r.error.message);

  const remByEvent = new Map();
  for (const r of remRes.data) {
    if (!remByEvent.has(r.event_id)) remByEvent.set(r.event_id, []);
    remByEvent.get(r.event_id).push(r);
  }
  const excByEvent = new Map();
  for (const x of excRes.data) {
    if (!excByEvent.has(x.event_id)) excByEvent.set(x.event_id, []);
    excByEvent.get(x.event_id).push(x);
  }
  const already = new Set(
    logRes.data.map((l) => `${l.event_id}|${l.occurrence_date}|${l.reminder_offset_minutes}`)
  );

  const subs = subRes.data;
  console.log(`${subs.length} active subscription(s); ${evRes.data.length} event(s).`);
  if (!subs.length) { return 0; }

  const due = [];
  for (const ev of evRes.data) {
    const reminders = remByEvent.get(ev.id) || [];
    if (!reminders.length) continue;
    ev.exceptions = excByEvent.get(ev.id) || [];
    const occ = expand(ev, rangeStart, rangeEnd);
    for (const o of occ) {
      if (!ev.all_day && o.start <= now) continue; // too late to be useful
      for (const r of reminders) {
        const fireAt = new Date(o.start.getTime() - r.offset_minutes * 60000);
        if (fireAt.getTime() > now.getTime() + SLACK_MS) continue;
        if (fireAt.getTime() < now.getTime() - LOOKBACK_MS) continue;
        const key = `${ev.id}|${o.date}|${r.offset_minutes}`;
        if (already.has(key)) continue;
        due.push({ ev, occ: o, offset: r.offset_minutes, key });
      }
    }
  }

  if (!due.length) { console.log("No reminders due this run."); return 0; }
  console.log(`${due.length} reminder(s) due.`);

  let sentCount = 0;
  const deadEndpoints = new Set();
  for (const item of due) {
    const { ev, occ, offset, key } = item;
    const body = ev.all_day
      ? `${ymdInTz(occ.start)}${ev.location ? " · " + ev.location : ""}`
      : `${timeInTz(occ.start)}${ev.location ? " · " + ev.location : ""}`;
    const payload = JSON.stringify({
      title: ev.title,
      body,
      url: `${String(APP_URL).replace(/\/$/, "")}/?event=${ev.id}&date=${occ.date}`,
      tag: key,
    });

    const claim = { event_id: ev.id, occurrence_date: occ.date, reminder_offset_minutes: offset };
    const ins = await db.from("notification_log").insert(claim);
    if (ins.error) {
      // 23505: another run already has it.
      if (ins.error.code !== "23505") console.warn("log insert failed:", ins.error.message);
      continue;
    }

    let ok = 0, retryable = 0;
    await Promise.all(
      subs.map(async (s) => {
        try {
          await send(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            payload
          );
          ok++;
        } catch (err) {
          const code = err.statusCode || err.status;
          if (code === 404 || code === 410) deadEndpoints.add(s.endpoint);
          else {
            retryable++;
            console.warn(`send failed (${code}) for ${s.endpoint.slice(0, 40)}...`);
          }
        }
      })
    );

    // Nobody got it and it may work next time: let the next run try again.
    if (!ok && retryable) await db.from("notification_log").delete().match(claim);
    else sentCount++;
    console.log(`sent "${ev.title}" (${occ.date}, ${offset}m) to ${ok}/${subs.length}`);
  }

  if (deadEndpoints.size) {
    await db.from("push_subscriptions").delete().in("endpoint", [...deadEndpoints]);
    console.log(`pruned ${deadEndpoints.size} dead subscription(s).`);
  }
  return sentCount;
}
