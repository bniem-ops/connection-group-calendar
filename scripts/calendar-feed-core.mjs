// The subscribed calendar itself, separate from the Supabase function that
// serves it (calendar-feed-function.js) so it can be tested.

import { rrulestr } from "../public/vendor/rrule.js";
import { occurrencesOf } from "../public/lib/expand.js";
import { toIcs } from "../public/lib/ics.js";
import { APP_URL } from "../public/config.js";

const DAY_MS = 86400000;
const BACK_DAYS = 90, AHEAD_DAYS = 400;

// The key from .../calendar-feed/<key>.ics, or null if it can't be one.
export const keyFrom = (url) => /\/([0-9a-f]{64})\.ics$/.exec(new URL(url).pathname)?.[1] || null;

// events: from calendar_feed() in 21_calendar_feed.sql.
// Each date is its own entry rather than a repeat rule, so every calendar app
// shows changed and skipped dates exactly as this app does.
export function buildFeed(events, now = new Date()) {
  const from = new Date(now - BACK_DAYS * DAY_MS), to = new Date(+now + AHEAD_DAYS * DAY_MS);
  const occs = events.flatMap((ev) => {
    try { return occurrencesOf(ev, from, to, rrulestr); }
    catch (e) { console.warn("bad rrule", ev.id, e.message); return []; }
  });
  return toIcs(occs, {
    name: "Connection Group",
    link: (o) => `${APP_URL}/?event=${o.event.id}&date=${o.date}`,
  }, now);
}
