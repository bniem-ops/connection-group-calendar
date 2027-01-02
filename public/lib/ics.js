// Calendar files (.ics): the one-time copy, sharing one event, and the feed that
// calendar apps subscribe to (scripts/calendar-feed-function.js).

import { ymd } from "./tz.js";

const utc = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const esc = (s) => String(s).replace(/([,;\\])/g, "\\$1").replace(/\r\n?|\n/g, "\\n");

// Lines may be at most 75 bytes; longer ones continue after a line break and a space.
function fold(line) {
  const size = (c) => (c < "\u0080" ? 1 : c < "\u0800" ? 2 : c.length > 1 ? 4 : 3);
  let out = "", n = 0;
  for (const c of line) {
    if (n + size(c) > 74) { out += "\r\n "; n = 1; }
    out += c; n += size(c);
  }
  return out;
}

// "2027-03-16" -> "20270317"
const dayAfter = (day) => new Date(Date.parse(`${day}T12:00:00Z`) + 86400000).toISOString().slice(0, 10).replace(/-/g, "");

// occs: occurrences from expand.js. feed: { name, link(occ) } when it's a subscription.
export function toIcs(occs, feed = null, now = new Date()) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Connection Group Calendar//EN", "CALSCALE:GREGORIAN"];
  if (feed) {
    lines.push("METHOD:PUBLISH", `X-WR-CALNAME:${esc(feed.name)}`, `NAME:${esc(feed.name)}`,
      "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H");
  }
  for (const o of occs) {
    lines.push("BEGIN:VEVENT", `UID:${o.event.id}-${o.date}@connection-group`, `DTSTAMP:${utc(now)}`);
    if (o.event.all_day) {
      const day = ymd(o.start);
      lines.push(`DTSTART;VALUE=DATE:${day.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${dayAfter(day)}`, "TRANSP:TRANSPARENT");
    } else {
      lines.push(`DTSTART:${utc(o.start)}`, `DTEND:${utc(o.end || new Date(+o.start + 3600000))}`);
    }
    lines.push(`SUMMARY:${esc(o.title)}`);
    if (o.location) lines.push(`LOCATION:${esc(o.location)}`);
    if (o.note) lines.push(`DESCRIPTION:${esc(o.note)}`);
    if (feed) lines.push(`URL:${feed.link(o)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
