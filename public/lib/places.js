// Places: the name people see, and the address Open in Maps looks up.

// Words that end a name only the group would know, like "The Smiths' house".
const OURS = /(household|house|home|residence|family|['’]s?|\))$/i;

// What to look up in Maps, or "" when a map would find nothing useful. An address
// typed straight into Where still works; a name by itself doesn't.
export function mapsQuery(location, address) {
  if (address) return address;
  const t = (location || "").trim();
  return /^\d+\S*\s+.*[a-z]{2}/i.test(t) && !OURS.test(t) ? t : "";
}

// Every place used so far, most used first. Each has the newest address that went with it.
export function knownPlaces(events) {
  const byName = new Map();
  const add = (name, address, when) => {
    name = (name || "").trim();
    if (!name) return;
    const key = name.toLowerCase();
    const p = byName.get(key) || { name, address: "", when: "", uses: 0 };
    p.uses++;
    if (address && when >= p.when) { p.address = address; p.when = when; p.name = name; }
    byName.set(key, p);
  };
  for (const e of events) {
    add(e.location, e.address, e.starts_at);
    for (const x of e.exceptions || []) if (x.override_location) add(x.override_location, x.override_address, x.occurrence_date);
  }
  return [...byName.values()].sort((a, b) => b.uses - a.uses).map(({ name, address }) => ({ name, address }));
}
