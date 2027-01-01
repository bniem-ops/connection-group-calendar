// Recurrence expansion shared by the app and scripts/send-reminders.mjs.
// No imports from a CDN or npm: callers pass in rrule's `rrulestr`.

import { ymd, zonedParts, zonedTimeToInstant } from "./tz.js";

const DAY_MS = 86400000;
const pad = (n) => String(n).padStart(2, "0");

// An instant -> a "floating" Date whose UTC fields are the group's wall clock.
function toWall(date) {
  const p = zonedParts(date);
  return new Date(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute));
}
function fromWall(w) {
  return zonedTimeToInstant(
    w.getUTCFullYear(), w.getUTCMonth() + 1, w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes());
}

// Start instants of a recurring event within [rangeStart, rangeEnd). The rule
// runs on wall-clock time, so a 7 PM event stays at 7 PM when the clocks
// change, and an all-day event stays on its own day.
// Throws if event.rrule can't be parsed.
export function recurringStarts(event, rangeStart, rangeEnd, rrulestr) {
  const w = toWall(new Date(event.starts_at));
  const dtstart =
    `${w.getUTCFullYear()}${pad(w.getUTCMonth() + 1)}${pad(w.getUTCDate())}` +
    `T${pad(w.getUTCHours())}${pad(w.getUTCMinutes())}00Z`;
  const rule = rrulestr(`DTSTART:${dtstart}\nRRULE:${event.rrule}`);
  // Widen by a day each side (wall clock vs UTC), then filter on real instants.
  return rule
    .between(new Date(+rangeStart - DAY_MS), new Date(+rangeEnd + DAY_MS), true)
    .map(fromWall)
    .filter((s) => s >= rangeStart && s < rangeEnd &&
      (!event.recurrence_end || ymd(s) <= event.recurrence_end));
}
