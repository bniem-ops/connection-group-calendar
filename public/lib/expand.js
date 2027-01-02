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

// Every occurrence of an event in [rangeStart, rangeEnd), with changes to single
// dates applied:
//   date   the day the series puts it on. Never changes, so RSVPs, sign-ups and
//          reminders stay attached when one date moves.
//   day    the day it is really on. Show this one.
//   title, location, address, note   what to show for this date
//   change the event_exceptions row if this date was changed, else null
// Throws if event.rrule can't be parsed.
export function occurrencesOf(event, rangeStart, rangeEnd, rrulestr) {
  const first = new Date(event.starts_at);
  const length = event.ends_at ? new Date(event.ends_at) - first : 0;
  const make = (start, end, date, x = null) => ({
    event, start, end, date, day: ymd(start), recurring: !!event.rrule, change: x,
    title: x?.override_title || event.title,
    location: x?.override_location ?? event.location ?? "",
    // Another place for this date never borrows the usual place's address.
    address: x?.override_address ?? (x?.override_location != null ? "" : event.address ?? ""),
    note: x?.override_description ?? event.description ?? "",
  });
  const usual = (s) => (length ? new Date(+s + length) : null);
  // Changes to single dates mean nothing once an event stops repeating.
  if (!event.rrule) {
    return first < rangeEnd && new Date(+first + length) >= rangeStart ? [make(first, usual(first), ymd(first))] : [];
  }

  const changes = new Map((event.exceptions || []).map((x) => [x.occurrence_date, x]));
  const moved = (x) => x && x.status === "modified" && x.override_starts_at;
  const out = [];
  for (const s of recurringStarts(event, rangeStart, rangeEnd, rrulestr)) {
    const date = ymd(s), x = changes.get(date);
    if (x && (x.status === "cancelled" || moved(x))) continue;
    out.push(make(s, usual(s), date, x));
  }
  // Moved dates count where they are now, as long as the series still has them.
  for (const x of changes.values()) {
    if (!moved(x)) continue;
    const start = new Date(x.override_starts_at);
    if (start < rangeStart || start >= rangeEnd || !usualStart(event, x.occurrence_date, rrulestr)) continue;
    out.push(make(start, x.override_ends_at ? new Date(x.override_ends_at) : null, x.occurrence_date, x));
  }
  return out.sort((a, b) => a.start - b.start);
}

// When the series itself puts something on this date, or null if it doesn't.
export function usualStart(event, date, rrulestr) {
  const [y, m, d] = date.split("-").map(Number);
  return recurringStarts(event, zonedTimeToInstant(y, m, d), zonedTimeToInstant(y, m, d + 1), rrulestr)[0] || null;
}
