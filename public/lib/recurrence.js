// Expand events (one-off or recurring) into concrete occurrences within a range.
// The maths itself is shared with the reminder job and calendar feed (expand.js).

import { RRule, rrulestr } from "../vendor/rrule.js";
import { occurrencesOf, usualStart } from "./expand.js";
import { ymd } from "./tz.js";

// event: row from `events`, with optional `exceptions` array attached.
// See occurrencesOf() for what an occurrence looks like.
export function expandEvent(event, rangeStart, rangeEnd) {
  try {
    return occurrencesOf(event, rangeStart, rangeEnd, rrulestr);
  } catch (e) {
    console.warn("[recurrence] bad rrule for event", event.id, e);
    return [];
  }
}

// One occurrence by the date its series gives it (o.date), wherever it has been
// moved to. null if it was skipped or the series has nothing that day.
export function occurrenceOn(event, date) {
  const x = (event.exceptions || []).find((e) => e.occurrence_date === date);
  const at = x && x.override_starts_at ? new Date(x.override_starts_at) : usualTimeOn(event, date);
  return (at && expandEvent(event, at, new Date(+at + 1)).find((o) => o.date === date)) || null;
}

// The start time the series gives this date, ignoring changes to it. null if none.
export function usualTimeOn(event, date) {
  if (!event.rrule) { const s = new Date(event.starts_at); return ymd(s) === date ? s : null; }
  try { return usualStart(event, date, rrulestr); } catch { return null; }
}

export function expandAll(events, rangeStart, rangeEnd) {
  const all = [];
  for (const ev of events) all.push(...expandEvent(ev, rangeStart, rangeEnd));
  all.sort((a, b) => a.start - b.start);
  return all;
}

// Build an RRULE body string from the simple editor fields.
export function buildRRule({ freq, interval }) {
  if (!freq) return null;
  const parts = [`FREQ=${freq}`];
  const n = Math.max(1, parseInt(interval, 10) || 1);
  if (n !== 1) parts.push(`INTERVAL=${n}`);
  return parts.join(";");
}

export function describeRRule(rrule, recurrenceEnd) {
  if (!rrule) return "";
  try {
    const r = RRule.fromString(`RRULE:${rrule}`);
    let s = r.toText();
    if (recurrenceEnd) s += ` (until ${recurrenceEnd})`;
    return s.charAt(0).toUpperCase() + s.slice(1);
  } catch {
    return rrule;
  }
}
