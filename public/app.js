// Connection Group - app entry / wiring.
// Phones: three tabs (calendar, reading, chat) with bottom sheets on top.
// >=1100px: categories, month and week side by side; chat and reading slide in.

import { supabase } from "./lib/supabase.js";
import { APP_URL, BIBLE_VERSION, GROUP_TIMEZONE, MEETING_CATEGORY } from "./config.js";
import {
  fetchCategories, fetchEvents, saveEvent, deleteEvent, changeOccurrence, resetOccurrence,
  updateEventTiming, createCategory, updateCategory, deleteCategory,
  fetchRsvps, fetchMembers, setDisplayName, setRsvp, clearRsvp,
} from "./lib/events.js";
import { expandAll, occurrenceOn, usualTimeOn, buildRRule } from "./lib/recurrence.js";
import { toIcs } from "./lib/ics.js";
import { knownPlaces, mapsQuery } from "./lib/places.js";
import { calendarUrl, calendarWorks, appleLink, googleLink } from "./lib/feed.js";
import {
  fetchMessages, sendMessage, removeMessage, subscribeMessages,
  fetchReactions, addReaction, removeReaction,
  fetchMe, markRead, setMuted, fetchMessagesById, PHOTO_BODY,
} from "./lib/chat.js";
import {
  shrinkPhoto, newPhotoPath, uploadPhoto, heldPhoto, holdPhoto, dropPhoto, loadPhoto,
} from "./lib/photos.js";
import { monthGridDays, weekOf, addDays, usualTime } from "./lib/calendar.js";
import {
  fetchReadings, addReading, updateReading, deleteReading, subscribeReadings,
  fetchPlans, joinPlan, leavePlan, savePlan, deletePlan,
  fetchReadingReactions, addReadingReaction, removeReadingReaction,
} from "./lib/scripture.js";
import {
  planLength, planDate, planEnd, planLastShown, planStatus, planHidden, planDayOn,
  parsePassages, bookPassages, BOOKS,
} from "./lib/plans.js";
import { passageLinks } from "./lib/bible.js";
import {
  fetchSignups, claimSignup, assignSignup, deleteSignup, subscribeSignups,
} from "./lib/signup.js";
import {
  getSession, onAuthChange, sendMagicLink, signOut, isEmailUser, ensureAnonSession,
} from "./lib/auth.js";
import {
  pushSupported, getStatus as pushStatus, subscribe as pushSubscribe,
  unsubscribe as pushUnsubscribe,
} from "./lib/push.js";
import {
  hasGroupAccess, joinGroup, fetchInviteCode, newInviteCode, inviteLink, takeCodeFromUrl,
  fetchReminderLastRun,
} from "./lib/access.js";
import {
  personFor, createLinkCode, useLinkCode, isLinkCode, prettyCode, fetchPeople, adminLinkOffer,
} from "./lib/devices.js";
import {
  icon, hydrateIcons, avatar, haptic, openSheet, closeSheet, toast, confirmSheet, askSheet, actionSheet,
} from "./lib/ui.js";
import {
  THEMES, MODES, chosenTheme, chosenMode, applyTheme, chooseTheme, chooseMode, followDevice,
} from "./lib/themes.js";
import { fieldsToInstant, ymd, zonedParts, formatTime, formatDateTime } from "./lib/tz.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const SHOWN_KEY = "gc.shownCategories";
const TAB_KEY = "gc.tab";
const SMOOTH = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
const isDesktop = () => matchMedia("(min-width: 1100px)").matches;

const state = {
  pushOn: false,                    // notifications reach this device
  ready: false,                     // signed in, allowed in, first load done
  loaded: false,                    // has anything to show (fresh or cached)
  loadFailed: false,
  linkSent: false,                  // admin sign-in email just sent
  upNext: "",                       // which event "Next up" shows, and its wording
  justAnswered: null,               // RSVP key to animate on its next render
  agendaCount: 5,                   // rows shown under "Coming up"

  todayStr: "",
  visible: { year: 0, month: 0 },   // 1-12
  selectedDate: "",

  categories: [],
  events: [],
  occByDate: new Map(),

  rsvps: [],
  members: new Map(),
  membersLoaded: false,             // the list came from the server, not the cache
  rsvpMine: new Map(),
  rsvpCounts: new Map(),
  myUserId: null,

  readings: [],                     // scripture log rows
  readingLog: [],                   // readings minus whole-plan reflections
  readingsByDate: new Map(),        // "YYYY-MM-DD" -> [row, ...] from readingLog
  plans: [],                        // every reading plan: { ..., days, people: [user_id] }
  readingSub: null,                 // realtime unsubscribe fn

  signups: [],                      // all event_signups rows
  signupsByEvent: new Map(),        // event_id -> [row, ...] sorted by date
  signupSub: null,
  openOcc: null,                    // occurrence currently shown in #dialog-event, if any

  focusedKey: null,                 // desktop right-rail focused occurrence

  session: null,
  isAdmin: false,
  // Category filter: empty = show everything; otherwise show only these.
  shown: new Set(JSON.parse(localStorage.getItem(SHOWN_KEY) || "[]")),

  composer: { open: false, mode: "new", eventId: null },
  activeTab: "calendar",
  chat: {
    loaded: false, msgs: [], reax: [], unsub: null,
    muted: false, lastReadAt: null,
    attach: null,            // draft: { eventId, occurrenceDate }
    replyTo: null,           // draft: the message being answered
    photo: null,             // draft: { blob, w, h, url }, or { busy } while it's made smaller
    quoted: new Map(),       // answered messages further back than msgs; null = gone
    seen: null,              // ids already drawn, so only new messages animate
  },
  reading: {
    sub: "today",            // "today" | "plan"
    date: null,              // which day the Today sub-tab shows; null = today
    planId: null,            // plan open under Plans; null = the list
    postsShown: 5,           // "What we're learning": posts drawn so far
    justRead: null,          // plan id (or "log") to animate on the next render
    reax: [],                // [{reading_id, user_id, emoji}]
    planExpanded: false,     // "The plan" day list: show all vs window
    whoExpanded: false,      // "who's reading": show all members
  },
};

// ---------- helpers ----------
const el = (t, c, txt) => { const n = document.createElement(t); if (c) n.className = c; if (txt != null) n.textContent = txt; return n; };
const pad = (n) => String(n).padStart(2, "0");
const catById = (id) => state.categories.find((c) => c.id === id);
const catColor = (id) => (catById(id) ? catById(id).color : "#8c8375");
const catName = (id) => (catById(id) ? catById(id).name : "Uncategorized");
// o.date names the occurrence and never changes; o.day is when it is (lib/expand.js).
const occKey = (o) => `${o.event.id}:${o.date}`;
const splitKey = (k) => { const i = k.lastIndexOf(":"); return [k.slice(0, i), k.slice(i + 1)]; };
// Anyone with a session can add events; you can change your own, admins any.
const canEditEvent = (ev) => state.isAdmin || !!(ev && ev.created_by && ev.created_by === state.myUserId);
const eventCreatorName = (ev) => (ev && ev.created_by ? state.members.get(ev.created_by) || null : null);
const dayNum = (dstr) => Number(dstr.slice(8, 10));

// Everything colored by category reads the --cat custom property.
const setCat = (node, id) => { node.style.setProperty("--cat", catColor(id)); return node; };
const catLabel = (id) => setCat(el("span", "catlabel", catName(id)), id);
const btn = (cls, text, onclick, iconName) => {
  const b = el("button", cls);
  b.type = "button";
  if (iconName) b.appendChild(icon(iconName, 18));
  if (text) b.append(text);
  b.onclick = onclick;
  return b;
};
const iconBtn = (name, label, onclick, size) => {
  const b = btn("iconbtn", "", onclick);
  b.appendChild(icon(name, size));
  b.setAttribute("aria-label", label);
  b.title = label;
  return b;
};
const fmtDate = (dateStr, opts) =>
  new Intl.DateTimeFormat(undefined, { timeZone: GROUP_TIMEZONE, ...opts }).format(fieldsToInstant(dateStr, "12:00"));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;
function shortTime(date) {
  return new Intl.DateTimeFormat("en-US", { timeZone: GROUP_TIMEZONE, hour: "numeric", minute: "2-digit", hour12: true })
    .format(date).replace(":00", "").replace(/\s/g, " ");
}
function timeLabel(occ) {
  if (occ.event.all_day) return "All day";
  if (!occ.end) return shortTime(occ.start);
  const a = shortTime(occ.start), b = shortTime(occ.end);
  // "7 – 9 PM" when both halves share AM/PM.
  return `${a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a} – ${b}`;
}
function longDate(date) {
  return new Intl.DateTimeFormat(undefined, { timeZone: GROUP_TIMEZONE, weekday: "short", month: "short", day: "numeric" }).format(date);
}
// Return a short timezone label (e.g. "EST") for the configured zone.
function tzAbbrev(date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZone: GROUP_TIMEZONE, timeZoneName: "short" }).formatToParts(date);
    const tzn = parts.find((p) => p.type === "timeZoneName");
    return (tzn && tzn.value) || GROUP_TIMEZONE;
  } catch (e) {
    return GROUP_TIMEZONE;
  }
}
function monthLabelParts(y, m) {
  const d = fieldsToInstant(`${y}-${pad(m)}-15`, "12:00");
  return {
    month: new Intl.DateTimeFormat(undefined, { timeZone: GROUP_TIMEZONE, month: "long" }).format(d),
    year: String(y),
  };
}
function minutesToText(m) {
  let n, unit;
  if (m % 1440 === 0) { n = m / 1440; unit = "day"; }
  else if (m % 60 === 0) { n = m / 60; unit = "hour"; }
  else { n = m; unit = "minute"; }
  return `${n} ${unit}${n === 1 ? "" : "s"} before`;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function friendly(e) {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e);
  if (/row-level security|permission denied|violates/i.test(m)) return "Your account isn't allowed to make that change.";
  if (/failed to fetch|networkerror|load failed/i.test(m)) return "Couldn't reach the server. Check your connection and try again.";
  return m;
}
const oops = (e) => toast(friendly(e), { kind: "error" });
function setStatus(msg) { $("#status-line").textContent = msg || `Times shown in ${tzAbbrev()}`; }

// ---------- data ----------
async function loadData() {
  try {
    const [cats, evs] = await Promise.all([fetchCategories(), fetchEvents()]);
    state.categories = cats;
    state.events = evs;
    await loadRsvpData();
    state.loaded = true;
    state.loadFailed = false;
    saveCache();
    renderAll();
    setStatus();
  } catch (e) {
    console.error(e);
    if (state.loaded) { toast("Couldn't refresh. Showing what was saved last.", { kind: "error" }); return; }
    state.loadFailed = true;
    renderAll();
  }
}

// ---------- last-known data ----------
// Kept on the device so the app opens straight to the calendar, online or not,
// while the fresh copy loads. Cleared when this person has no access.
const CACHE_KEY = "gc.cache.v1";
const CACHED = ["categories", "events", "rsvps", "readings", "signups", "plans"];
function saveCache() {
  try {
    const c = { uid: state.myUserId, members: [...state.members] };
    for (const k of CACHED) c[k] = state[k];
    localStorage.setItem(CACHE_KEY, JSON.stringify(c));
  } catch { /* storage full or blocked: the app just opens cold */ }
}
function restoreCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (!c || !c.uid) return;
    for (const k of CACHED) state[k] = c[k] || [];
    state.members = new Map(c.members);
    state.myUserId = c.uid;
    state.loaded = true;
    recomputeRsvp(); recomputeReadings(); recomputeSignups();
  } catch { dropCache(); }
}
function dropCache() {
  try { localStorage.removeItem(CACHE_KEY); } catch { /* ignore */ }
  for (const k of CACHED) state[k] = [];
  state.members = new Map();
  state.loaded = false;
  recomputeRsvp(); recomputeReadings(); recomputeSignups();
}
async function loadRsvpData() {
  if (!state.myUserId) return;
  try {
    const [rsvps, members, readings, signups, plans] = await Promise.all([
      fetchRsvps(), fetchMembers(), fetchReadings().catch(() => state.readings),
      fetchSignups().catch(() => state.signups),
      fetchPlans().catch(() => state.plans),
    ]);
    state.rsvps = rsvps;
    state.members = members;
    state.membersLoaded = true;
    state.readings = readings;
    state.signups = signups;
    state.plans = plans;
    recomputeRsvp();
    recomputeReadings();
    recomputeSignups();
  } catch (e) { console.warn("RSVP load failed", e); }
}

function recomputeSignups() {
  const m = new Map();
  for (const r of state.signups) {
    if (!m.has(r.event_id)) m.set(r.event_id, []);
    m.get(r.event_id).push(r);
  }
  for (const list of m.values()) list.sort((a, b) => (a.occurrence_date < b.occurrence_date ? -1 : 1));
  state.signupsByEvent = m;
}
function addSignupLocal(row) {
  state.signups.push(row);
  recomputeSignups();
}
async function removeSignupRow(r) {
  const snap = { ...r };
  state.signups = state.signups.filter((x) => x.id !== r.id);
  recomputeSignups();
  refreshSignupViews(r.event_id);
  try { await deleteSignup(r.id); }
  catch (e) {
    state.signups.push(snap);
    recomputeSignups();
    refreshSignupViews(r.event_id);
    oops(e);
  }
}
function refreshSignupViews(eventId) {
  renderUpNext();
  renderNeedsSnackNudge();
  renderLeftRail();
  renderWeekRail();
  const dlg = $("#dialog-event");
  if (dlg.open && state.openOcc && state.openOcc.event.id === eventId) openEvent(state.openOcc);
}

function recomputeReadings() {
  state.readingLog = state.readings.filter((r) => r.kind !== "reflection");
  const m = new Map();
  for (const r of state.readingLog) {
    if (!m.has(r.reading_date)) m.set(r.reading_date, []);
    m.get(r.reading_date).push(r);
  }
  state.readingsByDate = m;
}

// Fold one changed row into state without a full refetch (optimistic + realtime).
function applyReadingLocal(row, removed) {
  const i = state.readings.findIndex((r) => r.id === row.id);
  if (removed) { if (i >= 0) state.readings.splice(i, 1); }
  else if (i >= 0) state.readings[i] = { ...state.readings[i], ...row };
  else state.readings.push(row);
  recomputeReadings();
}
function recomputeRsvp() {
  state.rsvpMine = new Map();
  state.rsvpCounts = new Map();
  for (const r of state.rsvps) {
    const key = `${r.event_id}:${r.occurrence_date}`;
    let c = state.rsvpCounts.get(key);
    if (!c) { c = { yes: 0, no: 0, going: [], notes: [] }; state.rsvpCounts.set(key, c); }
    const who = { uid: r.user_id, name: state.members.get(r.user_id) || "Someone" };
    if (r.status === "yes") { c.yes++; c.going.push(who); } else c.no++;
    if (r.note) { const t = r.note.trim(); c.notes.push({ ...who, text: t.charAt(0).toUpperCase() + t.slice(1) }); }
    if (r.user_id === state.myUserId) state.rsvpMine.set(key, r.status);
  }
}
function applyRsvpLocal(eventId, date, uid, status, note) {
  const i = state.rsvps.findIndex((r) => r.event_id === eventId && r.occurrence_date === date && r.user_id === uid);
  const oldNote = i >= 0 ? state.rsvps[i].note : null;
  if (i >= 0) state.rsvps.splice(i, 1);
  if (status) state.rsvps.push({ event_id: eventId, occurrence_date: date, user_id: uid, status, note: note !== undefined ? note : oldNote });
  recomputeRsvp();
}

// ---------- occurrence bucketing ----------
function occurrencesForGrid() {
  const { year, month } = state.visible;
  const days = monthGridDays(year, month);
  const rangeStart = fieldsToInstant(days[0].dateStr, "00:00");
  const rangeEnd = fieldsToInstant(addDays(days[41].dateStr, 1), "00:00");
  const occ = expandAll(state.events, rangeStart, rangeEnd)
    .filter((o) => state.shown.size === 0 || state.shown.has(o.event.category_id || "__none__"));
  const map = new Map();
  for (const o of occ) {
    if (!map.has(o.day)) map.set(o.day, []);
    map.get(o.day).push(o);
  }
  for (const list of map.values()) list.sort((a, b) => a.start - b.start);
  return { days, map };
}

// ---------- render orchestration ----------
function renderAll() {
  const { days, map } = occurrencesForGrid();
  state.occByDate = map;
  renderMeets();
  renderMonthBar();
  renderWeekhead();
  renderGrid(days);
  renderUpNext();
  renderCatKey();
  renderDaySection();
  renderDayReadLink();
  renderNeedsSnackNudge();
  renderNextUp();
  renderLeftRail();
  renderWeekRail();
  refreshMe();
}

// "Tuesdays 6:45 PM" in the header, from the meetings actually coming up.
function renderMeets() {
  const cats = new Set(state.categories.filter((c) => c.name.trim().toLowerCase() === MEETING_CATEGORY.toLowerCase()).map((c) => c.id));
  const evs = state.events.filter((e) => !e.all_day && cats.has(e.category_id));
  const now = new Date();
  const when = usualTime(expandAll(evs, now, new Date(now.getTime() + 120 * 86400000)).map((o) => o.start));
  $$(".js-meets").forEach((s) => { s.textContent = when ? ` · ${when}` : ""; });
}

function renderMonthBar() {
  const { month, year } = monthLabelParts(state.visible.year, state.visible.month);
  $("#month-label").innerHTML = `${escapeHtml(month)} <span class="yr">${year}</span>`;
  const t = state.todayStr.split("-").map(Number);
  const isCurrent = t[0] === state.visible.year && t[1] === state.visible.month;
  $("#btn-today").hidden = isCurrent && state.selectedDate === state.todayStr;
}

const WD_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WD_SHORT = ["S", "M", "T", "W", "T", "F", "S"];
function renderWeekhead() {
  const host = $("#weekhead");
  if (host.childElementCount) return;
  for (let i = 0; i < 7; i++) {
    const c = el("div", "weekhead__cell");
    c.innerHTML = `<span class="wh-long">${WD_LONG[i]}</span><span class="wh-short">${WD_SHORT[i]}</span>`;
    host.appendChild(c);
  }
}

function renderGrid(days) {
  const host = $("#grid");
  host.innerHTML = "";
  const desktop = isDesktop();
  const { month } = state.visible;
  const inMonth = (d) => Number(d.dateStr.slice(5, 7)) === month;
  // Drop trailing weeks that belong entirely to next month.
  while (!days.slice(-7).some(inMonth)) days = days.slice(0, -7);

  days.forEach((d, idx) => {
    const list = state.occByDate.get(d.dateStr) || [];
    const isToday = d.dateStr === state.todayStr;
    const isSel = d.dateStr === state.selectedDate;

    // On phones the whole cell is the button; on desktop it holds its own.
    const cell = el(desktop ? "div" : "button", "cell");
    const label = fmtDate(d.dateStr, { weekday: "long", month: "long", day: "numeric" }) +
      (list.length ? `, ${plural(list.length, "event")}` : "");
    cell.dataset.date = d.dateStr;
    if (!inMonth(d)) cell.classList.add("cell--out");
    if (isToday) cell.classList.add("cell--today");
    if (isSel) cell.classList.add("cell--sel");
    if (idx >= days.length - 7) cell.classList.add("cell--lastrow");

    const num = el(desktop ? "button" : "span", "cell__num", String(d.day));
    cell.appendChild(num);
    const ctl = desktop ? num : cell;
    ctl.type = "button";
    ctl.setAttribute("aria-label", label);
    ctl.setAttribute("aria-pressed", isSel ? "true" : "false");
    if (isToday) ctl.setAttribute("aria-current", "date");

    if (desktop) {
      const chips = el("span", "cell__chips");
      const room = list.length > 3 ? 2 : 3;
      list.slice(0, room).forEach((o) => chips.appendChild(buildChip(o, list.length > 1)));
      if (list.length > room) chips.appendChild(el("span", "cell__more", `${list.length - room} more`));
      cell.appendChild(chips);
      const plus = btn("cell__plus", "", (e) => { e.stopPropagation(); selectDate(d.dateStr); startNewEvent(d.dateStr); }, "plus");
      plus.setAttribute("aria-label", `Add an event on ${fmtDate(d.dateStr, { month: "long", day: "numeric" })}`);
      plus.title = "Add an event on this day";
      cell.appendChild(plus);
      // Drop target for drag-to-reschedule; onChipDrop re-checks ownership.
      cell.addEventListener("dragover", (e) => { e.preventDefault(); cell.classList.add("cell--drop"); });
      cell.addEventListener("dragleave", () => cell.classList.remove("cell--drop"));
      cell.addEventListener("drop", (e) => onChipDrop(e, cell));
      cell.addEventListener("dblclick", (e) => { if (!e.target.closest(".chip")) startNewEvent(d.dateStr); });
    } else {
      const dots = el("span", "cell__dots");
      list.slice(0, 3).forEach((o) => {
        const i = el("i"); i.style.background = catColor(o.event.category_id); dots.appendChild(i);
      });
      cell.appendChild(dots);
    }

    cell.addEventListener("click", (e) => {
      if (e.target.closest(".chip, .cell__plus")) return;
      selectDate(d.dateStr);
      if (!desktop) showDaySection();
    });
    host.appendChild(cell);
  });
}

function buildChip(occ, compact) {
  const ev = occ.event;
  const chip = setCat(el("button", "chip"), ev.category_id);
  chip.type = "button";
  chip.dataset.key = occKey(occ);
  if (compact) chip.classList.add("chip--compact");
  if (state.focusedKey === occKey(occ)) chip.classList.add("chip--on");
  const title = occ.title;
  chip.appendChild(el("span", "chip__title", title));
  if (!ev.all_day && !compact) chip.appendChild(el("span", "chip__time", timeLabel(occ)));
  chip.title = `${title}, ${timeLabel(occ)}`;
  chip.addEventListener("click", (e) => {
    e.stopPropagation();
    state.selectedDate = occ.day;
    state.focusedKey = occKey(occ);
    renderAll();
  });
  chip.addEventListener("dblclick", (e) => { e.stopPropagation(); openEvent(occ); });
  if (canEditEvent(ev) && isDesktop() && !ev.rrule) {
    chip.draggable = true;
    chip.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/plain", occKey(occ)));
  }
  return chip;
}

async function onChipDrop(e, cell) {
  e.preventDefault();
  cell.classList.remove("cell--drop");
  const [evId, oldDate] = splitKey(e.dataTransfer.getData("text/plain"));
  const newDate = cell.dataset.date;
  if (!newDate || newDate === oldDate) return;
  const ev = state.events.find((x) => x.id === evId);
  if (!ev || ev.rrule || !canEditEvent(ev)) return;
  const s = new Date(ev.starts_at);
  const before = { starts_at: ev.starts_at, ends_at: ev.ends_at };
  const p = zonedParts(s);
  const newStart = fieldsToInstant(newDate, `${pad(p.hour)}:${pad(p.minute)}`);
  const durMs = ev.ends_at ? new Date(ev.ends_at) - s : 0;
  const move = async (times) => { await updateEventTiming(evId, times); await loadData(); };
  try {
    await move({
      starts_at: newStart.toISOString(),
      ends_at: durMs ? new Date(newStart.getTime() + durMs).toISOString() : null,
    });
    toast(`Moved to ${fmtDate(newDate, { weekday: "short", month: "short", day: "numeric" })}`,
      { action: "Undo", onAction: () => move(before).catch(oops) });
  } catch (err) { oops(err); }
}

function selectDate(dateStr) {
  if (state.selectedDate === dateStr) return;
  state.selectedDate = dateStr;
  const [y, m] = dateStr.split("-").map(Number);
  const delta = (y - state.visible.year) * 12 + m - state.visible.month;
  state.visible = { year: y, month: m };
  state.focusedKey = null;
  renderAll();
  if (delta) slideGrid(delta);
  if (!isDesktop()) replay($("#daysection"), "fade");
}
// On a phone the day's events can sit below the screen. Scroll just far enough
// to show them, so the month stays in view.
function showDaySection() {
  const box = $("#cal-scroll"), day = $("#daysection").getBoundingClientRect();
  const hidden = day.top + Math.min(day.height, 240) + 12 - box.getBoundingClientRect().bottom;
  if (hidden > 0) box.scrollBy({ top: hidden, behavior: SMOOTH });
}
// Restart a one-shot CSS animation class.
function replay(node, cls) {
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
}
function slideGrid(delta) {
  const g = $("#grid");
  g.classList.remove("from-left", "from-right");
  replay(g, delta > 0 ? "from-right" : "from-left");
}

function goMonth(delta) {
  let m = state.visible.month + delta, y = state.visible.year;
  if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
  state.visible = { year: y, month: m };
  const t = state.todayStr.split("-").map(Number);
  state.selectedDate = (y === t[0] && m === t[1]) ? state.todayStr : `${y}-${pad(m)}-01`;
  state.focusedKey = null;
  renderAll();
  slideGrid(delta);
}
function goToday() {
  if (state.selectedDate === state.todayStr) return;
  selectDate(state.todayStr);
}

// ---------- what's next ----------
// The soonest event that isn't over, whatever the category filter says. Birthdays
// and other all-day entries nobody answers don't push a meeting out of the spot.
function nextUp() {
  const now = new Date();
  const ahead = upcomingOccurrences(0, 400)
    .filter((o) => o.event.all_day || (o.end || new Date(o.start.getTime() + 2 * 3600000)) > now);
  return ahead.find((o) => !o.event.all_day || o.event.asks_rsvp) || ahead[0] || null;
}
function soonLabel(occ) {
  if (!occ.event.all_day && occ.start <= new Date()) return "Happening now";
  if (occ.day === state.todayStr) return !occ.event.all_day && zonedParts(occ.start).hour >= 17 ? "Tonight" : "Today";
  if (occ.day === addDays(state.todayStr, 1)) return "Tomorrow";
  const days = Math.round((fieldsToInstant(occ.day, "12:00") - fieldsToInstant(state.todayStr, "12:00")) / 86400000);
  return days < 14 ? `In ${days} days` : `In ${Math.round(days / 7)} weeks`;
}
const upNextStamp = (occ) => (occ ? `${occKey(occ)} ${soonLabel(occ)}` : "");

// Phones: the card above the month. Desktop shows the same event in the right rail.
function renderUpNext() {
  const host = $("#upnext");
  host.innerHTML = "";
  const occ = state.loaded ? nextUp() : null;
  state.upNext = upNextStamp(occ);
  host.hidden = isDesktop() || state.loadFailed || (state.loaded && !occ);
  if (host.hidden) return;
  if (!state.loaded) { host.appendChild(el("div", "skel")); return; }

  const ev = occ.event;
  const card = el("article", "card upnext");
  const open = btn("daycard__open", "", () => openEvent(occ));
  const top = el("span", "daycard__top");
  top.append(el("span", "upnext__kicker", `Next up · ${soonLabel(occ)}`), catLabel(ev.category_id));
  open.append(top, el("span", "upnext__title", occ.title),
    el("span", "upnext__when", `${fmtDate(occ.day, { weekday: "long", month: "short", day: "numeric" })} · ${timeLabel(occ)}`));
  const loc = placeOf(occ);
  if (loc) { const l = el("span", "daycard__loc"); l.append(icon("pin", 16), el("span", "upnext__loc", loc)); open.appendChild(l); }
  card.appendChild(open);
  if (ev.asks_rsvp) {
    const rc = el("div", "rsvp");
    renderRsvpControls(rc, occ, "band");
    const names = el("div", "who");
    names.dataset.occ = occKey(occ);
    names.dataset.short = "";
    card.append(rc, names);
  }
  const snack = buildSnackLine(occ);
  if (snack) card.appendChild(snack);
  host.appendChild(card);
  if (ev.asks_rsvp) updateNames(occKey(occ));
}

// Who has the snack (or whatever the sign-up sheet is for) on this date.
function buildSnackLine(occ) {
  const ev = occ.event;
  if (!ev.signup_label) return null;
  const rows = (state.signupsByEvent.get(ev.id) || []).filter((r) => r.occurrence_date === occ.date);
  const mine = rows.some((r) => r.user_id && r.user_id === state.myUserId);
  const left = Math.max(0, (ev.signup_slots || 2) - rows.length);
  const canSign = left > 0 && !mine && canStillSignUp(ev, occ.start);
  if (!rows.length && !canSign) return null;
  const line = el("div", "snackline");
  const who = rows.map((r) => {
    const name = r.user_id && r.user_id === state.myUserId ? "You" : r.display_name || state.members.get(r.user_id) || "Someone";
    return r.note ? `${name} (${r.note})` : name;
  });
  const mid = el("span", "snackline__mid", ev.signup_label);
  mid.appendChild(el("small", null, [listPhrase(who), canSign ? `${plural(left, "spot")} open` : ""].filter(Boolean).join(" · ")));
  line.append(icon("basket", 19), mid);
  if (canSign) line.appendChild(btn("btn btn--small", "Sign up", () => claimSignupFlow(ev, occ)));
  return line;
}

// Phones: what each dot means, and a tap shows only that kind. The desktop
// category list does the same job.
function renderCatKey() {
  const host = $("#cat-key");
  host.innerHTML = "";
  host.hidden = isDesktop() || !state.loaded;
  if (host.hidden) return;
  const counts = monthCounts();
  const rows = [...state.categories, { id: "__none__", name: "Uncategorized" }].filter((c) => counts.get(c.id) || state.shown.has(c.id));
  host.hidden = !rows.length;
  for (const c of rows) {
    const b = setCat(btn("catkey", c.name, () => toggleCategory(c.id)), c.id);
    b.setAttribute("aria-pressed", state.shown.has(c.id) ? "true" : "false");
    host.appendChild(b);
  }
  host.classList.toggle("is-filtered", state.shown.size > 0);
  if (state.shown.size) host.appendChild(btn("catkey catkey--all", "Show all", showAllCategories));
}

// ---------- mobile day section ----------
function renderDaySection() {
  const host = $("#daysection");
  host.innerHTML = "";
  if (isDesktop()) return;
  const sel = state.selectedDate;
  const head = el("div", "dayhead");
  head.appendChild(el("h2", "dayhead__label", fmtDate(sel, { weekday: "long", month: "long", day: "numeric" })));
  if (sel === state.todayStr) head.appendChild(el("span", "dayhead__tag", "Today"));
  if (state.loaded && (state.occByDate.get(sel) || []).length) {
    const add = btn("btn btn--small btn--primary", "Add", () => startNewEvent(sel), "plus");
    add.setAttribute("aria-label", "Add an event");
    head.appendChild(add);
  }
  host.appendChild(head);

  if (!state.loaded) {
    if (state.loadFailed) {
      const box = el("div", "dayempty");
      box.appendChild(el("p", null, "Couldn't load the calendar. Check your connection and try again."));
      box.appendChild(btn("btn", "Try again", () => { state.loadFailed = false; renderAll(); loadData(); }));
      host.appendChild(box);
    } else {
      const s = el("div", "skel");
      s.style.height = "132px";
      s.setAttribute("aria-label", "Loading");
      host.appendChild(s);
    }
    return;
  }
  const list = state.occByDate.get(sel) || [];
  if (!list.length) {
    const empty = el("div", "dayempty");
    empty.appendChild(el("p", null, sel < state.todayStr ? "Nothing was planned this day." : "Nothing planned yet."));
    empty.appendChild(btn("btn btn--small", "Add an event", () => startNewEvent(sel), "plus"));
    host.appendChild(empty);
    return;
  }
  const cards = el("div", "daycards");
  for (const occ of list) cards.appendChild(buildDayCard(occ));
  host.appendChild(cards);
}

function buildDayCard(occ) {
  const ev = occ.event;
  const card = el("article", "card daycard");
  const open = btn("daycard__open", "", () => openEvent(occ));
  const top = el("span", "daycard__top");
  top.append(catLabel(ev.category_id), el("span", "daycard__time", timeLabel(occ)));
  open.append(top, el("span", "daycard__title", occ.title));
  const loc = placeOf(occ);
  if (loc) { const l = el("span", "daycard__loc"); l.append(icon("pin", 16), loc); open.appendChild(l); }
  const note = occ.note.split("\n")[0].trim();
  if (note) open.appendChild(el("span", "daycard__note", note));
  card.appendChild(open);
  // Today's next event already has its buttons in the card at the top.
  const onTop = occ.day === state.todayStr && state.upNext.startsWith(`${occKey(occ)} `);
  if (ev.asks_rsvp && occ.day >= state.todayStr && !onTop) {
    const rc = el("div", "rsvp");
    renderRsvpControls(rc, occ, "strip");
    card.appendChild(rc);
  }
  return card;
}

const placeOf = (occ) => occ.location || occ.address;

// One event as a list row: date, title, time and place.
function occRow(occ, cls = "agenda__row", onclick = () => openEvent(occ)) {
  const ev = occ.event;
  const row = setCat(btn(cls, "", onclick), ev.category_id);
  const tile = el("span", "datetile");
  tile.append(el("span", "datetile__mon", fmtDate(occ.day, { month: "short" })), el("span", "datetile__day", String(dayNum(occ.day))));
  const mid = el("span", "agenda__mid");
  const loc = placeOf(occ);
  mid.append(
    el("span", "agenda__title", occ.title),
    el("span", "agenda__sub", [fmtDate(occ.day, { weekday: "short" }), timeLabel(occ), loc].filter(Boolean).join(" · ")),
  );
  row.append(tile, mid);
  return row;
}

// ---------- daily scripture reading ----------
// The full experience is the Reading tab (renderReading). The calendar day
// section only keeps a one-line pointer into it for the selected day.
function renderDayReadLink() {
  const host = $("#scripture");
  host.innerHTML = "";
  if (!state.loaded || isDesktop()) return;
  const sel = state.selectedDate;
  if (sel > state.todayStr) return;
  const n = new Set((state.readingsByDate.get(sel) || []).map((r) => r.user_id)).size;
  const link = btn("dayread", "", () => { state.reading.date = sel; state.reading.sub = "today"; setTab("reading"); });
  link.append(icon("book", 19),
    el("span", "nudge__mid", n ? `${plural(n, "person", "people")} read ${sel === state.todayStr ? "today" : "this day"}` : sel === state.todayStr ? "Log today's reading" : "Log a reading for this day"),
    icon("right", 18));
  host.appendChild(link);
}

function refreshReadingViews() {
  renderDayReadLink();
  if (state.activeTab === "reading") renderReading();
}

function enterReading() {
  if (!state.reading.date) state.reading.date = state.todayStr;
  if (!state.ready) { renderReading(); return; }
  reloadReadingReax().then(() => { if (state.activeTab === "reading") renderReading(); });
  renderReading();
}

function renderReading() {
  $("#rdsub-today").setAttribute("aria-selected", state.reading.sub === "today" ? "true" : "false");
  $("#rdsub-plan").setAttribute("aria-selected", state.reading.sub === "plan" ? "true" : "false");
  const host = $("#reading-scroll");
  host.innerHTML = "";
  if (state.reading.sub === "plan") return renderReadingPlan(host);
  renderReadingToday(host);
}

// ---------- reading plans ----------
// Plans tab: a list of cards, then one plan. Plans hide a week after they end.
const planById = (id) => state.plans.find((p) => p.id === id) || null;
// Soonest start first; plans that are over go last.
const visiblePlans = () => state.plans.filter((p) => !planHidden(p, state.todayStr))
  .sort((a, b) => (planStatus(a, state.todayStr) === "ended") - (planStatus(b, state.todayStr) === "ended"));
const inPlan = (p, uid = state.myUserId) => p.people.includes(uid);
const shortDate = (d) => fmtDate(d, { month: "short", day: "numeric" });
const nameOf = (uid) => state.members.get(uid) || "Someone";

// Day numbers this person has logged. Only days the plan still has.
function planDaysRead(plan, uid = state.myUserId) {
  const has = new Set(plan.days.map((d) => d.day_index));
  const got = new Set();
  for (const r of state.readingLog) if (r.plan_id === plan.id && r.user_id === uid && has.has(r.plan_day)) got.add(r.plan_day);
  return got;
}
const planPosts = (plan) => state.readings
  .filter((r) => r.plan_id === plan.id && r.note && r.note.trim())
  .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));

function planWhen(plan) {
  const st = planStatus(plan, state.todayStr);
  if (st === "upcoming") return `Starts ${fmtDate(plan.starts_on, { weekday: "short", month: "short", day: "numeric" })}`;
  if (st === "ended") return `Ended ${shortDate(planEnd(plan))}`;
  const today = planDayOn(plan, state.todayStr);
  return today ? `Day ${today.day_index} of ${planLength(plan)}` : "Under way";
}
function planProgress(plan) {
  const got = planDaysRead(plan).size;
  const total = plan.days.length;
  const prog = el("div", "planprog");
  const track = el("div", "planprog__track");
  const fill = el("div", "planprog__fill");
  fill.style.width = `${Math.round((got / total) * 100)}%`;
  track.appendChild(fill);
  prog.append(track, el("span", "planprog__label", got === total ? "All read" : `${got} of ${total} read`));
  return prog;
}
// Links out to the Bible app. Real links, not buttons: phones only hand a tap
// over to another app when it lands on one.
const bibleTitle = () => (isDesktop() ? "Read on Bible.com" : "Read in the Bible app");
function bibleLink(cls, { label, url }, text) {
  const a = el("a", cls);
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener";
  a.append(icon("book", 18));
  if (text) a.append(text);
  a.setAttribute("aria-label", `Read ${label} in the ${BIBLE_VERSION.name} on Bible.com`);
  return a;
}
// Under a day's passage: one button, or one per passage when there are several.
function addBibleLinks(host, reference) {
  const links = passageLinks(reference);
  if (!links.length) return;
  if (links.length === 1) { host.appendChild(bibleLink("btn btn--wide biblebtn", links[0], bibleTitle())); return; }
  const box = el("div", "biblelinks");
  box.appendChild(el("p", "biblelinks__label", bibleTitle()));
  for (const l of links) box.appendChild(bibleLink("btn btn--small biblebtn", l, l.label));
  host.appendChild(box);
}
function pickPassage(links) {
  actionSheet({
    title: bibleTitle(),
    top: (close) => {
      const rows = el("div", "rows");
      for (const l of links) {
        const a = bibleLink("row", l);
        a.append(el("span", "row__label", l.label), icon("right", 18));
        a.addEventListener("click", () => close());
        rows.appendChild(a);
      }
      return rows;
    },
    items: [],
  });
}

function openPlan(id) {
  Object.assign(state.reading, { sub: "plan", planId: id, planExpanded: false, whoExpanded: false, postsShown: 5 });
  renderReading();
  $("#reading-scroll").scrollTop = 0;
}

function renderReadingPlan(host) {
  let plan = state.reading.planId ? planById(state.reading.planId) : null;
  if (plan && planHidden(plan, state.todayStr) && !state.isAdmin) plan = null;
  if (plan) return renderPlan(host, plan);
  state.reading.planId = null;
  renderPlanList(host);
}

function renderPlanList(host) {
  const plans = visiblePlans();
  const mine = plans.filter((p) => inPlan(p));
  const open = plans.filter((p) => !inPlan(p));
  $("#reading-daycount").textContent = plans.length ? plural(plans.length, "plan") + " right now" : "Read along together";
  if (!state.loaded) { renderReadingSkeleton(host); return; }
  if (!plans.length) {
    host.appendChild(emptyState("book", "No plans right now", state.isAdmin
      ? "Add one and the group can sign up to read along together."
      : "When an admin adds one, you can sign up here. You can still log anything you read under Today."));
  }
  const section = (title, list) => {
    if (!list.length) return;
    host.appendChild(el("h3", "sect", title));
    for (const p of list) host.appendChild(buildPlanCard(p));
  };
  section("Your plans", mine);
  section(mine.length ? "More to join" : "Join a plan", open);
  if (state.isAdmin) {
    host.appendChild(btn("btn btn--big btn--wide plan-new", "New plan", () => openPlanEditor(null), "plus"));
    const past = state.plans.filter((p) => planHidden(p, state.todayStr));
    if (past.length) {
      host.appendChild(sectRow("Hidden plans", el("span", null, "Only admins see these")));
      const box = el("div", "rows");
      for (const p of past) {
        const row = btn("row", "", () => openPlan(p.id));
        row.append(el("span", "row__label", p.name), el("span", "muted", p.days.length ? planWhen(p) : "No readings"), icon("right", 18));
        box.appendChild(row);
      }
      host.appendChild(box);
    }
  }
  if (plans.length) renderWhoIsReading(host);
}

function buildPlanCard(plan) {
  const joined = inPlan(plan);
  const card = el("div", "card plancard");
  const open = btn("plancard__open", "", () => openPlan(plan.id));
  open.append(el("span", "plancard__when", planWhen(plan)), el("span", "plancard__name", plan.name),
    el("span", "plancard__sub", [plan.subtitle, `${plural(plan.days.length, "day")}, ${shortDate(plan.starts_on)} to ${shortDate(planEnd(plan))}`].filter(Boolean).join(" · ")));
  if (joined) open.appendChild(planProgress(plan));
  card.appendChild(open);
  const foot = el("div", "plancard__foot");
  const who = el("span", "plancard__who");
  if (plan.people.length) who.append(avatarStack(plan.people.map((uid) => ({ uid, name: nameOf(uid) }))), plural(plan.people.length, "person", "people"));
  else who.append("No one yet. Be the first.");
  foot.appendChild(who);
  if (!joined && planStatus(plan, state.todayStr) !== "ended") foot.appendChild(btn("btn btn--primary btn--small", "Join", () => setJoined(plan, true)));
  card.appendChild(foot);
  return card;
}

async function setJoined(plan, join) {
  if (join ? !(await ensureMember())
    : !(await confirmSheet({ title: `Leave ${plan.name}?`, body: "Your logged readings stay. You can join again any time.", confirm: "Leave" }))) return;
  applyPlanMember(plan.id, state.myUserId, join);
  if (join) haptic(12);
  renderReading();
  try {
    if (join) await joinPlan(state.myUserId, plan.id); else await leavePlan(state.myUserId, plan.id);
    saveCache();
    toast(join ? `You're in. ${planStatus(plan, state.todayStr) === "upcoming" ? planWhen(plan) + "." : "Its readings now show under Today."}` : "You left the plan", { kind: "ok" });
  } catch (e) {
    applyPlanMember(plan.id, state.myUserId, !join);
    renderReading();
    oops(e);
  }
}
// Looks the plan up again: a refresh may have replaced the object meanwhile.
function applyPlanMember(planId, uid, isIn) {
  const p = planById(planId);
  if (!p) return;
  p.people = p.people.filter((x) => x !== uid);
  if (isIn) p.people.push(uid);
}

function renderPlan(host, plan) {
  const today = state.todayStr;
  const status = planStatus(plan, today);
  const joined = inPlan(plan);
  const mine = planDaysRead(plan);
  const total = planLength(plan);
  $("#reading-daycount").textContent = plan.people.length ? `${plural(plan.people.length, "person", "people")} in this plan` : "No one has joined yet";

  const bar = el("div", "rd-back");
  bar.appendChild(btn("linkbtn linkbtn--back", "All plans", () => { state.reading.planId = null; renderReading(); $("#reading-scroll").scrollTop = 0; }, "left"));
  if (state.isAdmin) bar.appendChild(btn("linkbtn", "Edit plan", () => openPlanEditor(plan)));
  host.appendChild(bar);

  const todays = planDayOn(plan, today);
  const head = el("div", "hero" + (state.reading.justRead === plan.id ? " just-read" : ""));
  state.reading.justRead = null;
  head.append(el("p", "hero__over", planWhen(plan)), el("h2", "hero__ref", plan.name));
  if (plan.subtitle) head.appendChild(el("p", "hero__name", plan.subtitle));
  if (joined && plan.days.length) head.appendChild(planProgress(plan));
  if (!joined) {
    if (status !== "ended") head.appendChild(btn("btn btn--primary btn--big btn--wide", "Join this plan", () => setJoined(plan, true)));
  } else if (todays) {
    addBibleLinks(head, todays.reference);
    if (mine.has(todays.day_index)) {
      const done = el("p", "hero__done");
      done.append(icon("check", 18), `You've read today's: ${todays.reference}`);
      head.appendChild(done);
    } else head.appendChild(btn("btn btn--primary btn--big btn--wide", `Log ${todays.reference}`, () => openReadingDialog(today, null, todays.reference, { plan, day: todays.day_index })));
  }
  if (status === "ended" && !planHidden(plan, today)) head.appendChild(el("p", "planhead__sub", `This plan stays here through ${shortDate(planLastShown(plan))}.`));
  host.appendChild(head);

  // What people learned: the reason to open a plan after you've read.
  const posts = planPosts(plan);
  host.appendChild(el("h3", "sect", "What we're learning"));
  if (joined) host.appendChild(btn("btn btn--big btn--wide plan-share", "Share what you learned", () => openLearned(plan), "edit"));
  if (!posts.length) host.appendChild(el("p", "card rd-empty", joined ? "Nothing shared yet. Yours could be the first." : "Nothing shared yet. Join to post what you learn."));
  for (const r of posts.slice(0, state.reading.postsShown)) host.appendChild(buildLearnedCard(r, plan));
  if (posts.length > state.reading.postsShown) {
    host.appendChild(btn("rd-more", "Show more", () => { state.reading.postsShown += 10; renderReading(); }));
  }

  if (!plan.days.length) return;
  host.appendChild(el("h3", "sect", "Day by day"));
  // A window around today, or around the start or end when it isn't running.
  const at = status === "upcoming" ? 0 : status === "ended" ? plan.days.length - 1
    : Math.max(0, plan.days.findIndex((d) => planDate(plan, d.day_index) >= today));
  const from = state.reading.planExpanded ? 0 : Math.max(0, Math.min(at - 2, plan.days.length - 6));
  const shown = state.reading.planExpanded ? plan.days : plan.days.slice(from, from + 6);
  const days = el("div", "group");
  for (const d of shown) {
    const dstr = planDate(plan, d.day_index);
    const read = mine.has(d.day_index);
    const line = el("div", "planday" + (dstr === today ? " planday--today" : "") + (dstr < today ? " planday--past" : ""));
    const rw = btn("planday__open", "", () => tapPlanDay(plan, d, read));
    rw.disabled = !joined;
    rw.appendChild(el("span", "planday__num", String(d.day_index)));
    const mid = el("span", "planday__mid", d.reference);
    mid.appendChild(el("small", null, (dstr === today ? "Today" : fmtDate(dstr, { weekday: "short", month: "short", day: "numeric" }))));
    rw.appendChild(mid);
    if (read) { const c = icon("check", 20); c.classList.add("planday__check"); rw.appendChild(c); rw.setAttribute("aria-label", `Day ${d.day_index}, ${d.reference}, read`); }
    line.appendChild(rw);
    const links = passageLinks(d.reference);
    if (links.length === 1) line.appendChild(bibleLink("iconbtn planday__read", links[0]));
    else if (links.length) {
      const pick = iconBtn("book", `Read ${d.reference} on Bible.com`, () => pickPassage(links), 18);
      pick.classList.add("planday__read");
      line.appendChild(pick);
    }
    days.appendChild(line);
  }
  if (shown.length < plan.days.length) {
    days.appendChild(btn("rd-more", `See all ${total} days`, () => { state.reading.planExpanded = true; renderReading(); }));
  }
  host.appendChild(days);

  if (plan.people.length) {
    host.appendChild(el("h3", "sect", "Who's in"));
    const people = plan.people.map((uid) => ({ uid, name: nameOf(uid), n: planDaysRead(plan, uid).size }))
      .sort((a, b) => (b.uid === state.myUserId) - (a.uid === state.myUserId) || a.name.localeCompare(b.name));
    const list = state.reading.whoExpanded ? people : people.slice(0, 6);
    const who = el("div", "group");
    for (const m of list) {
      const rw = el("div", "rdwho");
      const mid = el("div", "rdwho__mid");
      const top = el("div", "rdwho__top");
      top.append(el("span", null, m.uid === state.myUserId ? "You" : m.name), el("span", "rdwho__stat", `${m.n} of ${plan.days.length} read`));
      mid.appendChild(top);
      rw.append(avatar(m.name, m.uid), mid);
      who.appendChild(rw);
    }
    if (list.length < people.length) who.appendChild(btn("rd-more", `Show ${people.length - list.length} more`, () => { state.reading.whoExpanded = true; renderReading(); }));
    host.appendChild(who);
  }
  if (joined) host.appendChild(btn("rd-more plan-leave", "Leave this plan", () => setJoined(plan, false)));
}

function tapPlanDay(plan, d, read) {
  const log = () => openReadingDialog(state.todayStr, null, d.reference, { plan, day: d.day_index });
  if (!read) return log();
  actionSheet({
    title: d.reference,
    items: [
      { label: "Share what you learned", icon: "edit", onPick: () => openLearned(plan, d.day_index) },
      { label: "Mark as not read", icon: "close", onPick: () => unreadPlanDay(plan, d) },
    ],
  });
}
async function unreadPlanDay(plan, d) {
  const rows = state.readings.filter((r) => r.plan_id === plan.id && r.plan_day === d.day_index && r.user_id === state.myUserId);
  if (rows.some((r) => String(r.id).startsWith("temp-"))) return;
  if (rows.some((r) => r.note) && !(await confirmSheet({ title: "Mark as not read?", body: "What you shared for this day will be removed too.", confirm: "Remove", danger: true }))) return;
  for (const r of rows) applyReadingLocal(r, true);
  refreshReadingViews();
  try { await Promise.all(rows.map((r) => deleteReading(r.id))); saveCache(); }
  catch (e) { await loadRsvpData(); refreshReadingViews(); oops(e); }
}

// One thing somebody learned, in a plan's feed.
function buildLearnedCard(r, plan) {
  const mine = r.user_id === state.myUserId;
  const saved = !String(r.id).startsWith("temp-");
  const name = r.display_name || nameOf(r.user_id);
  const row = el("div", "card rdcard");
  const top = el("div", "rdcard__top");
  const when = new Date(r.created_at);
  const day = ymd(when);
  top.append(avatar(name, r.user_id, "s"), mine ? "You" : name,
    el("span", "rdcard__time", !saved ? "Saving" : day === state.todayStr ? formatTime(when) : readDayLabel(day)));
  if (mine && saved) top.appendChild(iconBtn("edit", "Edit or remove", () => actionSheet({
    title: "Your post",
    items: [
      { label: "Edit", icon: "edit", onPick: () => openLearned(plan, null, r) },
      { label: "Remove", icon: "trash", danger: true, onPick: () => removeLearned(r) },
    ],
  }), 19));
  row.append(top, el("p", "rdcard__about", r.kind === "reflection" ? "On the whole plan" : `Day ${r.plan_day} · ${r.reference}`),
    el("p", "rdcard__note", r.note));
  if (saved && !mine) row.appendChild(buildReadingReaxRow(r.id));
  else if (saved && readingReaxFor(r.id).length) row.appendChild(reaxRow(readingReaxFor(r.id), (e) => toggleReadingReax(r.id, e), false));
  return row;
}
async function removeLearned(r) {
  const isDay = r.kind !== "reflection";
  if (!(await confirmSheet({ title: "Remove this post?", body: isDay ? `${r.reference} stays marked as read.` : "It will be gone for everyone.", confirm: "Remove", danger: true }))) return;
  const snap = { ...r };
  applyReadingLocal(isDay ? { id: r.id, note: null } : r, !isDay);
  refreshReadingViews();
  try {
    if (isDay) await updateReading(r.id, { note: null }); else await deleteReading(r.id);
    saveCache();
    toast("Post removed");
  } catch (e) { applyReadingLocal(snap); refreshReadingViews(); oops(e); }
}

// Ask before closing a form sheet would throw away typing.
function guardSheet(dlg, form) {
  const values = () => JSON.stringify([...form.elements].map((i) => i.value));
  const before = values();
  dlg._onRequestClose = async () => {
    if (values() !== before && !(await confirmSheet({ title: "Discard what you wrote?", confirm: "Discard", cancel: "Keep writing", danger: true }))) return;
    closeSheet(dlg);
  };
}

// ---- share what you learned ----
let learnedCtx = null;
// day: preselected day number. existing: a post to edit.
function openLearned(plan, day, existing) {
  learnedCtx = { planId: plan.id, existing: existing || null };
  const read = planDaysRead(plan);
  const sel = $("#learned-about");
  sel.innerHTML = "";
  sel.add(new Option("The whole plan", ""));
  for (const d of plan.days) {
    if (planDate(plan, d.day_index) <= state.todayStr || read.has(d.day_index)) sel.add(new Option(`Day ${d.day_index}: ${d.reference}`, d.day_index));
  }
  // Most likely the last thing they read.
  sel.value = String(day || (read.size ? Math.max(...read) : ""));
  $("#learned-about-row").hidden = !!existing;
  $("#learned-title").textContent = existing ? "Edit your post" : "What did you learn?";
  $("#learned-plan").textContent = existing && existing.kind !== "reflection" ? `${plan.name} · ${existing.reference}` : plan.name;
  $("#learned-note").value = existing ? existing.note : "";
  $("#learned-msg").textContent = "";
  $("#btn-learned-save").textContent = existing ? "Save" : "Post";
  guardSheet($("#dialog-learned"), $("#form-learned"));
  openSheet($("#dialog-learned"));
  $("#learned-note").focus();
}
// The sheet stays open until the post is saved, so a dropped connection never
// costs someone what they wrote.
async function saveLearned() {
  const { planId, existing } = learnedCtx || {};
  const plan = planById(planId);
  const note = $("#learned-note").value.trim();
  const msg = $("#learned-msg");
  msg.textContent = "";
  if (!plan) { msg.textContent = "This plan was removed."; return; }
  if (!note) { msg.textContent = "Write a line or two first."; $("#learned-note").focus(); return; }
  if (!(await ensureMember())) { msg.textContent = "Add your name first so the group knows who shared it."; return; }
  const day = Number($("#learned-about").value) || null;
  const save = $("#btn-learned-save");
  save.disabled = true;
  try {
    // A day already logged without a note gets this as its note, rather than
    // showing up twice in the log.
    const bare = day && state.readings.find((r) => r.user_id === state.myUserId && r.plan_id === planId && r.plan_day === day && !r.note && !String(r.id).startsWith("temp-"));
    const target = existing || bare;
    if (target) {
      await updateReading(target.id, { note });
      applyReadingLocal({ id: target.id, note });
    } else {
      const d = day && plan.days.find((x) => x.day_index === day);
      const row = await addReading({
        user_id: state.myUserId, reading_date: state.todayStr, note, plan_id: planId,
        ...(d ? { reference: d.reference, plan_day: day } : { reference: plan.name, kind: "reflection" }),
      });
      applyReadingLocal({ ...row, display_name: nameOf(state.myUserId) });
    }
    saveCache();
    await closeSheet($("#dialog-learned"));
    refreshReadingViews();
    haptic(12);
    toast(existing ? "Post updated" : "Shared with the group", { kind: "ok" });
  } catch (e) { msg.textContent = friendly(e); }
  finally { save.disabled = false; }
}

// ---- add / edit a plan (admins) ----
let planCtx = null;
function openPlanEditor(plan) {
  const text = plan ? plan.days.map((d) => d.reference).join("\n") : "";
  planCtx = { id: plan ? plan.id : null, text, hasLogs: !!plan && state.readingLog.some((r) => r.plan_id === plan.id) };
  $("#plan-title").textContent = plan ? "Edit plan" : "New plan";
  $("#p-name").value = plan ? plan.name : "";
  $("#p-subtitle").value = (plan && plan.subtitle) || "";
  $("#p-start").value = plan ? plan.starts_on : state.todayStr;
  $("#p-days").value = text;
  $("#plan-msg").textContent = "";
  $("#btn-plan-delete").hidden = !plan;
  const sel = $("#p-book");
  if (!sel.options.length) for (const [b, n] of BOOKS) sel.add(new Option(`${b} (${n})`, b));
  if (!plan) sel.value = "John";
  refreshPlanSummary();
  guardSheet($("#dialog-plan"), $("#form-plan"));
  openSheet($("#dialog-plan"));
  if (!plan) $("#p-name").focus();
}
function refreshPlanSummary() {
  const n = parsePassages($("#p-days").value).length;
  const start = $("#p-start").value;
  const parts = [n && start ? `${plural(n, "day")}. Ends ${fmtDate(addDays(start, n - 1), { weekday: "short", month: "short", day: "numeric" })}, then hides a week later.` : ""];
  if (planCtx && planCtx.hasLogs) parts.push("People have already logged days here. Check marks go by day number, so add new lines at the end.");
  $("#plan-summary").textContent = parts.filter(Boolean).join(" ");
}
function fillPlanFromBook() {
  const box = $("#p-days");
  const lines = bookPassages($("#p-book").value, Number($("#p-per").value));
  box.value = [box.value.trim(), lines.join("\n")].filter(Boolean).join("\n");
  if (!$("#p-name").value.trim()) $("#p-name").value = $("#p-book").value;
  refreshPlanSummary();
  box.scrollTop = box.scrollHeight;
}
async function savePlanFromEditor() {
  const msg = $("#plan-msg");
  const fail = (t, at) => { msg.textContent = t; $("#dialog-plan .sheet__body").scrollTop = 0; if (at) $(at).focus(); };
  msg.textContent = "";
  const name = $("#p-name").value.trim();
  const starts_on = $("#p-start").value;
  const text = $("#p-days").value;
  const passages = parsePassages(text);
  if (!name) return fail("Give the plan a name.", "#p-name");
  if (!starts_on) return fail("Pick a start date.", "#p-start");
  if (!passages.length) return fail("Add at least one day's reading.");
  if (passages.some((p) => p.length > 200)) return fail("One of the readings is too long. Keep each line under 200 characters.");
  const save = $("#btn-plan-save");
  save.disabled = true;
  try {
    const id = await savePlan(planCtx.id, { name, subtitle: $("#p-subtitle").value.trim() || null, starts_on }, text === planCtx.text ? null : passages);
    await loadRsvpData();
    saveCache();
    await closeSheet($("#dialog-plan"));
    if (state.activeTab !== "reading") setTab("reading");
    openPlan(id);
    toast(planCtx.id ? "Plan saved" : "Plan added. The group can sign up now.", { kind: "ok" });
  } catch (e) { fail(friendly(e)); }
  finally { save.disabled = false; }
}
async function deletePlanFromEditor() {
  const { id } = planCtx;
  if (!(await confirmSheet({ title: "Delete this plan?", body: "Its sign-ups and posts about the whole plan go too. Daily readings people logged stay in their log. This can't be undone.", confirm: "Delete", danger: true }))) return;
  try {
    await deletePlan(id);
    state.reading.planId = null;
    await loadRsvpData();
    saveCache();
    await closeSheet($("#dialog-plan"));
    renderReading();
    toast("Plan deleted");
  } catch (e) { $("#plan-msg").textContent = friendly(e); $("#dialog-plan .sheet__body").scrollTop = 0; }
}

// Everyone's last two weeks, whatever they're reading.
function renderWhoIsReading(host) {
  host.appendChild(sectRow("Who's reading", el("span", null, "Last 14 days")));
  const last14 = [];
  for (let k = 13; k >= 0; k--) last14.push(addDays(state.todayStr, -k));
  const byUser = new Map();
  for (const r of state.readingLog) {
    if (!byUser.has(r.user_id)) byUser.set(r.user_id, new Set());
    byUser.get(r.user_id).add(r.reading_date);
  }
  const members = [...state.members.entries()].map(([uid, name]) => ({ uid, name }));
  members.sort((a, b) => {
    if (a.uid === state.myUserId) return -1;
    if (b.uid === state.myUserId) return 1;
    return (a.name || "").localeCompare(b.name || "");
  });
  const shown = state.reading.whoExpanded ? members : members.slice(0, 4);
  const who = el("div", "group");
  for (const m of shown) {
    const set = byUser.get(m.uid) || new Set();
    const got = last14.filter((d) => set.has(d)).length;
    const streak = readingStreak(m.uid);
    const rw = el("div", "rdwho");
    const mid = el("div", "rdwho__mid");
    const top = el("div", "rdwho__top");
    top.append(el("span", null, m.uid === state.myUserId ? "You" : (m.name || "Someone")),
      el("span", "rdwho__stat", streak > 1 ? `${streak}-day streak` : plural(got, "day")));
    const strip = el("div", "rdwho__strip");
    strip.setAttribute("aria-label", `Read ${got} of the last 14 days`);
    for (const d of last14) strip.appendChild(el("span", "rdwho__m" + (set.has(d) ? " rdwho__m--on" : "")));
    mid.append(top, strip);
    rw.append(avatar(m.name, m.uid), mid);
    who.appendChild(rw);
  }
  if (!state.reading.whoExpanded && members.length > shown.length) {
    who.appendChild(btn("rd-more", `Show ${members.length - shown.length} more`, () => { state.reading.whoExpanded = true; renderReading(); }));
  }
  host.appendChild(who);
}
function renderReadingSkeleton(host) {
  for (const h of [150, 92, 120]) { const s = el("div", "skel"); s.style.height = h + "px"; s.style.marginBottom = "14px"; host.appendChild(s); }
}
function sectRow(title, right) {
  const r = el("div", "sectrow");
  r.appendChild(el("h3", "sect", title));
  if (right) { right.classList.add("sectrow__r"); r.appendChild(right); }
  return r;
}
function emptyState(iconName, title, text) {
  const box = el("div", "empty");
  box.append(icon(iconName, 30), el("h2", "empty__title", title), el("p", null, text));
  return box;
}

function readDayLabel(dstr) {
  if (dstr === state.todayStr) return "Today";
  if (dstr === addDays(state.todayStr, -1)) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, {
    timeZone: GROUP_TIMEZONE, weekday: "short", month: "short", day: "numeric",
  }).format(fieldsToInstant(dstr, "12:00"));
}
function listPhrase(arr) {
  if (arr.length <= 1) return arr.join("");
  if (arr.length === 2) return arr.join(" & ");
  return arr.slice(0, -1).join(", ") + " & " + arr[arr.length - 1];
}
function myLastReading() {
  let best = null;
  for (const r of state.readingLog) {
    if (r.user_id !== state.myUserId) continue;
    if (!best || (r.created_at || "") > (best.created_at || "")) best = r;
  }
  return best;
}

// Consecutive dates with >=1 reading, counted back from today. Today missing
// doesn't break the streak until midnight.
function readingStreak(userId) {
  const days = new Set();
  for (const r of state.readingLog) if (r.user_id === userId) days.add(r.reading_date);
  let cursor = state.todayStr;
  if (!days.has(cursor)) cursor = addDays(cursor, -1);
  let n = 0;
  while (days.has(cursor)) { n++; cursor = addDays(cursor, -1); }
  return n;
}

// ---- reading reactions: same emoji model + markup as chat ----
function readingReaxFor(id) {
  const by = new Map();
  for (const r of state.reading.reax) {
    if (r.reading_id !== id) continue;
    if (!by.has(r.emoji)) by.set(r.emoji, []);
    by.get(r.emoji).push(r.user_id);
  }
  return [...by.entries()].map(([emoji, users]) => ({
    emoji, count: users.length,
    mine: users.includes(state.myUserId),
    names: users.map((u) => state.members.get(u) || "Someone").join(", "),
  }));
}
async function reloadReadingReax() {
  try { state.reading.reax = await fetchReadingReactions(); } catch { /* ignore */ }
}
async function toggleReadingReax(id, emoji) {
  if (!(await ensureMember())) return;
  const has = state.reading.reax.some((r) => r.reading_id === id && r.user_id === state.myUserId && r.emoji === emoji);
  if (has) state.reading.reax = state.reading.reax.filter((r) => !(r.reading_id === id && r.user_id === state.myUserId && r.emoji === emoji));
  else state.reading.reax.push({ reading_id: id, user_id: state.myUserId, emoji });
  renderReading();
  try {
    if (has) await removeReadingReaction(state.myUserId, id, emoji);
    else await addReadingReaction(state.myUserId, id, emoji);
  } catch (e) { console.warn(e); await reloadReadingReax(); renderReading(); }
}
function buildReadingReaxRow(id) {
  return reaxRow(readingReaxFor(id), (e) => toggleReadingReax(id, e));
}
// Reaction pills plus an add button. Shared by chat and reading.
function reaxRow(list, onToggle, withAdd = true) {
  const rr = el("div", "reaxrow");
  for (const r of list) {
    const pill = btn("reax", `${r.emoji} ${r.count}`, () => onToggle(r.emoji));
    pill.title = r.names;
    pill.setAttribute("aria-label", `${r.emoji} from ${r.names}`);
    pill.setAttribute("aria-pressed", r.mine ? "true" : "false");
    rr.appendChild(pill);
  }
  if (withAdd) {
    const add = btn("reax reax--add", "", () => actionSheet({ title: "React", top: (close) => reaxPicker(list, (e) => { close(); onToggle(e); }), items: [] }));
    add.appendChild(icon("smile", 18));
    add.setAttribute("aria-label", "Add a reaction");
    rr.appendChild(add);
  }
  return rr;
}
function reaxPicker(list, onPick) {
  const q = el("div", "reaxpick");
  for (const e of QUICK_REAX) {
    const b = btn("", e, () => { haptic(); onPick(e); });
    b.setAttribute("aria-pressed", list.some((r) => r.emoji === e && r.mine) ? "true" : "false");
    q.appendChild(b);
  }
  return q;
}

function renderReadingToday(host) {
  const date = state.reading.date || state.todayStr;
  const isToday = date === state.todayStr;
  const future = date > state.todayStr;
  const rows = state.readingsByDate.get(date) || [];
  const readers = new Set(rows.map((r) => r.user_id));
  const total = state.members.size || 0;
  const mine = rows.filter((r) => r.user_id === state.myUserId);
  $("#reading-daycount").textContent = state.loaded
    ? `${readers.size} of ${total || "—"} read ${isToday ? "today" : "that day"}` : " ";

  if (!state.loaded) {
    renderReadingSkeleton(host);
    return;
  }
  if (!isToday) {
    const bar = el("div", "rd-back");
    bar.append(el("span", "rd-back__date", readDayLabel(date)),
      btn("linkbtn", "Back to today", () => { state.reading.date = state.todayStr; renderReading(); }));
    host.appendChild(bar);
  }

  // The day's reading from each plan you're in, and the one thing to do about it.
  const plans = visiblePlans();
  const todays = plans.filter((p) => inPlan(p)).map((plan) => ({ plan, d: planDayOn(plan, date) })).filter((x) => x.d);
  for (const { plan, d } of todays) host.appendChild(buildPlanHero(plan, d, date));
  if (!todays.length) {
    const hero = el("div", "hero" + (state.reading.justRead ? " just-read" : ""));
    hero.append(el("h2", "hero__ref", isToday ? "What did you read today?" : "What did you read?"),
      el("p", "hero__name", "Anything counts. Add a passage and a thought if you have one."));
    if (mine.length) {
      const done = el("p", "hero__done");
      done.append(icon("check", 18), isToday ? "You've logged today" : "You logged this day");
      hero.appendChild(done);
    } else if (!future) {
      hero.appendChild(btn("btn btn--primary btn--big btn--wide", "Log your reading", () => openReadingDialog(date, null)));
    }
    host.appendChild(hero);
  } else if (!mine.length && !future) {
    host.appendChild(btn("rd-more", "Read something else? Log it", () => openReadingDialog(date, null)));
  }
  state.reading.justRead = null;
  const joinable = plans.filter((p) => !inPlan(p) && planStatus(p, state.todayStr) !== "ended");
  if (isToday && joinable.length) {
    const n = btn("nudge", "", () => { if (joinable.length === 1) openPlan(joinable[0].id); else { state.reading.sub = "plan"; state.reading.planId = null; renderReading(); $("#reading-scroll").scrollTop = 0; } });
    n.append(icon("people", 19), el("span", "nudge__mid", joinable.length === 1 ? `Join a reading plan: ${joinable[0].name}` : `${joinable.length} reading plans you can join`), icon("right", 18));
    host.appendChild(n);
  }

  // your week: seven marks + streak
  const wk = weekOf(state.todayStr);
  const myWeek = new Set();
  for (const r of state.readingLog) if (r.user_id === state.myUserId) myWeek.add(r.reading_date);
  const streak = readingStreak(state.myUserId);
  host.appendChild(sectRow("Your week", streak > 1 ? el("span", "streak", `${streak}-day streak`) : null));
  const strip = el("div", "card rdweek");
  wk.days.forEach((d, i) => {
    const read = myWeek.has(d);
    const cell = btn("rdweek__cell", "", () => { state.reading.date = d; renderReading(); });
    cell.disabled = d > state.todayStr;
    cell.setAttribute("aria-label", `${fmtDate(d, { weekday: "long", month: "long", day: "numeric" })}${read ? ", read" : ""}`);
    cell.appendChild(el("span", "rdweek__ltr", WD_SHORT[i]));
    const mk = el("span", "rdweek__mark" + (read ? " rdweek__mark--read" : "") + (d === date ? " rdweek__mark--today" : ""));
    if (read) mk.appendChild(icon("check", 17)); else mk.textContent = dayNum(d);
    cell.appendChild(mk);
    strip.appendChild(cell);
  });
  host.appendChild(strip);

  if (mine.length) {
    host.appendChild(el("h3", "sect", "You read"));
    for (const r of mine) host.appendChild(buildMyReadingRow(r));
    host.appendChild(btn("btn btn--wide", "Log something else", () => openReadingDialog(date, null), "plus"));
  }

  const others = rows.filter((r) => r.user_id !== state.myUserId).slice().reverse();
  const withNote = others.filter((r) => r.note && r.note.trim());
  const noNote = others.filter((r) => !(r.note && r.note.trim()));
  host.appendChild(el("h3", "sect", "The group"));
  if (!others.length) {
    host.appendChild(el("p", "card rd-empty", isToday ? "No one else has logged yet today." : "No one else logged this day."));
    return;
  }
  for (const r of withNote) host.appendChild(buildGroupReadingRow(r));
  if (noNote.length) {
    const also = el("div", "card rd-also");
    also.append(avatarStack(noNote.map((r) => ({ uid: r.user_id, name: r.display_name || state.members.get(r.user_id) || "Someone" }))),
      el("span", null, `${listPhrase(noNote.map((r) => `${r.display_name || state.members.get(r.user_id) || "Someone"} (${r.reference})`))} read too`));
    host.appendChild(also);
  }
}
function buildPlanHero(plan, d, date) {
  const read = planDaysRead(plan).has(d.day_index);
  const hero = el("div", "hero" + (state.reading.justRead === plan.id ? " just-read" : ""));
  const name = btn("hero__plan", "", () => openPlan(plan.id));
  name.append(el("span", null, `${plan.name} · Day ${d.day_index} of ${planLength(plan)}`), icon("right", 16));
  hero.append(name, el("h2", "hero__ref", d.reference));
  addBibleLinks(hero, d.reference);
  if (read) {
    const done = el("div", "hero__done");
    done.append(icon("check", 18), el("span", null, "Read"));
    const shared = state.readings.some((r) => r.user_id === state.myUserId && r.plan_id === plan.id && r.plan_day === d.day_index && r.note);
    done.appendChild(btn("btn btn--small", shared ? "See posts" : "Share what you learned", () => (shared ? openPlan(plan.id) : openLearned(plan, d.day_index))));
    hero.appendChild(done);
  } else if (date <= state.todayStr) {
    hero.appendChild(btn("btn btn--primary btn--big btn--wide", "Log this reading", () => openReadingDialog(date, null, d.reference, { plan, day: d.day_index })));
  }
  return hero;
}
function avatarStack(people, max = 4) {
  const s = el("span", "stack");
  for (const p of people.slice(0, max)) s.appendChild(avatar(p.name, p.uid, "s"));
  return s;
}

function buildMyReadingRow(r) {
  const row = el("div", "card rdcard");
  const top = el("div", "rdcard__top");
  const saved = !String(r.id).startsWith("temp-");
  top.append(avatar(state.members.get(r.user_id), r.user_id, "s"), "You");
  top.appendChild(el("span", "rdcard__time", saved ? formatTime(new Date(r.created_at)) : "Saving"));
  if (saved) top.appendChild(iconBtn("edit", "Edit or remove", () => actionSheet({
    title: r.reference,
    items: [
      { label: "Edit", icon: "edit", onPick: () => openReadingDialog(r.reading_date, r) },
      { label: "Remove", icon: "trash", danger: true, onPick: () => removeReadingRow(r) },
    ],
  }), 19));
  row.append(top, el("p", "rdcard__ref", r.reference));
  if (r.note) row.appendChild(el("p", "rdcard__note", r.note));
  if (saved && readingReaxFor(r.id).length) row.appendChild(reaxRow(readingReaxFor(r.id), (e) => toggleReadingReax(r.id, e), false));
  return row;
}

function buildGroupReadingRow(r) {
  const row = el("div", "card rdcard");
  const name = r.display_name || state.members.get(r.user_id) || "Someone";
  const top = el("div", "rdcard__top");
  top.append(avatar(name, r.user_id, "s"), name, el("span", "rdcard__time", formatTime(new Date(r.created_at))));
  row.append(top, el("p", "rdcard__ref", r.reference));
  if (r.note) {
    row.appendChild(el("p", "rdcard__note", r.note));
    if (!String(r.id).startsWith("temp-")) row.appendChild(buildReadingReaxRow(r.id));
  }
  return row;
}

async function removeReadingRow(r) {
  if (!(await confirmSheet({ title: "Remove this reading?", body: `${r.reference} will be taken off your log.`, confirm: "Remove", danger: true }))) return;
  const snap = { ...r };
  applyReadingLocal(r, true);
  refreshReadingViews();
  try { await deleteReading(r.id); toast("Reading removed"); }
  catch (e) { applyReadingLocal(snap); refreshReadingViews(); oops(e); }
}

// existing: a reading row to edit, or null to add. prefillRef seeds the passage.
// forPlan: { plan, day } when logging a day of a reading plan.
let readingCtx = null;
function openReadingDialog(dateStr, existing, prefillRef, forPlan) {
  readingCtx = { date: dateStr, id: existing ? existing.id : null, forPlan: forPlan || null };
  $("#reading-day").textContent = forPlan ? `${forPlan.plan.name} · Day ${forPlan.day}`
    : fmtDate(dateStr, { weekday: "long", month: "long", day: "numeric" });
  $("#reading-note-label").textContent = forPlan || (existing && existing.plan_id) ? "What did you learn?" : "Note";
  $("#reading-ref").value = existing ? existing.reference : (prefillRef || "");
  $("#reading-note").value = existing && existing.note ? existing.note : "";
  $("#reading-title").textContent = existing ? "Edit reading" : "What did you read?";
  $("#reading-msg").textContent = "";
  renderReadingChips(existing || forPlan ? null : dateStr, prefillRef);
  openSheet($("#dialog-reading"));
  // With the passage filled in, leave the keyboard down: Save is one tap away.
  if (!$("#reading-ref").value) $("#reading-ref").focus();
}

// Your plans' passages for a date that you haven't logged yet.
function unreadPlanDays(dateStr) {
  return visiblePlans().filter((p) => inPlan(p)).map((plan) => {
    const d = planDayOn(plan, dateStr);
    return d && !planDaysRead(plan).has(d.day_index) ? { plan, day: d.day_index, ref: d.reference } : null;
  }).filter(Boolean);
}

function renderReadingChips(dateStr, prefilled) {
  const host = $("#reading-chips");
  host.innerHTML = "";
  if (!dateStr) { host.hidden = true; return; }
  const chips = [];
  for (const { plan, day, ref } of unreadPlanDays(dateStr)) chips.push({ label: `${plan.name}: ${ref}`, ref, plan: true });
  const last = myLastReading();
  if (last && last.reference) chips.push({ label: `Last time: ${last.reference}`, ref: last.reference });
  chips.push({ label: "A psalm", ref: "Psalm " });
  for (const c of chips) {
    if (c.ref === prefilled) continue;
    host.appendChild(btn("readchip" + (c.plan ? " readchip--plan" : ""), c.label, () => {
      const i = $("#reading-ref");
      i.value = c.ref; i.focus();
      i.setSelectionRange(c.ref.length, c.ref.length);
    }));
  }
  host.hidden = false;
}

async function saveReadingFromDialog() {
  if (!readingCtx) return;
  const reference = $("#reading-ref").value.trim();
  const note = $("#reading-note").value.trim();
  if (!reference) { $("#reading-msg").textContent = "Add a passage, like “John 1”."; $("#reading-ref").focus(); return; }
  if (!(await ensureMember())) { $("#reading-msg").textContent = "Add your name first so the group knows who read it."; return; }

  const { date, id } = readingCtx;
  // Typing a plan's passage by hand counts for the plan too.
  const same = unreadPlanDays(date).find((x) => x.ref.toLowerCase() === reference.toLowerCase());
  const forPlan = readingCtx.forPlan || (!id && same) || null;
  closeSheet($("#dialog-reading"));
  try {
    if (id) {
      applyReadingLocal({ id, reference, note: note || null });
      refreshReadingViews();
      await updateReading(id, { reference, note: note || null });
      toast("Reading updated", { kind: "ok" });
    } else {
      const row = { user_id: state.myUserId, reading_date: date, reference, note: note || null };
      if (forPlan) { row.plan_id = forPlan.plan.id; row.plan_day = forPlan.day; }
      const optimistic = {
        ...row, id: `temp-${Date.now()}`, created_at: new Date().toISOString(),
        display_name: state.members.get(state.myUserId) || "You",
      };
      applyReadingLocal(optimistic);
      state.reading.justRead = forPlan ? forPlan.plan.id : "log";
      refreshReadingViews();
      haptic(12);
      const saved = await addReading(row);
      applyReadingLocal({ id: optimistic.id }, true);
      applyReadingLocal({ ...saved, display_name: state.members.get(state.myUserId) || null });
      refreshReadingViews();
      const streak = readingStreak(state.myUserId);
      toast(streak > 1 ? `Logged. That's ${streak} days in a row.` : "Reading logged", { kind: "ok" });
    }
    saveCache();
  } catch (e) {
    // Put the sheet back with what they wrote, ready to try again.
    state.readings = state.readings.filter((r) => !String(r.id).startsWith("temp-"));
    recomputeReadings();
    await loadRsvpData();
    refreshReadingViews();
    openReadingDialog(date, id ? state.readings.find((r) => r.id === id) : null, reference, forPlan);
    $("#reading-ref").value = reference;
    $("#reading-note").value = note;
    $("#reading-msg").textContent = friendly(e);
  }
}

function renderNextUp() {
  const host = $("#nextup");
  host.innerHTML = "";
  if (!state.loaded || isDesktop()) return;
  // Looks past the visible month, so a quiet stretch still shows what's next.
  const all = upcomingOccurrences(0, 400).filter((o) => o.day > state.todayStr && !state.upNext.startsWith(`${occKey(o)} `));
  if (!all.length) return;
  host.appendChild(el("h2", "sect", "Coming up"));
  const box = el("div", "card agenda");
  for (const o of all.slice(0, state.agendaCount)) {
    const row = occRow(o);
    if (state.rsvpMine.get(occKey(o)) === "yes") { const c = icon("check", 20); c.classList.add("agenda__in"); c.title = "You're in"; row.appendChild(c); }
    else row.appendChild(el("span", "agenda__dot"));
    box.appendChild(row);
  }
  host.appendChild(box);
  if (all.length > state.agendaCount) {
    host.appendChild(btn("rd-more", "Show more", () => { state.agendaCount += 10; renderNextUp(); }));
  }
}

// Events per category in the visible month, whatever the filter.
function monthCounts() {
  const { year, month } = state.visible;
  const gridDays = monthGridDays(year, month);
  const from = fieldsToInstant(gridDays[0].dateStr, "00:00");
  const to = fieldsToInstant(addDays(gridDays[41].dateStr, 1), "00:00");
  const counts = new Map();
  for (const o of expandAll(state.events, from, to)) {
    if (Number(o.day.slice(5, 7)) !== month) continue;
    const id = o.event.category_id || "__none__";
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
}
function toggleCategory(id) {
  if (state.shown.has(id)) state.shown.delete(id); else state.shown.add(id);
  localStorage.setItem(SHOWN_KEY, JSON.stringify([...state.shown]));
  renderAll();
}
function showAllCategories() {
  state.shown.clear();
  localStorage.setItem(SHOWN_KEY, "[]");
  renderAll();
}

// ---------- desktop left rail ----------
function renderLeftRail() {
  if (!isDesktop()) return;
  const rail = $("#cat-rail");
  rail.innerHTML = "";

  const counts = monthCounts();
  const rows = state.categories.map((c) => ({ id: c.id, name: c.name }));
  if (counts.get("__none__") || state.shown.has("__none__")) rows.push({ id: "__none__", name: "Uncategorized" });

  const filtering = state.shown.size > 0;
  rail.classList.toggle("cat-rail--filtered", filtering);
  for (const r of rows) {
    const row = setCat(btn("cat-row", r.name, () => toggleCategory(r.id)), r.id);
    row.setAttribute("aria-pressed", state.shown.has(r.id) ? "true" : "false");
    row.appendChild(el("span", "cnt", String(counts.get(r.id) || 0)));
    rail.appendChild(row);
  }
  if (filtering) {
    rail.appendChild(btn("linkbtn cat-clear", "Show all", showAllCategories));
  }

  const needs = $("#needs-you");
  needs.innerHTML = "";
  const open = upcomingOccurrences(0, 30).filter((o) => o.event.asks_rsvp && !state.rsvpMine.get(occKey(o)));
  if (!state.loaded) needs.textContent = "";
  else if (open.length) {
    needs.appendChild(el("p", null, `${plural(open.length, "event")} in the next month ${open.length === 1 ? "is" : "are"} waiting for your answer.`));
    needs.appendChild(btn("btn btn--small", "Answer the next one", () => {
      state.visible = { year: Number(open[0].day.slice(0, 4)), month: Number(open[0].day.slice(5, 7)) };
      state.selectedDate = open[0].day;
      state.focusedKey = occKey(open[0]);
      renderAll();
    }));
  } else needs.textContent = "You're all caught up.";

  const host = $("#rail-signup");
  const info = nextOpenSignup();
  host.hidden = !info;
  host.innerHTML = "";
  if (info) {
    host.appendChild(el("p", null, `${info.ev.signup_label} still needs someone on ${fmtDate(info.day, { month: "short", day: "numeric" })}.`));
    host.appendChild(btn("btn btn--small", "Sign up", () => openSignup(info)));
  }
}
function openSignup(info) {
  const occ = occForAttach(info.ev.id, info.date);
  if (occ) openEvent(occ);
}

// ---------- desktop right rail (selected week) ----------
function renderWeekRail() {
  const rail = $("#weekrail");
  rail.innerHTML = "";
  if (!isDesktop()) return;
  const wk = weekOf(state.selectedDate);
  const weekOcc = [];
  for (const d of wk.days) for (const o of (state.occByDate.get(d) || [])) weekOcc.push(o);
  weekOcc.sort((a, b) => a.start - b.start);

  const md = { month: "short", day: "numeric" };
  const thisWeek = wk.days.includes(state.todayStr);
  // Until you pick a day or an event, this is "Next up".
  const next = state.loaded && !state.focusedKey && state.selectedDate === state.todayStr ? nextUp() : null;
  if (next) rail.append(el("h2", "weekrail__title", "Next up"), el("p", "weekrail__span", soonLabel(next)));
  else rail.append(el("h2", "weekrail__title", thisWeek ? "This week" : `Week of ${fmtDate(wk.startStr, md)}`),
    el("p", "weekrail__span", `${fmtDate(wk.startStr, md)} – ${fmtDate(wk.endStr, md)}`));

  if (!state.loaded) { const s = el("div", "skel"); s.style.height = "190px"; rail.appendChild(s); return; }
  if (!weekOcc.length && !next) {
    const box = el("div", "dayempty");
    box.appendChild(el("p", null, "Nothing planned this week."));
    box.appendChild(btn("btn btn--small", "Add an event", () => startNewEvent(state.selectedDate), "plus"));
    rail.appendChild(box);
  } else {
    const focused = next || weekOcc.find((o) => occKey(o) === state.focusedKey) ||
      weekOcc.find((o) => o.day === state.selectedDate) || weekOcc.find((o) => o.day >= state.todayStr) || weekOcc[0];
    const ev = focused.event;
    const fx = el("div", "card fx");
    fx.append(catLabel(ev.category_id), el("h3", "fx__title", focused.title),
      el("p", "fx__when", `${fmtDate(focused.day, { weekday: "long", ...md })} · ${timeLabel(focused)}`));
    const loc = placeOf(focused);
    if (loc) fx.appendChild(el("p", "fx__loc", loc));
    const note = focused.note.split("\n")[0].trim();
    if (note) fx.appendChild(el("p", "fx__note", note));
    if (ev.asks_rsvp) {
      const rc = el("div", "rsvp");
      renderRsvpControls(rc, focused, "band");
      const names = el("div", "who");
      names.dataset.occ = occKey(focused);
      fx.append(rc, names);
    }
    const snack = buildSnackLine(focused);
    if (snack) fx.appendChild(snack);
    const acts = el("div", "fx__acts");
    acts.appendChild(btn("btn btn--small", "Details", () => openEvent(focused)));
    if (canEditEvent(ev)) acts.appendChild(btn("btn btn--small", "Edit", () => editOccurrence(focused)));
    acts.appendChild(btn("btn btn--small", "Duplicate", () => duplicateEvent(focused)));
    fx.appendChild(acts);
    rail.appendChild(fx);
    if (ev.asks_rsvp) updateNames(occKey(focused));

    const rest = weekOcc.filter((o) => occKey(o) !== occKey(focused));
    if (rest.length) {
      rail.appendChild(el("h3", "sect", "Also this week"));
      const box = el("div", "card agenda");
      for (const o of rest) box.appendChild(occRow(o, undefined, () => { state.focusedKey = occKey(o); state.selectedDate = o.day; renderAll(); }));
      rail.appendChild(box);
    }
  }
  const later = upcomingOccurrences(0, 400).filter((o) => o.day > wk.endStr && !(next && occKey(o) === occKey(next))).slice(0, 4);
  if (later.length) {
    rail.appendChild(el("h3", "sect", thisWeek ? "Coming up" : "After that"));
    const box = el("div", "card agenda");
    for (const o of later) box.appendChild(occRow(o, undefined, () => { selectDate(o.day); state.focusedKey = occKey(o); renderAll(); }));
    rail.appendChild(box);
  }
}
const duplicateEvent = (occ) =>
  startNewEvent(occ.day, { ...occ.event, id: null, title: `${occ.event.title} (copy)` });

// ---------- RSVP controls (shared strip + band) ----------
function renderRsvpControls(container, occ, variant) {
  container.innerHTML = "";
  container.classList.add("rsvp");
  container.dataset.occ = occKey(occ);
  container.dataset.variant = variant;
  const key = occKey(occ);
  const mine = state.rsvpMine.get(key) || null;
  const c = state.rsvpCounts.get(key) || { yes: 0, going: [] };

  const mk = (status, label) => {
    const on = mine === status;
    const b = btn(`rsvp-btn rsvp-btn--${status}`, label, (e) => { e.stopPropagation(); handleRsvp(occ, status, container); }, on && status === "yes" ? "check" : null);
    b.setAttribute("aria-pressed", on ? "true" : "false");
    if (on && state.justAnswered === key) b.classList.add("just-set");
    return b;
  };
  container.append(mk("yes", "I'm in"), mk("no", "Can't make it"));
  if (variant === "strip" && c.yes) {
    const n = el("span", "rsvp-count");
    n.append(avatarStack(c.going, 3), String(c.yes));
    n.setAttribute("aria-label", `${c.yes} going`);
    container.appendChild(n);
  }
}

function rsvpMsg(container, text) {
  let m = container.querySelector(".rsvp-msg");
  if (!m) { m = el("span", "rsvp-msg"); container.appendChild(m); }
  m.textContent = text;
}

async function ensureMember() {
  if (!state.myUserId) {
    try { state.myUserId = await personFor(await ensureAnonSession()); } catch { return false; }
    await loadRsvpData();
  }
  if (!state.members.has(state.myUserId)) return changeName();
  return true;
}
// Somebody else's name that matches, ignoring capitals and extra spaces, or "".
function nameTaken(name) {
  const plain = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return ([...state.members].find(([id, n]) => id !== state.myUserId && plain(n) === plain(name)) || [])[1] || "";
}
// Ask for (or change) the name the group sees. -> true once it's saved.
async function changeName() {
  const current = state.members.get(state.myUserId) || "";
  let name = current, taken = "";
  for (;;) {
    name = await askSheet({
      title: taken ? `“${taken}” is already taken` : current ? "Change your name" : "What's your name?",
      body: taken
        ? "If that's you on another device, use the link below and keep everything in one place. If not, add your last name or initial so people can tell you apart."
        : "This is how the group sees you in RSVPs, readings and chat.",
      label: "Name", value: name, placeholder: "First name and last initial", maxLength: 60,
      // The moment someone would otherwise become a second person.
      alt: current && !taken ? null : { label: taken ? "That's me on another device" : "I already use the app on another device", onPick: enterDeviceCode },
    });
    if (!name) return false;
    if (name === current) return true;
    taken = await checkName(name);
    if (!taken) break;
  }
  try { await saveName(name); return true; } catch (e) { oops(e); return false; }
}
// Who already has this name, going by the latest list, or "".
async function checkName(name) {
  try { state.members = await fetchMembers(); } catch { /* use the list we have */ }
  return nameTaken(name);
}
async function saveName(name) {
  await setDisplayName(state.myUserId, name);
  state.members.set(state.myUserId, name);
  for (const r of state.readings) if (r.user_id === state.myUserId) r.display_name = name;
  recomputeRsvp();
  saveCache();
  renderAll();
}

async function handleRsvp(occ, status, container) {
  if (!(await ensureMember())) { if (container) rsvpMsg(container, "Add your name so the group knows who's answering."); return; }
  const key = occKey(occ);
  const prev = state.rsvpMine.get(key) || null;
  const target = prev === status ? null : status;
  applyRsvpLocal(occ.event.id, occ.date, state.myUserId, target);
  state.justAnswered = target ? key : null;
  refreshRsvpUI(key);
  state.justAnswered = null;
  if (target) haptic();
  try {
    if (target === null) await clearRsvp(state.myUserId, occ.event.id, occ.date);
    else await setRsvp(state.myUserId, occ.event.id, occ.date, target);
    saveCache();
  } catch (e) {
    applyRsvpLocal(occ.event.id, occ.date, state.myUserId, prev);
    refreshRsvpUI(key);
    document.querySelectorAll(`.rsvp[data-occ="${key}"]`).forEach((n) => rsvpMsg(n, friendly(e)));
  }
}

async function setBringing(occ, text) {
  if (!(await ensureMember())) return;
  const key = occKey(occ);
  const status = state.rsvpMine.get(key) || "yes";
  applyRsvpLocal(occ.event.id, occ.date, state.myUserId, status, text);
  refreshRsvpUI(key);
  try { await setRsvp(state.myUserId, occ.event.id, occ.date, status, text); }
  catch (e) { console.warn(e); await loadRsvpData(); refreshRsvpUI(key); }
}

function refreshRsvpUI(key) {
  const [eventId, date] = splitKey(key);
  const occ = { event: state.events.find((e) => e.id === eventId) || { id: eventId }, date };
  document.querySelectorAll(`.rsvp[data-occ="${key}"]`).forEach((n) => renderRsvpControls(n, occ, n.dataset.variant));
  updateNames(key);
  document.querySelectorAll(`.bring[data-occ="${key}"]`).forEach((n) => renderBringing(n, occ));
  renderNextUp();
  renderLeftRail();
}

function updateNames(key) {
  const c = state.rsvpCounts.get(key) || { yes: 0, no: 0, going: [] };
  const waiting = Math.max(0, state.members.size - c.yes - c.no);
  document.querySelectorAll(`.who[data-occ="${key}"]`).forEach((node) => {
    node.innerHTML = "";
    const short = node.dataset.short !== undefined;
    if (c.yes) {
      const people = [...c.going].sort((a, b) => (b.uid === state.myUserId) - (a.uid === state.myUserId));
      const going = people.map((g) => (g.uid === state.myUserId ? "You" : g.name));
      const shown = short && going.length > 3 ? [...going.slice(0, 2), `${going.length - 2} more`] : going;
      const line = el("div", "who__going");
      line.append(avatarStack(people, short ? 3 : 5), el("span", "who__names", listPhrase(shown) + (short ? (shown.length === 1 && going[0] !== "You" ? " is coming" : " are coming") : "")));
      node.appendChild(line);
      if (short) return;
    }
    node.appendChild(el("span", "sub", !c.yes && !c.no ? "No one has answered yet."
      : `${c.yes} going · ${c.no} can't · ${waiting} not answered`));
  });
}

function renderBringing(container, occ) {
  container.innerHTML = "";
  container.dataset.occ = occKey(occ);
  const c = state.rsvpCounts.get(occKey(occ)) || { notes: [] };
  const mine = c.notes.find((n) => n.uid === state.myUserId);
  for (const n of c.notes) {
    const p = el("span", "chip-pill", n.text);
    p.appendChild(el("small", null, n === mine ? "You" : n.name));
    container.appendChild(p);
  }
  container.appendChild(btn("chip-pill chip-pill--add", mine ? "Change yours" : "I'll bring something", async () => {
    const t = await askSheet({ title: "What are you bringing?", label: "I'm bringing", value: mine ? mine.text : "", placeholder: "Chips and salsa" });
    if (t) setBringing(occ, t);
  }, mine ? "edit" : "plus"));
}

// ---------- rotation sign-up sheet (snack, meal train, ...) ----------
// Distinct from RSVP: claiming a slot doesn't answer "are you coming", and
// each occurrence caps at ev.signup_slots.
// Once something has started, it's too late to sign up for it.
const canStillSignUp = (ev, start) => (ev.all_day ? ymd(start) >= state.todayStr : start > new Date());
function nextOccurrencesForEvent(ev, count) {
  const from = fieldsToInstant(state.todayStr, "00:00");
  const to = ev.rrule ? fieldsToInstant(addDays(state.todayStr, 7 * (count + 6)), "00:00") : new Date(8.64e15);
  return expandAll([ev], from, to).filter((o) => canStillSignUp(ev, o.start)).slice(0, count);
}

function buildSignupSheet(ev, occ) {
  const wrap = el("div", "ev__block");
  wrap.appendChild(el("h3", null, `${ev.signup_label} sign-up`));
  const box = el("div", "group");
  // The date that was opened always shows, even when it's further out.
  const occs = ev.rrule ? nextOccurrencesForEvent(ev, 6) : [occ];
  if (!occs.some((o) => o.date === occ.date) && occ.day >= state.todayStr) occs.unshift(occ);
  const rows = state.signupsByEvent.get(ev.id) || [];
  for (const o of occs) box.appendChild(buildSignupWeekRow(ev, o, rows.filter((r) => r.occurrence_date === o.date)));
  wrap.appendChild(box);
  return wrap;
}

function buildSignupWeekRow(ev, occ, rowsForDate) {
  const row = el("div", "signup-wk");
  row.appendChild(el("p", "signup-wk__date", fmtDate(occ.day, { weekday: "short", month: "short", day: "numeric" })));
  const slots = el("div", "signup-wk__slots");
  for (const r of rowsForDate) slots.appendChild(buildSignupTaken(r));
  const open = Math.max(0, (ev.signup_slots || 2) - rowsForDate.length);
  if (open) slots.appendChild(buildSignupOpen(ev, occ, open));
  row.appendChild(slots);
  return row;
}

function buildSignupTaken(r) {
  const mine = r.user_id && r.user_id === state.myUserId;
  const name = r.display_name || state.members.get(r.user_id) || "Someone";
  const slot = el("div", "slot");
  const mid = el("span", "slot__mid", mine ? "You" : name);
  if (r.note) mid.appendChild(el("small", null, r.note));
  slot.append(avatar(name, r.user_id || name), mid);
  if (mine || state.isAdmin) {
    slot.appendChild(iconBtn("close", `Remove ${mine ? "your" : name + "’s"} sign-up`, async () => {
      if (await confirmSheet({ title: `Remove ${mine ? "your" : name + "’s"} sign-up?`, body: "The spot opens up for someone else.", confirm: "Remove", danger: true })) removeSignupRow(r);
    }, 18));
  }
  return slot;
}

function buildSignupOpen(ev, occ, open) {
  const slot = el("div", "slot");
  slot.appendChild(btn("btn", `Sign up (${plural(open, "spot")} left)`, () => claimSignupFlow(ev, occ)));
  if (state.isAdmin) {
    const assign = btn("btn btn--assign", "Assign", () => assignSignupFlow(ev, occ));
    assign.title = "Put a name on this spot for someone who hasn't opened the app yet";
    slot.appendChild(assign);
  }
  return slot;
}

async function claimSignupFlow(ev, occ) {
  if (!(await ensureMember())) return;
  const when = fmtDate(occ.day, { weekday: "short", month: "short", day: "numeric" });
  const note = await askSheet({
    title: `${ev.signup_label} on ${when}`, label: "Anything specific? (optional)",
    placeholder: "Brownies", confirm: "Sign me up", optional: true,
  });
  if (note === null) return;
  try {
    addSignupLocal(await claimSignup(ev.id, occ.date, state.myUserId, note));
    refreshSignupViews(ev.id);
    haptic();
    toast(`You're down for ${when}`, { kind: "ok" });
  } catch (e) { oops(e); }
}

async function assignSignupFlow(ev, occ) {
  const name = await askSheet({
    title: `Assign ${ev.signup_label}`, body: fmtDate(occ.day, { weekday: "long", month: "long", day: "numeric" }),
    label: "Name", confirm: "Assign", maxLength: 60,
  });
  if (!name) return;
  try {
    addSignupLocal(await assignSignup(ev.id, occ.date, name, ""));
    refreshSignupViews(ev.id);
  } catch (e) { oops(e); }
}

// Earliest upcoming occurrence, across all sign-up-enabled events, that still
// has an open slot. Powers the rail/day-view nudge.
function nextOpenSignup() {
  let best = null;
  for (const ev of state.events) {
    if (!ev.signup_label) continue;
    const cap = ev.signup_slots || 2;
    const rows = state.signupsByEvent.get(ev.id) || [];
    for (const o of nextOccurrencesForEvent(ev, 8)) {
      const filled = rows.filter((r) => r.occurrence_date === o.date).length;
      if (filled < cap) {
        if (!best || o.day < best.day) best = { date: o.date, day: o.day, ev, filled, cap };
        break; // only the soonest open date per event matters
      }
    }
  }
  return best;
}

function renderNeedsSnackNudge() {
  const host = $("#needsnack");
  const info = nextOpenSignup();
  // The "Next up" card already asks for its own date.
  host.hidden = !info || state.upNext.startsWith(`${info.ev.id}:${info.date} `);
  if (host.hidden) return;
  host.innerHTML = "";
  const mid = el("span", "nudge__mid", `${info.ev.signup_label} needed`);
  mid.appendChild(el("small", null, `${fmtDate(info.day, { weekday: "short", month: "short", day: "numeric" })} · ${plural(info.cap - info.filled, "spot")} open`));
  host.append(icon("basket", 19), mid, icon("right", 18));
  host.onclick = () => openSignup(info);
}

// ---------- event detail sheet (Screen 2) ----------
function openEvent(occ) {
  const ev = occ.event;
  const dlg = $("#dialog-event");
  const wrap = $("#event-scroll");
  const keepScroll = dlg.open ? wrap.scrollTop : 0;
  wrap.innerHTML = "";
  const key = occKey(occ);
  const mine = canEditEvent(ev);

  const top = el("div", "ev__top");
  const acts = el("div", "ev__acts");
  acts.appendChild(iconBtn("share", "Share", () => shareEvent(occ), 21));
  if (mine) acts.appendChild(iconBtn("edit", "Edit", () => closeSheet(dlg).then(() => editOccurrence(occ)), 21));
  acts.appendChild(iconBtn("close", "Close", () => closeSheet(dlg)));
  top.append(catLabel(ev.category_id), acts);
  wrap.appendChild(top);

  if (ev.photo_url) {
    const img = el("img", "ev__photo");
    img.alt = "";
    img.onerror = () => img.remove();
    img.src = ev.photo_url;
    wrap.appendChild(img);
  }
  wrap.appendChild(el("h2", "ev__title", occ.title));

  const facts = el("div", "card ev__facts");
  const fact = (ic, main, sub, href) => {
    const f = el(href ? "a" : "div", "fact");
    const mid = el("span", "fact__mid", main);
    for (const line of [sub].flat()) if (line) mid.appendChild(el("small", null, line));
    f.append(icon(ic, 21), mid);
    if (href) { f.href = href; f.target = "_blank"; f.rel = "noopener"; f.appendChild(icon("right", 18)); }
    facts.appendChild(f);
  };
  const rr = parseRRule(ev.rrule);
  const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month" }[rr.freq];
  const repeats = unit ? (rr.interval > 1 ? `Every ${rr.interval} ${unit}s` : `Every ${unit}`) : "";
  fact("clock", fmtDate(occ.day, { weekday: "long", month: "long", day: "numeric" }),
    [timeLabel(occ) + (ev.all_day ? "" : ` ${tzAbbrev(occ.start)}`), repeats].filter(Boolean).join(" · "));
  if (occ.day !== occ.date) fact("repeat", "Moved for this date only", `Was ${fmtDate(occ.date, { weekday: "long", month: "long", day: "numeric" })}`);
  else if (occ.change && !ev.all_day) {
    const usual = usualTimeOn(ev, occ.date);
    if (usual && +usual !== +occ.start) fact("repeat", "Different time for this date only", `Usually ${shortTime(usual)}`);
  }
  const loc = placeOf(occ), query = mapsQuery(occ.location, occ.address);
  if (query) {
    fact("pin", loc, [occ.address !== loc && occ.address, "Open in Maps"],
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`);
  } else if (loc) fact("pin", loc);
  if (ev.reminders && ev.reminders.length) fact("bell", `Reminder ${ev.reminders.map((r) => minutesToText(r.offset_minutes)).join(" and ")}`);
  wrap.appendChild(facts);

  const note = occ.note.trim();
  if (note) wrap.appendChild(el("p", "ev__desc", note));

  if (ev.asks_rsvp) {
    const band = el("div", "card ev__rsvp");
    band.appendChild(el("h3", null, "Can you make it?"));
    const rc = el("div", "rsvp");
    renderRsvpControls(rc, occ, "band");
    const names = el("div", "who");
    names.dataset.occ = key;
    band.append(rc, names);
    wrap.appendChild(band);

    if (ev.collects_bring_list) {
      const block = el("div", "ev__block");
      block.appendChild(el("h3", null, "Who's bringing what"));
      const bring = el("div", "bring");
      renderBringing(bring, occ);
      block.appendChild(bring);
      wrap.appendChild(block);
    }
  }
  if (ev.signup_label) wrap.appendChild(buildSignupSheet(ev, occ));

  if (mine && occ.recurring) {
    wrap.appendChild(btn("btn btn--big btn--danger-quiet", "Skip this date", async () => {
      const day = fmtDate(occ.day, { weekday: "long", month: "long", day: "numeric" });
      if (!(await confirmSheet({ title: "Skip this date?", body: `“${occ.title}” comes off the calendar on ${day}. The other dates stay.`, confirm: "Skip it", danger: true }))) return;
      try {
        await changeOccurrence(ev.id, occ.date, { status: "cancelled" });
        closeSheet(dlg);
        await loadData();
        toast(`${day} skipped`, { action: "Undo", onAction: () => restoreDate(occ) });
      } catch (e) { oops(e); }
    }));
  }
  const by = eventCreatorName(ev);
  if (by) wrap.appendChild(el("p", "ev__by", "Added by " + (ev.created_by === state.myUserId ? "you" : by)));

  state.openOcc = occ;
  openSheet(dlg);
  updateNames(key);
  wrap.scrollTop = keepScroll;
}

function shareEvent(occ) {
  const ev = occ.event;
  const title = occ.title;
  const blurb = `${title} — ${longDate(occ.start)}${ev.all_day ? "" : " " + shortTime(occ.start)}${occ.location ? " · " + occ.location : ""}`;
  if (navigator.share) { navigator.share({ title, text: blurb }).catch(() => {}); return; }
  saveFile(toIcs([occ]), `${title.replace(/[^\w]+/g, "-").toLowerCase().replace(/^-|-$/g, "")}.ics`);
}
function saveFile(ics, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- group chat ----------
function chatDayLabel(dstr, d) {
  if (dstr === state.todayStr) return "Today";
  if (dstr === addDays(state.todayStr, -1)) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, { timeZone: GROUP_TIMEZONE, weekday: "short", month: "short", day: "numeric" }).format(d);
}

function mergeMsg(row) {
  let i = state.chat.msgs.findIndex((m) => m.id === row.id);
  if (i < 0) i = state.chat.msgs.findIndex((m) => (m._pending || m._failed) && m.user_id === row.user_id && m.body === row.body &&
    (m.photo_path || null) === (row.photo_path || null) && (m.reply_to || null) === (row.reply_to || null));
  if (i >= 0) {
    state.chat.msgs[i] = { ...state.chat.msgs[i], ...row, _pending: false, _failed: false };
    if (state.chat.seen) state.chat.seen.add(row.id);   // the saved copy of a sent message shouldn't animate again
  } else state.chat.msgs.push(row);
  state.chat.msgs.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
}

// toBottom: jump to the newest message even if the reader had scrolled up.
function renderChatLog(toBottom) {
  const log = $("#chat-log");
  const atBottom = toBottom || log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  const prevTop = log.scrollTop;
  photosInView.disconnect();
  log.innerHTML = "";
  if (!state.chat.loaded && !state.chat.msgs.length) {
    for (const w of [62, 44, 70, 38]) { const s = el("div", "skel"); s.style.cssText = `height:44px;width:${w}%;margin:0 0 12px;flex:none`; log.appendChild(s); }
    return;
  }
  if (!state.chat.msgs.length) {
    log.appendChild(emptyState("chat", "Say hello", "Messages here go to everyone in the group."));
    return;
  }
  const firstPaint = !state.chat.seen;
  const seen = state.chat.seen || (state.chat.seen = new Set());
  const msgs = state.chat.msgs;
  const joined = (a, b) => a && b && a.user_id === b.user_id && ymd(new Date(a.created_at)) === ymd(new Date(b.created_at)) &&
    Math.abs(new Date(b.created_at) - new Date(a.created_at)) < 5 * 60000;
  if (state.chat.more) {
    const b = btn("btn btn--text chatlog__more", "Show earlier messages", loadEarlier);
    log.appendChild(b);
  }
  let lastDay = "";
  msgs.forEach((m, i) => {
    const dt = new Date(m.created_at);
    const day = ymd(dt);
    if (day !== lastDay) { log.appendChild(el("div", "chatlog__day", chatDayLabel(day, dt))); lastDay = day; }
    const node = renderMsg(m, !joined(msgs[i - 1], m), !joined(m, msgs[i + 1]));
    if (!firstPaint && !seen.has(m.id)) node.classList.add("msg--new");
    seen.add(m.id);
    log.appendChild(node);
  });
  log.scrollTop = atBottom ? log.scrollHeight : prevTop;
}

const IMG_URL_RE = /^https:\/\/\S+\.(?:gif|png|jpe?g|webp)(?:\?\S*)?$/i;
const GIF_HOST_RE = /^https:\/\/(?:media\d*\.giphy\.com|[a-z-]+\.tenor\.com)\/\S+$/i;
const isMediaUrl = (t) => IMG_URL_RE.test(t) || GIF_HOST_RE.test(t);

function renderBody(container, text) {
  const t = text.trim();
  if (isMediaUrl(t)) {
    container.classList.add("bubble--media");
    const img = el("img");
    img.alt = "Shared image";
    img.onerror = () => { container.classList.remove("bubble--media"); container.textContent = t; };
    // Keep the newest message in view as the picture takes up its space.
    img.onload = () => { const log = $("#chat-log"); if (log.scrollHeight - log.scrollTop - log.clientHeight < 320) log.scrollTop = log.scrollHeight; };
    img.src = t;
    container.appendChild(img);
    return;
  }
  text.split(/(https?:\/\/\S+)/g).forEach((p, i) => {
    if (i % 2 === 1) {
      const a = el("a", null, p);
      a.href = p; a.target = "_blank"; a.rel = "noopener";
      container.appendChild(a);
    } else if (p) container.appendChild(document.createTextNode(p));
  });
}

function reaxFor(id) {
  const by = new Map();
  for (const r of state.chat.reax) {
    if (r.message_id !== id) continue;
    if (!by.has(r.emoji)) by.set(r.emoji, []);
    by.get(r.emoji).push(r.user_id);
  }
  return [...by.entries()].map(([emoji, users]) => ({
    emoji, count: users.length,
    mine: users.includes(state.myUserId),
    names: users.map((u) => state.members.get(u) || "Someone").join(", "),
  }));
}

// ---- replies ----
const hasText = (m) => !(m.photo_path && m.body === PHOTO_BODY);
const senderOf = (m) => m.display_name || state.members.get(m.user_id) || "Someone";
const findMsg = (id) => state.chat.msgs.find((m) => m.id === id) || state.chat.quoted.get(id) || null;

function quoteBox(tag, m) {
  const q = el(tag, "quote");
  if (m) q.appendChild(el("b", null, m.user_id === state.myUserId ? "You" : senderOf(m)));
  const text = !m ? "Earlier message" : m.deleted_at ? "Message removed" :
    !hasText(m) ? "Photo" : isMediaUrl(m.body.trim()) ? "Picture" : m.body;
  q.appendChild(el("span", "quote__text", text));
  return q;
}

// Fetch the answered messages that are further back than what's loaded.
async function loadQuoted() {
  const c = state.chat;
  const need = [...new Set(c.msgs.map((m) => m.reply_to).filter((id) => id && !c.quoted.has(id) && !c.msgs.some((m) => m.id === id)))];
  for (let i = 0; i < need.length; i += 100) {
    const ids = need.slice(i, i + 100);
    try {
      const rows = new Map((await fetchMessagesById(ids)).map((m) => [m.id, m]));
      for (const id of ids) c.quoted.set(id, rows.get(id) || null);
    } catch { return; }   // tried again on the next load
  }
  if (need.length && onChatTab()) renderChatLog();
}

// Go to the answered message, reading further back if it isn't loaded yet.
let jumping = false;
async function jumpToMsg(id) {
  if (jumping) return;
  jumping = true;
  try {
    const there = () => state.chat.msgs.some((m) => m.id === id);
    while (!there() && state.chat.more) {
      const n = state.chat.msgs.length;
      await loadEarlier();
      if (state.chat.msgs.length === n) break;
    }
    const node = there() && onChatTab() && $(`#chat-log [data-id="${id}"]`);
    if (!node) { toast("Couldn't open that message", { kind: "error" }); return; }
    node.scrollIntoView({ block: "center" });
    replay(node, "msg--flash");
  } finally { jumping = false; }
}

function startReply(m) {
  state.chat.replyTo = m;
  renderDraftReply();
  $("#chat-input").focus();
}
function clearReply() { state.chat.replyTo = null; renderDraftReply(); }
function renderDraftReply() {
  const host = $("#draft-reply"), m = state.chat.replyTo;
  host.innerHTML = "";
  host.hidden = !m;
  if (m) host.append(quoteBox("div", m), iconBtn("close", "Don't reply to this message", clearReply, 18));
}

// ---- photos ----
// Only photos scrolled near are downloaded, to go easy on everyone's data.
const photosInView = new IntersectionObserver((list) => {
  for (const e of list) if (e.isIntersecting) { photosInView.unobserve(e.target); fillPhoto(e.target); }
}, { root: $("#chat-log"), rootMargin: "400px 0px" });

async function fillPhoto(box) {
  const path = box.dataset.path;
  try {
    const url = heldPhoto(path) || (await loadPhoto(path));
    const img = el("img");
    img.alt = "";
    img.src = url;
    box.replaceChildren(img);
    delete box.dataset.failed;
  } catch {
    box.dataset.failed = "1";
    box.replaceChildren(el("span", "photo__msg", "Couldn't load this photo. Tap to try again"));
  }
}

function photoBox(m) {
  const box = btn("photo", "", () => {
    if (box.dataset.failed) fillPhoto(box);
    else if (!m._pending && !m._failed && heldPhoto(m.photo_path)) openPhoto(m);
  });
  const ratio = Math.min(2.5, Math.max(0.5, (m.photo_w || 4) / (m.photo_h || 3)));
  box.style.width = `${Math.round(Math.min(260, 300 * ratio))}px`;
  box.style.aspectRatio = String(ratio);
  box.dataset.path = m.photo_path;
  box.setAttribute("aria-label", `Photo from ${m.user_id === state.myUserId ? "you" : senderOf(m)}`);
  if (heldPhoto(m.photo_path)) fillPhoto(box); else photosInView.observe(box);
  return box;
}

function openPhoto(m) {
  const dlg = $("#photo-view");
  const at = new Date(m.created_at);
  $("#photo-who").textContent = `${m.user_id === state.myUserId ? "You" : senderOf(m)} · ${chatDayLabel(ymd(at), at)}, ${formatTime(at)}`;
  $("#photo-full").src = heldPhoto(m.photo_path);
  $("#photo-full").alt = hasText(m) ? m.body : "Photo";
  $("#photo-close").onclick = () => dlg.close();
  $("#photo-reply").onclick = () => { dlg.close(); startReply(m); };
  $("#photo-more").onclick = () => { dlg.close(); openMsgActions(m); };
  dlg.showModal();
}

async function savePhoto(m) {
  try {
    const url = await loadPhoto(m.photo_path);
    const file = new File([await (await fetch(url)).blob()], `group-photo-${ymd(new Date(m.created_at))}.jpg`, { type: "image/jpeg" });
    // Phones: the share sheet is how a picture gets into Photos.
    if (navigator.maxTouchPoints && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
    const a = el("a");
    a.href = url; a.download = file.name;
    a.click();
  } catch (e) { if (e.name !== "AbortError") toast("Couldn't save that photo", { kind: "error" }); }
}

async function pickPhoto(file) {
  if (!file) return;
  clearPhoto();
  const mine = state.chat.photo = { busy: true };
  renderDraftPhoto();
  setSendReady();
  try {
    const p = await shrinkPhoto(file);
    if (state.chat.photo !== mine) return;   // removed or replaced meanwhile
    state.chat.photo = { ...p, url: URL.createObjectURL(p.blob) };
  } catch (e) {
    console.warn(e);
    if (state.chat.photo !== mine) return;
    state.chat.photo = null;
    toast("This device can't open that file as a photo. Try a JPEG or PNG.", { kind: "error" });
  }
  renderDraftPhoto();
  setSendReady();
}
function clearPhoto() {
  if (state.chat.photo && state.chat.photo.url) URL.revokeObjectURL(state.chat.photo.url);
  state.chat.photo = null;
  renderDraftPhoto();
  setSendReady();
}
function renderDraftPhoto() {
  const host = $("#draft-photo"), p = state.chat.photo;
  host.innerHTML = "";
  host.hidden = !p;
  if (!p) return;
  if (p.url) { const img = el("img", "draftcard__thumb"); img.src = p.url; img.alt = ""; host.appendChild(img); }
  host.append(el("span", "draftcard__mid", p.busy ? "Getting the photo ready" : "Photo ready to send"), iconBtn("close", "Don't send this photo", clearPhoto, 18));
}

const QUICK_REAX = ["👍", "❤️", "😂", "🎉", "👀", "🙏"];

async function toggleReax(id, emoji) {
  if (!(await ensureMember())) return;
  const has = state.chat.reax.some((r) => r.message_id === id && r.user_id === state.myUserId && r.emoji === emoji);
  if (has) state.chat.reax = state.chat.reax.filter((r) => !(r.message_id === id && r.user_id === state.myUserId && r.emoji === emoji));
  else state.chat.reax.push({ message_id: id, user_id: state.myUserId, emoji });
  renderChatLog();
  try {
    if (has) await removeReaction(state.myUserId, id, emoji);
    else await addReaction(state.myUserId, id, emoji);
  } catch (e) {
    console.warn(e);
    await reloadReax();
    renderChatLog();
  }
}

async function reloadReax() {
  const ids = state.chat.msgs.map((m) => m.id).filter((x) => !String(x).startsWith("temp-"));
  try { state.chat.reax = await fetchReactions(ids); } catch { /* ignore */ }
}

// first/last: where this message sits in a run from the same person.
function renderMsg(m, first, last) {
  const mine = m.user_id === state.myUserId;
  const name = m.display_name || state.members.get(m.user_id) || "Someone";
  const settled = !m._pending && !m._failed;
  const wrap = el("div", "msg" + (mine ? " msg--mine" : "") + (first ? " msg--first" : "") + (last ? " msg--last" : "") + (m._pending ? " msg--pending" : ""));
  wrap.dataset.id = m.id;
  if (!mine && last) wrap.appendChild(avatar(name, m.user_id));
  const col = el("div", "msg__col");
  wrap.appendChild(col);
  if (first && !mine) col.appendChild(el("span", "msg__name", name));

  const bubble = el("div", "bubble");
  if (m.deleted_at) {
    bubble.classList.add("bubble--gone");
    bubble.textContent = "Message removed";
    col.appendChild(bubble);
  } else {
    if (m.reply_to) {
      const q = quoteBox("button", findMsg(m.reply_to));
      q.type = "button";
      q.onclick = () => jumpToMsg(m.reply_to);
      col.appendChild(q);
    }
    if (m.photo_path) col.appendChild(photoBox(m));
    if (hasText(m)) { renderBody(bubble, m.body); col.appendChild(bubble); }
    if (m.attached_event_id) col.appendChild(attachedEventCard(m.attached_event_id, m.attached_occurrence_date));
    if (settled) {
      bubble.tabIndex = 0;
      bubble.setAttribute("aria-haspopup", "dialog");
      bubble.onclick = (e) => { if (!e.target.closest("a") && !String(getSelection())) openMsgActions(m); };
      bubble.onkeydown = (e) => { if (e.key === "Enter" && e.target === bubble) openMsgActions(m); };
      const list = reaxFor(m.id);
      if (list.length) col.appendChild(reaxRow(list, (e) => toggleReax(m.id, e), false));
    }
  }
  if (m._failed) col.appendChild(btn("msg__retry", "Didn't send. Tap to try again", () => retrySend(m)));
  else if (last) col.appendChild(el("span", "msg__time", m._pending ? "Sending" : formatTime(new Date(m.created_at)) + (m.edited_at ? " · edited" : "")));
  return wrap;
}
// Apply a change made to a message, wherever it's shown.
function markGone(id, row) {
  for (const m of [state.chat.msgs.find((x) => x.id === id), state.chat.quoted.get(id)]) {
    if (!m) continue;
    if (row.deleted_at && m.photo_path) { dropPhoto(m.photo_path); m.photo_path = null; }
    m.body = row.body; m.deleted_at = row.deleted_at;
    if ("edited_at" in row) m.edited_at = row.edited_at;
  }
  if (state.chat.replyTo && state.chat.replyTo.id === id && row.deleted_at) clearReply();
}
function openMsgActions(m) {
  const mine = m.user_id === state.myUserId;
  const items = [{ label: "Reply", icon: "reply", onPick: () => startReply(m) }];
  if (hasText(m)) items.push({ label: "Copy text", icon: "copy", onPick: async () => {
    try { await navigator.clipboard.writeText(m.body); toast("Copied"); } catch { toast("Couldn't copy on this device", { kind: "error" }); }
  } });
  if (m.photo_path) items.push({ label: "Save photo", icon: "download", onPick: () => savePhoto(m) });
  if (mine || state.isAdmin) items.push({ label: "Delete message", icon: "trash", danger: true, onPick: async () => {
    if (!(await confirmSheet({ title: "Delete this message?", body: "It's removed for everyone.", confirm: "Delete", danger: true }))) return;
    try {
      await removeMessage(m.id, m.photo_path);
      markGone(m.id, { body: "[removed]", deleted_at: new Date().toISOString() });
      renderChatLog();
    }
    catch (e) { oops(e); }
  } });
  actionSheet({
    title: mine ? "Your message" : m.display_name || state.members.get(m.user_id) || "Message",
    top: (close) => reaxPicker(reaxFor(m.id), (e) => { close(); toggleReax(m.id, e); }),
    items,
  });
}

const onChatTab = () => state.activeTab === "chat" && !$("#view-chat").hidden;

function unreadCount() {
  const cut = state.chat.lastReadAt ? new Date(state.chat.lastReadAt).getTime() : 0;
  return state.chat.msgs.filter(
    (m) => m.user_id !== state.myUserId && !String(m.id).startsWith("temp-") &&
      new Date(m.created_at).getTime() > cut
  ).length;
}

function updateUnread() {
  const n = unreadCount();
  $("#tab-chat-dot").hidden = n === 0;
  const badge = $("#chat-count");
  badge.hidden = n === 0;
  badge.textContent = n > 99 ? "99+" : String(n);
  // The number on the installed app's icon, where the phone supports it.
  try { if (navigator.setAppBadge) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {}); } catch { /* ignore */ }
}

async function markReadNow() {
  const last = state.chat.msgs.filter((m) => !String(m.id).startsWith("temp-")).slice(-1)[0];
  state.chat.lastReadAt = last ? last.created_at : new Date().toISOString();
  updateUnread();
  if (state.myUserId) { try { await markRead(state.myUserId); } catch { /* ignore */ } }
}

const CHAT_PAGE = 150;
let readingBack = false;
// Reached the top of the chat: put the messages before it above, without moving
// what's on screen.
async function loadEarlier() {
  if (readingBack || !state.chat.more || !state.chat.loaded) return;
  readingBack = true;
  const log = $("#chat-log"), b = $(".chatlog__more");
  if (b) { b.disabled = true; b.textContent = "Loading"; }
  try {
    const page = await fetchMessages(CHAT_PAGE, state.chat.msgs[0].created_at);
    const have = new Set(state.chat.msgs.map((m) => m.id));
    const rows = page.filter((m) => !have.has(m.id));
    const reax = await fetchReactions(rows.map((m) => m.id)).catch(() => []);
    state.chat.more = page.length === CHAT_PAGE && rows.length > 0;
    for (const m of rows) if (state.chat.seen) state.chat.seen.add(m.id);
    state.chat.msgs = [...rows, ...state.chat.msgs];
    state.chat.reax.push(...reax);
    const fromEnd = log.scrollHeight - log.scrollTop;
    renderChatLog();
    log.scrollTop = log.scrollHeight - fromEnd;
    loadQuoted();
  } catch (e) {
    if (b) { b.disabled = false; b.textContent = "Couldn't load. Tap to try again"; }
    console.warn(e);
  } finally { readingBack = false; }
}

async function loadChat() {
  try {
    const [msgs, me] = await Promise.all([fetchMessages(CHAT_PAGE), fetchMe(state.myUserId)]);
    // Keep earlier pages already read back to, unless so much was said meanwhile
    // that the two no longer meet.
    const ids = new Set(msgs.map((m) => m.id));
    const had = state.chat.msgs;
    const earlier = had.some((m) => ids.has(m.id)) ? had.filter((m) => !ids.has(m.id) && m.created_at < msgs[0].created_at && !m._pending && !m._failed) : [];
    if (!earlier.length) state.chat.more = msgs.length === CHAT_PAGE;
    // Keep anything still sending or failed; the server doesn't have it.
    state.chat.msgs = [...earlier, ...msgs, ...had.filter((m) => m._pending || m._failed)];
    state.chat.loaded = true;
    if (me) { state.chat.muted = !!me.chat_muted; state.chat.lastReadAt = me.last_read_at; }
    await reloadReax();
    loadQuoted();
  } catch (e) {
    console.warn("chat load failed", e);
    if (!state.chat.loaded && onChatTab()) {
      const log = $("#chat-log");
      log.innerHTML = "";
      const box = emptyState("chat", "Couldn't load the chat", "Check your connection and try again.");
      box.appendChild(btn("btn", "Try again", () => enterChat()));
      log.appendChild(box);
      return;
    }
  }
  renderChatLog();
  updateUnread();
}

function startChatRealtime() {
  if (state.chat.unsub || !state.myUserId) return;
  state.chat.unsub = subscribeMessages({
    onInsert: async (row) => {
      if (!state.members.has(row.user_id)) {
        try { state.members = await fetchMembers(); } catch { /* ignore */ }
      }
      row.display_name = state.members.get(row.user_id) || null;
      mergeMsg(row);
      loadQuoted();
      if (onChatTab()) { renderChatLog(); markReadNow(); }
      else { updateUnread(); }
    },
    onUpdate: (row) => {
      markGone(row.id, row);
      if (onChatTab()) renderChatLog();
    },
    onReactionAdd: async (r) => {
      if (state.chat.reax.some((x) => x.message_id === r.message_id && x.user_id === r.user_id && x.emoji === r.emoji)) return;
      if (!state.members.has(r.user_id)) { try { state.members = await fetchMembers(); } catch { /* ignore */ } }
      state.chat.reax.push({ message_id: r.message_id, user_id: r.user_id, emoji: r.emoji });
      if (onChatTab()) renderChatLog();
    },
    onReactionDel: (r) => {
      state.chat.reax = state.chat.reax.filter((x) => !(x.message_id === r.message_id && x.user_id === r.user_id && x.emoji === r.emoji));
      if (onChatTab()) renderChatLog();
    },
  });
}

// Cheap unread probe for first paint, before the full history loads.
async function probeUnread() {
  if (!state.myUserId) return;
  try {
    const [{ data: newest }, me] = await Promise.all([
      supabase.from("messages").select("created_at, user_id").order("created_at", { ascending: false }).limit(1),
      fetchMe(state.myUserId),
    ]);
    if (me) { state.chat.muted = !!me.chat_muted; state.chat.lastReadAt = me.last_read_at; }
    const n = newest && newest[0];
    if (n && n.user_id !== state.myUserId && (!state.chat.lastReadAt || n.created_at > state.chat.lastReadAt)) {
      $("#tab-chat-dot").hidden = false;
      $("#chat-count").hidden = false;
      $("#chat-count").textContent = "•";
    }
  } catch { /* ignore */ }
}

function enterChat() {
  $("#chat-incount").textContent = state.members.size ? plural(state.members.size, "person", "people") : " ";
  refreshMuteBtn();
  renderChatLog(true);
  if (!state.ready) return;   // init() opens the tab again once it can load
  startChatRealtime();
  if (state.chat.loaded) markReadNow();
  else loadChat().then(() => { refreshMuteBtn(); if (onChatTab() && state.chat.loaded) { renderChatLog(true); markReadNow(); } });
  // On a phone this would throw the keyboard over the messages.
  if (isDesktop()) setTimeout(() => $("#chat-input").focus(), 60);
}

function refreshMuteBtn() {
  const b = $("#chat-mute");
  const off = state.chat.muted || !state.pushOn;
  const label = off ? "Turn on chat notifications" : "Mute chat notifications";
  b.innerHTML = "";
  b.appendChild(icon(off ? "bellOff" : "bell"));
  b.setAttribute("aria-label", label);
  b.title = label;
  b.onclick = () => (state.pushOn ? setChatMuted(!state.chat.muted) : openMe());
}
async function setChatMuted(next) {
  state.chat.muted = next;
  refreshMuteBtn();
  refreshMe();
  toast(next ? "Chat is muted" : "Chat notifications are on");
  if (state.myUserId && state.members.has(state.myUserId)) {
    try { await setMuted(state.myUserId, next); } catch (e) { console.warn(e); }
  }
}

// ---- send ----
async function sendChat() {
  const input = $("#chat-input");
  const c = state.chat;
  if (!sendReady()) return;
  if (!(await ensureMember())) { toast("Add your name so the group knows who's talking."); return; }
  if (!sendReady()) return;   // changed while the name was being asked for
  const body = input.value.trim() || PHOTO_BODY;
  const { attach, replyTo, photo } = c;
  const extra = {};
  if (replyTo) extra.reply_to = replyTo.id;
  if (photo) {
    Object.assign(extra, { photo_path: newPhotoPath(state.myUserId), photo_w: photo.w, photo_h: photo.h });
    holdPhoto(extra.photo_path, photo.blob);
  }
  input.value = "";
  input.style.height = "";
  clearAttach();
  clearReply();
  clearPhoto();
  const temp = {
    id: `temp-${Date.now()}`, body, created_at: new Date().toISOString(),
    user_id: state.myUserId, display_name: state.members.get(state.myUserId) || "You",
    attached_event_id: attach ? attach.eventId : null,
    attached_occurrence_date: attach ? attach.occurrenceDate : null,
    ...extra,
    _pending: true, _attach: attach, _extra: extra, _blob: photo ? photo.blob : null,
  };
  c.msgs.push(temp);
  renderChatLog(true);
  await deliver(temp);
}

async function deliver(m) {
  try {
    if (m._blob) {
      try { await uploadPhoto(m.photo_path, m._blob); }
      catch (e) {
        toast("The photo didn't upload. If this keeps happening, the group's photo space may be full.", { kind: "error" });
        throw e;
      }
      m._blob = null;
    }
    const saved = await sendMessage(state.myUserId, m.body, m._attach, m._extra);
    Object.assign(m, saved, { _pending: false, _failed: false });
    mergeMsg({ ...saved, display_name: state.members.get(state.myUserId) || null });
    renderChatLog();
    markReadNow();
  } catch (e) {
    m._pending = false; m._failed = true;
    renderChatLog();
    console.warn(e);
  }
}

function retrySend(m) {
  m._failed = false; m._pending = true;
  renderChatLog();
  return deliver(m);
}

function sendReady() {
  const p = state.chat.photo;
  return p ? !p.busy : !!$("#chat-input").value.trim();
}
function setSendReady() {
  $("#chat-send").disabled = !sendReady();
}

// ---- attached-event card ----
function occForAttach(eventId, occDate) {
  const ev = state.events.find((e) => e.id === eventId);
  if (!ev) return null;
  const d = occDate || ymd(new Date(ev.starts_at));
  const occ = occurrenceOn(ev, d);
  if (occ) return occ;
  if (ev.exceptions.some((x) => x.occurrence_date === d && x.status === "cancelled")) return null;
  // The series has since moved off that day: show it as it was when shared.
  const first = new Date(ev.starts_at);
  const start = fieldsToInstant(d, ev.all_day ? "00:00" : hhmm(first));
  return {
    event: ev, start, end: ev.ends_at ? new Date(+start + (new Date(ev.ends_at) - first)) : null, date: d, day: d,
    recurring: false, change: null, title: ev.title, location: ev.location || "", address: ev.address || "", note: ev.description || "",
  };
}

function attachedEventCard(eventId, occDate) {
  const occ = occForAttach(eventId, occDate);
  if (!occ) { const gone = el("div", "evcard"); gone.appendChild(el("span", "muted", "This event was removed")); return gone; }
  const card = occRow(occ, "evcard", (e) => { e.stopPropagation(); openEvent(occ); });
  card.appendChild(icon("right", 18));
  return card;
}

// ---- attach picker ----
function upcomingOccurrences(limit, days = 120) {
  const from = fieldsToInstant(state.todayStr, "00:00");
  const to = new Date(from.getTime() + days * 86400000);
  const list = expandAll(state.events, from, to)
    .filter((o) => o.day >= state.todayStr)
    .sort((a, b) => a.start - b.start);
  return limit ? list.slice(0, limit) : list;
}

function openAttachPicker() {
  renderAttachList();
  openSheet($("#attach-sheet"));
}

function renderAttachList() {
  const host = $("#attach-list");
  host.innerHTML = "";
  const all = upcomingOccurrences(40, 400);
  if (!all.length) { host.appendChild(emptyState("calendar", "Nothing coming up", "Add an event to the calendar and you can share it here.")); return; }
  const box = el("div", "card agenda");
  for (const occ of all) {
    const picked = state.chat.attach && state.chat.attach.eventId === occ.event.id && state.chat.attach.occurrenceDate === occ.date;
    const row = occRow(occ, undefined, () => pickAttach(occ));
    if (picked) { const c = icon("check", 20); c.classList.add("agenda__in"); row.appendChild(c); } else row.appendChild(el("span", "agenda__dot"));
    box.appendChild(row);
  }
  host.appendChild(box);
}

function pickAttach(occ) {
  state.chat.attach = { eventId: occ.event.id, occurrenceDate: occ.date };
  renderDraftCard();
  closeSheet($("#attach-sheet")).then(() => $("#chat-input").focus());
}
function clearAttach() {
  state.chat.attach = null;
  renderDraftCard();
}
function renderDraftCard() {
  const host = $("#draft-card");
  host.innerHTML = "";
  host.hidden = !state.chat.attach;
  if (!state.chat.attach) return;
  const occ = occForAttach(state.chat.attach.eventId, state.chat.attach.occurrenceDate);
  if (!occ) { clearAttach(); return; }
  const row = occRow(occ, "");
  while (row.firstChild) host.appendChild(row.firstChild);
  host.appendChild(iconBtn("close", "Don't attach this event", clearAttach, 18));
}

// ---------- tab routing (mobile) / chat panel (desktop) ----------
function setTab(name) {
  const again = state.activeTab === name;
  state.activeTab = name;
  try { localStorage.setItem(TAB_KEY, name); } catch { /* ignore */ }

  for (const t of ["calendar", "chat", "reading"]) {
    if (t === name) $(`#tab-${t}`).setAttribute("aria-current", "page"); else $(`#tab-${t}`).removeAttribute("aria-current");
  }
  $("#btn-chat").setAttribute("aria-pressed", name === "chat" ? "true" : "false");
  $("#btn-reading").setAttribute("aria-pressed", name === "reading" ? "true" : "false");

  if (isDesktop()) {
    // Chat and Reading are slide-in panels over the calendar on desktop.
    $("#view-calendar").hidden = false;
    for (const [tab, view, enter] of [["chat", "#view-chat", enterChat], ["reading", "#view-reading", enterReading]]) {
      const v = $(view);
      if (name === tab) {
        v.hidden = false;
        void v.offsetWidth;
        v.classList.add("is-open");
        enter();
      } else {
        v.classList.remove("is-open");
        setTimeout(() => { if (isDesktop() && state.activeTab !== tab) v.hidden = true; }, 280);
      }
    }
    return;
  }

  for (const t of ["calendar", "chat", "reading"]) {
    const v = $(`#view-${t}`);
    v.hidden = t !== name;
    if (t === name && !again) replay(v, "is-entering");
  }
  if (name === "chat") enterChat();
  if (name === "reading") enterReading();
}
// Tapping the tab you're already on takes you back to its starting point.
function tapTab(name) {
  haptic(5);
  if (state.activeTab !== name) { setTab(name); return; }
  if (name === "calendar") { goToday(); $("#cal-scroll").scrollTo({ top: 0, behavior: SMOOTH }); }
  if (name === "chat") $("#chat-log").scrollTo({ top: $("#chat-log").scrollHeight, behavior: SMOOTH });
  if (name === "reading") {
    state.reading.sub = "today"; state.reading.date = state.todayStr;
    renderReading();
    $("#reading-scroll").scrollTo({ top: 0, behavior: SMOOTH });
  }
}

const EMOJI_LIST = "😀 😁 😂 🤣 🙂 😊 😍 😘 😎 🤔 😴 😇 🙃 😅 😭 😢 😮 😡 😳 🥳 🥺 👍 👎 👏 🙌 🙏 💪 🤝 👀 🔥 ✨ ⭐ 💯 ✅ ❌ ❤️ 🧡 💛 💚 💙 💜 🖤 🎉 🎂 ☕ 🍕 🍺 🏈 📅 ⏰".split(" ");

function insertAtCursor(input, text) {
  const s = input.selectionStart ?? input.value.length;
  const e = input.selectionEnd ?? input.value.length;
  input.value = input.value.slice(0, s) + text + input.value.slice(e);
  input.selectionStart = input.selectionEnd = s + text.length;
  input.focus();
  input.dispatchEvent(new Event("input"));
}

function toggleEmojiPop() {
  const pop = $("#emoji-pop");
  if (!pop.hidden) { pop.hidden = true; return; }
  if (!pop.childElementCount) {
    for (const e of EMOJI_LIST) {
      const b = el("button", null, e);
      b.type = "button";
      b.onclick = () => { insertAtCursor($("#chat-input"), e); pop.hidden = true; };
      pop.appendChild(b);
    }
  }
  pop.hidden = false;
}

// ---------- composer (Screen 4 / mobile Add) ----------
function parseRRule(rrule) {
  const out = { freq: "", interval: 1 };
  if (!rrule) return out;
  for (const part of rrule.split(";")) {
    const [k, v] = part.split("=");
    if (k === "FREQ") out.freq = v;
    if (k === "INTERVAL") out.interval = parseInt(v, 10) || 1;
  }
  return out;
}

function renderCategoryPills(selectedId) {
  const wrap = $("#f-category-pills");
  const x = wrap.scrollLeft;
  wrap.innerHTML = "";
  for (const e of [...state.categories, { id: "", name: "No category" }]) {
    const on = (selectedId || "") === e.id;
    const b = setCat(btn("pill", e.name, () => { $("#f-category").value = e.id; renderCategoryPills(e.id); }), e.id);
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", on ? "true" : "false");
    wrap.appendChild(b);
  }
  wrap.scrollLeft = x;
}

function remindValue(reminders) {
  const first = reminders && reminders[0];
  const m = first && (first.offset_minutes ?? first);
  return ["15", "60", "1440", "2880"].includes(String(m)) ? String(m) : (m ? "1440" : "");
}

// New-event entry point: make sure there's a member (name) first so the event
// is attributable and the created_by FK is satisfied.
async function startNewEvent(prefillDate, seed) {
  if (!(await ensureMember())) return;
  openComposer("new", seed || null, prefillDate || state.selectedDate);
}

// Repeating events: change this date, or all of them?
function editOccurrence(occ) {
  if (!occ.recurring) { openComposer("edit", occ.event); return; }
  actionSheet({ title: "What do you want to change?", items: [
    { label: "Just this date", note: fmtDate(occ.day, { weekday: "long", month: "long", day: "numeric" }), icon: "calendar", onPick: () => openComposer("one", occ.event, null, occ) },
    { label: "Every date", note: "The whole repeating event", icon: "repeat", onPick: () => openComposer("edit", occ.event) },
  ] });
}

// mode: "new", "edit", or "one" for a single date (occ) of a repeating event.
function openComposer(mode, ev, prefillDate, occ) {
  state.composer = { open: true, mode, eventId: ev && ev.id ? ev.id : null, occ };
  $("#composer-kicker").textContent = { edit: "Edit event", one: "Edit this date", new: "New event" }[mode];
  $$("#composer .whole-only").forEach((n) => (n.hidden = mode === "one"));
  $("#composer-note").hidden = mode !== "one";
  $("#btn-reset-date").hidden = !(occ && occ.change);
  $("#form-msg").textContent = "";
  $("#btn-delete-event").hidden = mode !== "edit";

  const start = ev && ev.starts_at ? new Date(ev.starts_at) : null;
  $("#f-title").value = ev ? ev.title || "" : "";
  $("#f-category").value = ev && ev.category_id ? ev.category_id : "";
  renderCategoryPills($("#f-category").value);
  $("#f-allday").checked = ev ? !!ev.all_day : false;
  $("#f-date").value = start ? ymd(start) : (prefillDate || state.selectedDate || ymd(new Date()));
  $("#f-start").value = start && !ev.all_day ? hhmm(start) : "18:00";
  $("#f-end").value = ev && ev.ends_at && !ev.all_day ? hhmm(new Date(ev.ends_at)) : "";
  $("#f-location").value = ev ? ev.location || "" : "";
  $("#f-address").value = ev ? ev.address || "" : "";
  $("#f-desc").value = ev ? ev.description || "" : "";
  $("#f-photo").value = ev ? ev.photo_url || "" : "";
  const rr = parseRRule(ev ? ev.rrule : null);
  $("#f-freq").value = rr.freq;
  $("#f-interval").value = rr.interval;
  $("#f-until").value = ev && ev.recurrence_end ? ev.recurrence_end : "";
  // The picker holds one reminder; offer to keep several rather than drop them.
  $("#f-remind").querySelector('[value="keep"]')?.remove();
  state.composer.keepReminders = null;
  const offsets = ((ev && ev.reminders) || []).map((r) => r.offset_minutes);
  if (offsets.length > 1 || (offsets.length === 1 && remindValue(ev.reminders) !== String(offsets[0]))) {
    const keep = el("option", null, offsets.map(minutesToText).join(" and "));
    keep.value = "keep";
    $("#f-remind").prepend(keep);
    state.composer.keepReminders = offsets;
  }
  $("#f-remind").value = state.composer.keepReminders ? "keep" : ev ? remindValue(ev.reminders) : "1440";
  $("#f-rsvp").checked = ev ? ev.asks_rsvp !== false : true;
  $("#f-bring").checked = ev ? !!ev.collects_bring_list : false;
  $("#f-signup").checked = ev ? !!ev.signup_label : false;
  $("#f-signup-label").value = ev && ev.signup_label ? ev.signup_label : "";
  $("#f-signup-slots").value = ev && ev.signup_slots ? ev.signup_slots : 2;
  if (occ) {
    $("#composer-note").textContent = `Only ${fmtDate(occ.date, { weekday: "long", month: "long", day: "numeric" })} changes. Its RSVPs and sign-ups stay with it.`;
    $("#f-title").value = occ.title;
    $("#f-date").value = occ.day;
    if (!ev.all_day) {
      $("#f-start").value = hhmm(occ.start);
      $("#f-end").value = occ.end ? hhmm(occ.end) : "";
    }
    $("#f-location").value = occ.location;
    $("#f-address").value = occ.address;
    $("#f-desc").value = occ.note;
    $("#f-freq").value = "";   // hides the repeat fields; saving one date never reads it
  }
  renderChangedDates(mode === "edit" ? ev : null);
  // Hidden until 22_place_address.sql has run.
  state.composer.hasAddress = !state.events.length || "address" in state.events[0];
  $("#f-address-field").hidden = !state.composer.hasAddress;
  state.composer.place = { name: $("#f-location").value, address: $("#f-address").value };
  state.composer.places = knownPlaces(state.events);
  renderPlaces();
  syncComposerDisabled();
  state.composer.initial = composerValues();

  const dlg = $("#composer");
  dlg._onRequestClose = () => closeComposer(false);
  openSheet(dlg);
  dlg.querySelector(".sheet__body").scrollTop = 0;
  if (mode === "new") $("#f-title").focus();
}

// Places used before that match what's typed; picking one fills in its address.
function renderPlaces() {
  const host = $("#f-places");
  const typed = $("#f-location").value.trim().toLowerCase();
  const list = state.composer.places.filter((p) => p.name.toLowerCase() !== typed && p.name.toLowerCase().includes(typed)).slice(0, 6);
  host.innerHTML = "";
  host.hidden = !list.length;
  for (const p of list) {
    host.appendChild(btn("chip-pill", p.name, () => {
      $("#f-location").value = p.name;
      $("#f-address").value = p.address;
      state.composer.place = p;
      renderPlaces();
    }, "pin"));
  }
  host.scrollLeft = 0;
}
// A filled-in address belongs to its place: change the place and it goes, so
// nobody is sent to the old one. An address typed by hand is left alone.
function placeTyped() {
  const c = state.composer, now = $("#f-location").value.trim().toLowerCase();
  if ($("#f-address").value === c.place.address) {
    const same = (p) => p.name.trim().toLowerCase() === now;
    c.was ??= c.place;
    c.place = (same(c.was) && c.was) || c.places.find(same) || { name: now, address: "" };
    $("#f-address").value = c.place.address;
  }
  renderPlaces();
}

// Editing the whole series: upcoming dates that differ from it, each with a way back.
function renderChangedDates(ev) {
  const host = $("#f-changes");
  host.innerHTML = "";
  const rows = ((ev && ev.rrule && ev.exceptions) || [])
    .filter((x) => x.occurrence_date >= state.todayStr && usualTimeOn(ev, x.occurrence_date))
    .sort((a, b) => a.occurrence_date.localeCompare(b.occurrence_date));
  if (!rows.length) return;
  const box = el("div", "group");
  for (const x of rows) {
    const line = el("div", "line");
    const md = { weekday: "short", month: "short", day: "numeric" };
    const at = x.override_starts_at && new Date(x.override_starts_at);
    const what = x.status === "cancelled" ? "Skipped"
      : at && ymd(at) !== x.occurrence_date ? `Moved to ${fmtDate(ymd(at), md)}` : at && !ev.all_day ? `Starts at ${shortTime(at)}` : "Changed";
    const label = el("span", null, fmtDate(x.occurrence_date, md));
    label.appendChild(el("small", null, what));
    line.append(label, btn("btn btn--small", "Put back", async () => {
      try {
        await resetOccurrence(ev.id, x.occurrence_date);
        await loadData();
        renderChangedDates(state.events.find((e) => e.id === ev.id));
        toast(`${fmtDate(x.occurrence_date, md)} is back to normal`, { kind: "ok" });
      } catch (e) { oops(e); }
    }));
    box.appendChild(line);
  }
  host.append(el("h3", "sect", "Dates that differ"), box);
}
// Undo a change or skip: occ is how the date was before it.
async function restoreDate(occ) {
  try {
    if (!occ.change) await resetOccurrence(occ.event.id, occ.date);
    else {
      const { id, event_id, occurrence_date, ...was } = occ.change;
      await changeOccurrence(event_id, occurrence_date, was);
    }
    await loadData();
  } catch (e) { oops(e); }
}

// Everything typed so far, to tell whether closing would lose anything.
const composerValues = () => JSON.stringify([...$("#form-event").elements].filter((i) => i.type !== "button").map((i) => (i.type === "checkbox" ? i.checked : i.value)));
function composerDirty() {
  return composerValues() !== state.composer.initial;
}
async function closeComposer(force) {
  if (!force && composerDirty()) {
    const edit = state.composer.mode !== "new";
    const ok = await confirmSheet({
      title: edit ? "Discard your changes?" : "Discard this event?",
      body: "What you typed won't be saved.", confirm: "Discard", cancel: "Keep editing", danger: true,
    });
    if (!ok) return;
  }
  state.composer.open = false;
  await closeSheet($("#composer"));
}
function syncComposerDisabled() {
  const allday = $("#f-allday").checked;
  $$("#composer .time-only").forEach((n) => (n.hidden = allday));
  const freq = $("#f-freq").value;
  $$("#composer .repeat-only").forEach((n) => (n.hidden = !freq));
  $("#f-interval-label").textContent = { DAILY: "Every how many days", WEEKLY: "Every how many weeks", MONTHLY: "Every how many months" }[freq] || "Every";
  $$("#composer .signup-only").forEach((n) => (n.hidden = !$("#f-signup").checked));
}

async function saveComposer() {
  const msg = $("#form-msg");
  const fail = (t) => { msg.textContent = t; msg.scrollIntoView({ block: "center", behavior: SMOOTH }); };
  const title = $("#f-title").value.trim();
  const date = $("#f-date").value;
  if (!title || !date) { fail(title ? "Pick a date." : "Give it a title first."); return; }
  if (state.composer.mode === "new" && !(await ensureMember())) {
    fail("Add your name first so the group knows who added this.");
    return;
  }
  const allday = $("#f-allday").checked;
  const one = state.composer.mode === "one" ? state.composer.occ : null;

  let starts_at, ends_at = null;
  if (allday) {
    starts_at = fieldsToInstant(date, "00:00").toISOString();
  } else {
    const st = $("#f-start").value || "18:00";
    starts_at = fieldsToInstant(date, st).toISOString();
    const en = $("#f-end").value;
    if (en) {
      let end = fieldsToInstant(date, en);
      if (end <= new Date(starts_at)) end = new Date(end.getTime() + 86400000);
      // 10 PM to 1 AM runs past midnight; 8 PM to 7 PM is a slip.
      if (end - new Date(starts_at) > 12 * 3600000 && en <= st) { fail("The end time is before the start time."); return; }
      ends_at = end.toISOString();
    }
  }
  if (one) { await saveOneDate(one, { title, date, starts_at, ends_at }, fail); return; }
  const remind = $("#f-remind").value;
  const payload = {
    title,
    description: $("#f-desc").value.trim() || null,
    location: $("#f-location").value.trim() || null,
    ...(state.composer.hasAddress && { address: $("#f-address").value.trim() || null }),
    photo_url: $("#f-photo").value.trim() || null,
    category_id: $("#f-category").value || null,
    starts_at, ends_at, all_day: allday,
    asks_rsvp: $("#f-rsvp").checked,
    collects_bring_list: $("#f-bring").checked,
    signup_label: $("#f-signup").checked ? ($("#f-signup-label").value.trim() || "Snack") : null,
    signup_slots: Math.max(1, Number($("#f-signup-slots").value) || 2),
    rrule: buildRRule({ freq: $("#f-freq").value, interval: $("#f-interval").value }),
    recurrence_end: $("#f-freq").value && $("#f-until").value ? $("#f-until").value : null,
    reminders: remind === "keep" ? state.composer.keepReminders : remind ? [Number(remind)] : [],
    created_by: state.myUserId,   // stripped on update by saveEvent()
  };

  $("#btn-save-event").disabled = true;
  try {
    const dropped = await saveEvent(payload, state.composer.eventId);
    closeComposer(true);
    // Land on the event, wherever in the year it is.
    const [y, m] = date.split("-").map(Number);
    state.visible = { year: y, month: m };
    state.selectedDate = date;
    await loadData();
    toast(state.composer.mode === "edit" ? "Changes saved" : "Added to the calendar", { kind: "ok" });
    if (payload.signup_label && dropped.includes("signup_label")) {
      toast("Event saved, but the sign-up sheet isn't set up on the server yet, so it wasn't turned on.", { kind: "error", ms: 7000 });
    }
  } catch (e) { fail(friendly(e)); }
  finally { $("#btn-save-event").disabled = false; }
}

// Keeps only what differs from the series, so later edits to the series still
// reach everything that wasn't changed here.
async function saveOneDate(occ, { title, date, starts_at, ends_at }, fail) {
  const ev = occ.event;
  const usual = usualTimeOn(ev, occ.date);
  if (!usual) { fail("This event no longer happens on that date. Close this and open it again."); return; }
  const usualEnd = ev.ends_at && !ev.all_day ? +usual + (new Date(ev.ends_at) - new Date(ev.starts_at)) : 0;
  const sameTime = +new Date(starts_at) === +usual && (ends_at ? +new Date(ends_at) : 0) === usualEnd;
  const differs = (sel, whole) => { const v = $(sel).value.trim(); return v === (whole || "").trim() ? null : v; };
  const change = {
    status: "modified",
    override_title: title === ev.title ? null : title,
    override_location: differs("#f-location", ev.location),
    ...(state.composer.hasAddress && { override_address: differs("#f-address", ev.address) }),
    override_description: differs("#f-desc", ev.description),
    override_starts_at: sameTime ? null : starts_at,
    override_ends_at: sameTime ? null : ends_at,
  };
  // Another place always carries its own address, even an empty one.
  if (state.composer.hasAddress && change.override_location !== null) change.override_address = $("#f-address").value.trim();
  const same = sameTime && Object.values(change).every((v) => v === null || v === "modified");
  $("#btn-save-event").disabled = true;
  try {
    if (!same) await changeOccurrence(ev.id, occ.date, change);
    else if (occ.change) await resetOccurrence(ev.id, occ.date);
    closeComposer(true);
    const [y, m] = date.split("-").map(Number);
    state.visible = { year: y, month: m };
    state.selectedDate = date;
    state.focusedKey = occKey(occ);
    await loadData();
    toast("Changed this date only", { action: "Undo", onAction: () => restoreDate(occ) });
  } catch (e) { fail(friendly(e)); }
  finally { $("#btn-save-event").disabled = false; }
}

// ---------- categories ----------
function openCategories() {
  const wrap = $("#category-list");
  const draw = () => {
    wrap.innerHTML = "";
    for (const c of state.categories) {
      const row = el("div", "category-row");
      const color = el("input"); color.type = "color"; color.value = c.color; color.setAttribute("aria-label", `Color for ${c.name}`);
      const name = el("input"); name.type = "text"; name.value = c.name; name.maxLength = 60; name.setAttribute("aria-label", "Name");
      // Saves as you leave the field; there's no separate button to forget.
      const save = async () => {
        const nm = name.value.trim();
        if (!nm) { name.value = c.name; return; }
        try { await updateCategory(c.id, { name: nm, color: color.value }); await loadData(); toast("Category saved", { kind: "ok" }); }
        catch (e) { oops(e); }
      };
      color.onchange = save;
      name.onchange = save;
      row.append(color, name, iconBtn("trash", `Delete ${c.name}`, async () => {
        if (!(await confirmSheet({ title: `Delete “${c.name}”?`, body: "Its events stay on the calendar without a category.", confirm: "Delete", danger: true }))) return;
        try { await deleteCategory(c.id); await loadData(); draw(); }
        catch (e) { oops(e); }
      }, 20));
      wrap.appendChild(row);
    }
  };
  draw();
  $("#form-category").onsubmit = async (e) => {
    e.preventDefault();
    const name = $("#c-name").value.trim();
    if (!name) { $("#c-name").focus(); return; }
    try { await createCategory(name, $("#c-color").value); $("#c-name").value = ""; await loadData(); draw(); }
    catch (err) { oops(err); }
  };
  openSheet($("#dialog-categories"));
}

// ---------- this calendar in a phone's own calendar app ----------
function exportIcs() {
  const now = Date.now();
  const occ = expandAll(state.events, new Date(now - 90 * 86400000), new Date(now + 365 * 86400000));
  saveFile(toIcs(occ), "connection-group-calendar.ics");
  toast("Calendar file saved. Open it to add the events.");
}
const isApple = () => isIos() || /Macintosh/.test(navigator.userAgent);
async function openSubscribe(fresh = false) {
  const row = $("#lnk-subscribe"), again = $("#sub-new");
  row.disabled = again.disabled = true;
  try {
    const url = await calendarUrl(fresh);
    if (!(await calendarWorks(url))) throw new Error("The calendar link isn't working yet. Try again later.");
    $("#sub-apple").href = appleLink(url);
    $("#sub-google").href = googleLink(url);
    $("#sub-copy").onclick = async () => {
      try { await navigator.clipboard.writeText(url); toast("Link copied", { kind: "ok" }); }
      catch { askSheet({ title: "Copy this link", label: "Calendar link", value: url, confirm: "Done", maxLength: 500 }); }
    };
    // The one that fits this device comes first.
    const [first, second] = isApple() ? ["#sub-apple", "#sub-google"] : ["#sub-google", "#sub-apple"];
    $(first).classList.add("btn--primary");
    $(second).classList.remove("btn--primary");
    $("#sub-buttons").prepend($(first), $(second));
    $("#sub-android").hidden = !/Android/.test(navigator.userAgent);
    openSheet($("#dialog-subscribe"));
    if (fresh) toast("New link ready. Add the calendar again with it.", { kind: "ok" });
  } catch (e) {
    oops(/calendar_link/.test(e && e.message) ? new Error("The calendar link isn't set up yet.") : e);
  } finally { row.disabled = again.disabled = false; }
}

// ---------- auth ----------
async function refreshAuthUI() {
  const s = state.session;
  const signedIn = isEmailUser(s);
  $("#auth-signed-out").hidden = signedIn || state.linkSent;
  $("#auth-sent").hidden = signedIn || !state.linkSent;
  $("#auth-signed-in").hidden = !signedIn;
  $("#btn-manage-categories").hidden = $("#btn-manage-plans").hidden = $("#btn-help-device").hidden = !state.isAdmin;
  if (signedIn) {
    $("#auth-who").textContent = s.user.email;
    $("#auth-admin-note").textContent = state.isAdmin ? "" : "This email isn't on the admin list, so you can only change your own events.";
  }
  $$(".js-admin-label").forEach((b) => { b.textContent = state.isAdmin ? "Admin" : signedIn ? "Your sign-in" : "Admin sign in"; });
  document.body.classList.toggle("admin", state.isAdmin);
  await refreshInviteBox();
}
function openAdmin() {
  refreshReminderStatus();
  openSheet($("#dialog-auth"));
}
async function sendAdminLink() {
  const email = $("#auth-email").value.trim();
  const msg = $("#auth-msg");
  msg.textContent = "";
  if (!email || !$("#auth-email").checkValidity()) { msg.textContent = "Enter a full email address."; $("#auth-email").focus(); return; }
  const b = $("#btn-send-link");
  // The server only allows a couple of these an hour, so never send twice.
  if (b.disabled) return;
  b.disabled = true;
  b.textContent = "Sending";
  try {
    await sendMagicLink(email);
    state.linkSent = true;
    $("#auth-sent-to").textContent = email;
    await refreshAuthUI();
  } catch (e) {
    msg.textContent = /rate limit/i.test(e.message || "") ? "Too many sign-in emails were sent just now. Wait an hour, then try again." : friendly(e);
  } finally { b.disabled = false; b.textContent = "Email me a link"; }
}
async function computeIsAdmin() {
  if (!isEmailUser(state.session)) { state.isAdmin = false; return; }
  try {
    const { data, error } = await supabase.from("admins").select("email");
    if (error) { state.isAdmin = false; return; }
    const mine = state.session.user.email.toLowerCase();
    state.isAdmin = (data || []).some((r) => r.email.toLowerCase() === mine);
  } catch { state.isAdmin = false; }
}

// ---------- reminders (push) ----------
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isInstalled = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
async function setReminders(on) {
  try {
    if (on) { await pushSubscribe(); toast("Reminders are on for this device", { kind: "ok" }); }
    else { await pushUnsubscribe(); toast("Reminders are off for this device"); }
  } catch (e) { oops(e); }
  await refreshRemindersButton();
}
async function refreshRemindersButton() {
  const box = $("#me-push"), hint = $("#me-push-hint"), bells = $$(".js-reminders");
  const say = (t) => { hint.textContent = t; hint.hidden = !t; };
  if (!pushSupported()) {
    box.disabled = true;
    state.pushOn = false;
    refreshChatSwitch();
    const ios = isIos() && !isInstalled();
    say(ios ? "On iPhone, add the app to your Home Screen first" : "This browser can't show notifications");
    bells.forEach((b) => { b.hidden = !ios; b.onclick = openMe; });
    return;
  }
  const st = await pushStatus();
  const blocked = st.permission === "denied";
  box.checked = st.subscribed;
  box.disabled = blocked && !st.subscribed;
  state.pushOn = st.subscribed;
  refreshChatSwitch();
  say(blocked ? "Blocked. Allow notifications for this app in your device settings." : "");
  // The header bell is an invitation: once reminders are on it goes away.
  bells.forEach((b) => { b.hidden = st.subscribed || blocked; b.onclick = () => setReminders(true); });
}

// ---------- you + settings ----------
let installEvent = null;
function refreshMe() {
  const name = state.members.get(state.myUserId) || "";
  const face = (size) => {
    if (name) return avatar(name, state.myUserId, size);
    const a = el("span", "avatar avatar--none" + (size ? ` avatar--${size}` : ""));
    a.appendChild(icon("user", size === "l" ? 28 : 20));
    return a;
  };
  $$(".js-me").forEach((b) => b.replaceChildren(face("")));
  $("#me-avatar").replaceChildren(face("l"));
  $("#me-name").textContent = name || "Add your name";
  $("#me-sub").textContent = state.isAdmin ? "Admin" : name ? plural(state.members.size, "person", "people") + " in the group" : "So the group knows who you are";
  $("#me-edit").textContent = name ? "Edit name" : "Add name";
  refreshChatSwitch();
  $("#me-install").hidden = isInstalled() || !(installEvent || isIos());
  $("#me-tz").textContent = `All times are ${tzAbbrev()}`;
}
// Chat notifications need this device's reminders on first, so the switch only
// looks on when they would really arrive.
function refreshChatSwitch() {
  const on = state.pushOn;
  $("#me-chat").disabled = !on;
  $("#me-chat").checked = on && !state.chat.muted;
  $("#me-chat-hint").textContent = on ? "A notification for each new message" : "Turn on event reminders first";
  refreshMuteBtn();
}
// The same picker sits in the welcome and under your picture.
function drawThemePickers() {
  $$(".js-themes").forEach((host, n) => host.replaceChildren(...THEMES.map((t) => {
    const label = el("label", "theme"), input = el("input"), art = el("span", "theme__art");
    input.type = "radio"; input.name = `theme-${n}`; input.value = t.id;
    input.onchange = () => { chooseTheme(t.id); haptic(); markTheme(); };
    art.dataset.theme = t.id;   // the preview wears the theme it offers
    art.setAttribute("aria-hidden", "true");
    art.append(el("span", "theme__aa", "Aa"), el("span", "theme__bar"));
    label.append(input, art, el("span", "theme__name", t.name));
    return label;
  })));
  $$(".js-modes").forEach((host, n) => host.replaceChildren(...MODES.map((m) => {
    const label = el("label", "seg__tab mode", m.name), input = el("input");
    input.type = "radio"; input.name = `mode-${n}`; input.value = m.id;
    input.onchange = () => { chooseMode(m.id); haptic(); markTheme(); };
    label.prepend(input);
    return label;
  })));
  markTheme();
}
function markTheme() {
  const id = chosenTheme() || THEMES[0].id, mode = chosenMode();
  const theme = THEMES.find((t) => t.id === id);
  for (const i of $$(".js-themes input")) i.checked = i.value === id;
  for (const i of $$(".js-modes input")) { i.checked = i.value === mode; i.disabled = !!theme.alwaysDark; }
  for (const p of $$(".js-modenote")) p.textContent = theme.alwaysDark ? `${theme.name} is always dark` : "";
}
function openMe() {
  refreshMe();
  markTheme();
  refreshRemindersButton();
  openSheet($("#dialog-me"));
}
async function installApp() {
  if (installEvent) { installEvent.prompt(); installEvent = null; refreshMe(); return; }
  await confirmSheet({ title: "Add it to your Home Screen", body: "In Safari, tap the Share button, then “Add to Home Screen”. Open the app from there and you can turn on reminders.", confirm: "Got it", cancel: "Close" });
}

// ---------- misc ----------
function hhmm(d) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: GROUP_TIMEZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
}
function openDeepLinkedEvent() {
  const id = new URLSearchParams(location.search).get("event");
  if (!id) return;
  const ev = state.events.find((e) => e.id === id);
  if (!ev) return;
  // Reminders name the date. Without one, a series opens at its next occurrence.
  const want = new URLSearchParams(location.search).get("date");
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(want || "");
  const from = fieldsToInstant(state.todayStr, "00:00");
  const occ = valid && ev.rrule ? occurrenceOn(ev, want)
    : (ev.rrule && expandAll([ev], from, new Date(+from + 400 * 86400000))[0]) || occForAttach(ev.id, null);
  if (occ) openEvent(occ); else toast(`“${ev.title}” isn't on that day anymore.`);
}

// ---------- coming back to the app ----------
// An installed app can sit in the background for days, so catch up on return.
let lastRefresh = 0;
async function refreshOnReturn(onlyIfNewDay) {
  if (!lastRefresh || document.visibilityState !== "visible") return;
  const today = ymd(new Date());
  const old = state.todayStr;
  if (today === old && (onlyIfNewDay || Date.now() - lastRefresh < 60000)) return;
  lastRefresh = Date.now();
  if (today !== old) {
    state.todayStr = today;
    if (state.selectedDate === old) {
      state.selectedDate = today;
      const [y, m] = today.split("-").map(Number);
      state.visible = { year: y, month: m };
    }
    if (state.reading.date === old) state.reading.date = today;
  }
  if (navigator.serviceWorker) navigator.serviceWorker.getRegistration().then((reg) => reg && reg.update()).catch(() => {});
  // Another of this person's devices may have combined two people meanwhile.
  state.myUserId = (await personFor(state.session)) || state.myUserId;
  await loadData();
  if (state.activeTab === "reading") renderReading();
  if (state.chat.loaded) await loadChat(); else await probeUnread();
}

// ---------- one person, several devices ----------
async function addDevice() {
  if (!(await ensureMember())) return;
  try { showDeviceCode(await createLinkCode()); } catch (e) { oops(e); }
}
// person: set when an admin is making the code for somebody else.
function showDeviceCode(code, person) {
  $("#device-title").textContent = person ? `A code for ${person.display_name}` : "Add another device";
  $("#device-code").textContent = prettyCode(code);
  $("#device-expiry").textContent = person ? "Works once, for the next 24 hours" : "Works once, for the next 15 minutes";
  const steps = [
    `On ${person ? "their" : "the other"} device, open ${APP_URL.replace(/^https:\/\//, "")}`,
    "If it asks for a code, enter this one",
    "Otherwise tap the circle at the top right, then “Enter a code from another device”",
  ];
  // Safari and the installed app keep separate sign-ins on an iPhone.
  steps.push("On an iPhone, add it to the Home Screen first and do this from there");
  $("#device-steps").replaceChildren(...steps.map((t) => el("li", null, t)));
  $("#device-who").textContent = person ? person.display_name : "you";
  $("#device-copy").onclick = async () => {
    try { await navigator.clipboard.writeText(prettyCode(code)); toast("Code copied", { kind: "ok" }); }
    catch { toast("Couldn't copy. Type it in instead.", { kind: "error" }); }
  };
  openSheet($("#dialog-device"));
}
async function enterDeviceCode() {
  const code = await askSheet({
    title: "Enter your device code",
    body: "On a device where you already use the app, tap your picture, then “Add another device”. Enter the code it shows.",
    label: "Device code", placeholder: "GHJK-MNPQ", confirm: "Continue", maxLength: 20,
  });
  if (!code) return false;
  const problem = await linkThisDevice(code);
  if (problem) toast(problem, { kind: "error" });
  return false;   // on success the page is already reloading
}
// -> what went wrong, or "" if it linked (the page reloads) or was cancelled.
async function linkThisDevice(code, onLinked) {
  try {
    const look = await useLinkCode(code);
    if (look.status === "wait") return "Too many wrong codes just now. Try again in 10 minutes.";
    if (look.status === "same") return `This device is already ${look.name}.`;
    if (look.status !== "preview") return "That code isn't right, or it has expired. Make a new one and try again.";
    const sure = await confirmSheet({
      title: `Use this device as ${look.name}?`,
      body: look.moves
        ? `Everything you've done here as “${look.moves}” moves to “${look.name}”: RSVPs, chat, readings and events. This can't be undone.`
        : `You'll be “${look.name}” here, with the same RSVPs, chat and readings.`,
      confirm: look.moves ? "Combine" : "Yes, that's me",
    });
    if (!sure) return "";
    const res = await useLinkCode(code, true);
    if (res.status !== "ok") return "That code has just expired. Make a new one and try again.";
    if (onLinked) onLinked();
    reloadAs(`You're ${res.name} on this device now`);
    return "";
  } catch (e) { return friendly(e); }
}
// Everything on screen belongs to the person before, so start clean.
const SAY_KEY = "gc.say";
function reloadAs(message) {
  dropCache();
  try { sessionStorage.setItem(SAY_KEY, message); } catch { /* ignore */ }
  location.reload();
}
function sayAfterReload() {
  try {
    const m = sessionStorage.getItem(SAY_KEY);
    sessionStorage.removeItem(SAY_KEY);
    if (m) toast(m, { kind: "ok", ms: 5000 });
  } catch { /* ignore */ }
}
// An admin signing in where they already had a name: offer to be one person.
async function offerAdminLink() {
  if (!isEmailUser(state.session)) return;
  const offer = await adminLinkOffer().catch(() => null);
  if (!offer) return;
  const yes = await confirmSheet({
    title: `Are you ${offer.from}?`,
    body: offer.to
      ? `This device was already in use as “${offer.from}”, and your admin sign-in is “${offer.to}”. Combine them so the group sees one of you, as “${offer.to}”? This can't be undone.`
      : `This device was already in use as “${offer.from}”. If that's you, your admin sign-in will use the same name, RSVPs, chat and readings.`,
    confirm: offer.to ? "Combine" : "Yes, that's me", cancel: "No",
  });
  offer.asked();
  if (!yes) return;
  try {
    const res = await offer.join();
    if (res.status === "ok") reloadAs(`Your admin sign-in is ${res.name} now`);
    else toast("Couldn't combine them. Use a device code instead.", { kind: "error" });
  } catch (e) { oops(e); }
}
async function pickPersonToHelp() {
  let people;
  try { people = await fetchPeople(); } catch (e) { oops(e); return; }
  const day = (t) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: GROUP_TIMEZONE });
  actionSheet({
    title: "Who needs a new device?",
    // The dates tell two entries with the same name apart.
    items: people.map((p) => ({
      label: p.display_name, icon: "user",
      note: `Joined ${day(p.created_at)}` + (p.last_read_at ? `, last in chat ${day(p.last_read_at)}` : ""),
      onPick: async () => { try { showDeviceCode(await createLinkCode(p.user_id), p); } catch (e) { oops(e); } },
    })),
  });
}

// ---------- welcome ----------
// Once per device, right after joining: your name, a theme, then notifications. Anyone
// who joined before this existed and never gave a name sees it once too.
const WELCOME_KEY = "gc.welcome";   // "due" after joining, "done" once seen
function setWelcome(v) { try { localStorage.setItem(WELCOME_KEY, v); } catch { /* ignore */ } }
async function welcome() {
  let flag = null;
  try { flag = localStorage.getItem(WELCOME_KEY); } catch { return; }
  // Without the member list we can't tell a new person from a failed load.
  if (flag === "done" || !state.myUserId || !state.membersLoaded) return;
  const named = () => state.members.has(state.myUserId);
  if (flag !== "due" && named()) return;

  const dlg = $("#dialog-welcome");
  const needsInstall = isIos() && !isInstalled() && !pushSupported();
  const canOffer = async () => {
    if (!pushSupported() || Notification.permission !== "default") return false;
    // Don't hold the door if the service worker is slow to start.
    const st = await Promise.race([pushStatus(), new Promise((r) => setTimeout(r, 1500, null))]).catch(() => null);
    return !!st && !st.subscribed;
  };
  const show = (step) => {
    for (const s of ["name", "theme", "notify", "install"]) $(`#welcome-${s}`).hidden = s !== step;
    dlg.setAttribute("aria-labelledby", `welcome-${step}-title`);
    openSheet(dlg);
    dlg.scrollTop = 0;
  };
  // An iPhone's Home Screen app keeps its own settings and has its own welcome,
  // so there the theme waits for that one.
  const afterName = async () => { if (needsInstall || chosenTheme()) await after(); else show("theme"); };
  const after = async () => {
    if (needsInstall) { await fillInstallStep(named()); show("install"); }
    else if (await canOffer()) show("notify");
    else closeSheet(dlg);
  };

  const closed = new Promise((resolve) => dlg.addEventListener("close", resolve, { once: true }));
  $("#welcome-skip").onclick = afterName;
  $("#welcome-theme-go").onclick = after;
  $("#welcome-linked").onclick = enterDeviceCode;
  $("#welcome-later").onclick = $("#welcome-installed").onclick = () => closeSheet(dlg);
  $("#welcome-push").onclick = async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    await setReminders(true);
    b.disabled = false;
    closeSheet(dlg);
  };
  $("#welcome-name").onsubmit = async (e) => {
    e.preventDefault();
    const name = $("#welcome-input").value.trim(), msg = $("#welcome-msg"), go = $("#welcome-go");
    if (!name) { msg.textContent = "Type your name first, or skip for now."; return; }
    msg.textContent = "";
    go.disabled = true;
    try {
      const taken = await checkName(name);
      if (taken) { msg.textContent = `“${taken}” is already taken. If that's you, use the button below. If not, add your last name or initial.`; return; }
      await saveName(name);
      await afterName();
    } catch (err) { msg.textContent = friendly(err); }
    finally { go.disabled = false; }
  };
  if (!named()) show("name"); else await afterName();
  if (dlg.open) await closed;
  setWelcome("done");
}
// iPhones only allow notifications in the Home Screen app, which starts with its
// own sign-in. A device code there keeps this from becoming two people.
async function fillInstallStep(hasName) {
  let code = "";
  if (hasName) { try { code = prettyCode(await createLinkCode()); } catch (e) { console.warn(e); } }
  $("#welcome-code-box").hidden = !code;
  $("#welcome-code").textContent = code;
  $("#welcome-install-last").textContent = code ? "When it asks for a code, enter this one" : "Enter your invite code there";
  $("#welcome-copy").onclick = async () => {
    try { await navigator.clipboard.writeText(code); toast("Code copied", { kind: "ok" }); }
    catch { toast("Couldn't copy. Type it in instead.", { kind: "error" }); }
  };
}

// ---------- group invite code ----------
// Resolves once this session may read the group's data.
async function ensureGroupAccess() {
  const linkCode = takeCodeFromUrl();
  if (await hasGroupAccess()) return;
  dropCache();
  renderAll();
  const dlg = $("#dialog-join");
  let joined = false;
  await new Promise((resolve) => {
    const tryCode = async (code) => {
      const msg = $("#join-msg");
      msg.textContent = "";
      $("#btn-join").disabled = true;
      try {
        if (isLinkCode(code)) { msg.textContent = await linkThisDevice(code, () => setWelcome("due")); return; }
        const res = await joinGroup(code);
        if (res === "ok") { setWelcome("due"); joined = true; closeSheet(dlg); resolve(); return; }
        msg.textContent = res === "wait"
          ? "Too many wrong codes just now. Try again in 10 minutes."
          : "That code isn't right. Check it and try again.";
      } catch (e) { msg.textContent = friendly(e); }
      finally { $("#btn-join").disabled = false; }
    };
    // Browsers let a second Escape close a dialog regardless, so reopen it.
    dlg.addEventListener("close", () => { if (!joined) openSheet(dlg); });
    $("#form-join").addEventListener("submit", (e) => { e.preventDefault(); tryCode($("#join-code").value); });
    openSheet(dlg);
    if (linkCode) { $("#join-code").value = linkCode; tryCode(linkCode); }
  });
}
async function refreshInviteBox() {
  const code = state.isAdmin ? await fetchInviteCode() : null;
  $("#invite-box").hidden = !code;
  $("#invite-code").textContent = code || "";
  $("#btn-copy-invite").textContent = navigator.share ? "Share link" : "Copy link";
}
async function shareInvite() {
  const url = inviteLink($("#invite-code").textContent);
  if (navigator.share) { navigator.share({ title: "Connection Group", text: "Join our Connection Group app", url }).catch(() => {}); return; }
  try { await navigator.clipboard.writeText(url); toast("Invite link copied", { kind: "ok" }); }
  catch { askSheet({ title: "Copy this link", label: "Invite link", value: url, confirm: "Done", maxLength: 500 }); }
}
async function refreshReminderStatus() {
  const host = $("#reminder-status");
  host.hidden = !state.isAdmin;
  if (!state.isAdmin) return;
  const last = await fetchReminderLastRun();
  const mins = last ? Math.max(0, Math.round((Date.now() - last) / 60000)) : null;
  const ok = mins !== null && mins <= 20;
  host.className = "statuschip " + (ok ? "statuschip--ok" : "statuschip--bad");
  host.textContent = mins === null
    ? "Reminders: the schedule hasn't run yet."
    : ok ? `Reminders are working (checked ${mins} min ago).`
      : `Reminders may have stopped. Last check: ${formatDateTime(last)}.`;
}

// ---------- opening tab, updates, keyboard ----------
function takeStartTab() {
  const params = new URLSearchParams(location.search);
  const deep = params.get("chat") ? "chat" : params.get("read") ? "reading" : params.get("event") ? "calendar" : null;
  if (params.get("chat") || params.get("read")) history.replaceState(null, "", location.pathname + location.hash);
  if (deep) return deep;
  let saved = null;
  try { saved = localStorage.getItem(TAB_KEY); } catch { /* ignore */ }
  return ["chat", "reading"].includes(saved) ? saved : "calendar";
}

// The service worker says which version it now serves. If this page is older
// (the app sat open in the background), offer the new one.
const BUILD = new URL(import.meta.url).searchParams.get("v");
function onWorkerMessage(e) {
  if (!e.data || e.data.type !== "version" || e.data.build === BUILD) return;
  toast("There's a new version of the app", { action: "Update", ms: 20000, onAction: () => location.reload() });
}

// iPhones slide the keyboard over the page instead of resizing it, which would
// push the header away and hide the message box. Fit the app to what's left.
function watchKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const fit = () => {
    const kb = Math.round(window.innerHeight - vv.height);
    if (!isDesktop() && kb > 120 && vv.scale < 1.05) {
      root.style.setProperty("--app-h", `${Math.round(vv.height)}px`);
      root.style.setProperty("--kb", `${kb}px`);
      window.scrollTo(0, 0);
      const log = $("#chat-log");
      if (document.activeElement === $("#chat-input")) log.scrollTop = log.scrollHeight;
    } else {
      root.style.removeProperty("--app-h");
      root.style.removeProperty("--kb");
    }
  };
  vv.addEventListener("resize", fit);
}

// ---------- controls that exist from the first paint ----------
function wireControls() {
  // month nav
  $("#btn-prev").onclick = () => goMonth(-1);
  $("#btn-next").onclick = () => goMonth(1);
  $("#btn-today").onclick = goToday;

  // Swipe the month; the grid follows the finger and the new month slides in.
  const grid = $("#grid");
  let x0 = 0, y0 = 0, dx = 0, dragging = false;
  grid.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; dragging = false; }, { passive: true });
  grid.addEventListener("touchmove", (e) => {
    if (e.touches.length !== 1) return;
    dx = e.touches[0].clientX - x0;
    const dy = e.touches[0].clientY - y0;
    if (!dragging && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.5) dragging = true;
    if (dragging) grid.style.transform = `translateX(${dx * 0.55}px)`;
  }, { passive: true });
  const release = () => {
    if (!dragging) return;
    dragging = false;
    grid.style.transform = "";
    if (Math.abs(dx) > 55) goMonth(dx < 0 ? 1 : -1);
  };
  grid.addEventListener("touchend", release);
  grid.addEventListener("touchcancel", () => { dx = 0; release(); });

  // A hairline appears under the header once content scrolls beneath it.
  for (const [scroller, view] of [["#cal-scroll", "#view-calendar"], ["#reading-scroll", "#view-reading"], ["#chat-log", "#view-chat"]]) {
    const head = $(`${view} .viewhead`);
    $(scroller).addEventListener("scroll", (e) => head.classList.toggle("is-stuck", e.target.scrollTop > 4), { passive: true });
  }

  // re-lay out when crossing the desktop breakpoint
  matchMedia("(min-width: 1100px)").addEventListener("change", () => {
    for (const v of ["#view-chat", "#view-reading"]) $(v).classList.remove("is-open");
    renderAll();
    setTab(state.activeTab);
  });
  watchKeyboard();

  applyTheme();
  drawThemePickers();
  followDevice();

  const net = () => { $("#offline").hidden = navigator.onLine; };
  window.addEventListener("offline", net);
  window.addEventListener("online", () => { net(); if (lastRefresh) { lastRefresh = 1; refreshOnReturn(false); } });
  net();
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e; refreshMe(); });

  // composer
  $("#btn-new-event").onclick = () => startNewEvent(state.selectedDate);
  $("#btn-cancel-event").onclick = () => closeComposer(false);
  $("#btn-delete-event").onclick = async () => {
    const ev = state.events.find((x) => x.id === state.composer.eventId);
    if (!ev) return;
    if (!(await confirmSheet({
      title: `Delete “${ev.title}”?`,
      body: ev.rrule ? "Every date in this series comes off the calendar, along with its RSVPs." : "It comes off everyone's calendar, along with its RSVPs.",
      confirm: "Delete", danger: true,
    }))) return;
    try { await deleteEvent(ev.id); closeComposer(true); await loadData(); toast("Event deleted"); }
    catch (e) { $("#form-msg").textContent = friendly(e); }
  };
  $("#btn-reset-date").onclick = async () => {
    const { occ } = state.composer;
    try {
      await resetOccurrence(occ.event.id, occ.date);
      closeComposer(true);
      await loadData();
      toast("This date matches the others again", { action: "Undo", onAction: () => restoreDate(occ) });
    } catch (e) { $("#form-msg").textContent = friendly(e); }
  };
  $("#f-allday").onchange = syncComposerDisabled;
  $("#f-freq").onchange = syncComposerDisabled;
  $("#f-signup").onchange = syncComposerDisabled;
  $("#f-location").oninput = placeTyped;
  $("#form-event").addEventListener("submit", (e) => { e.preventDefault(); saveComposer(); });
  // Return in a one-line field shouldn't save a half-filled event.
  $("#form-event").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    if (e.metaKey || e.ctrlKey) { e.preventDefault(); saveComposer(); }
    else if (e.target.tagName === "INPUT") { e.preventDefault(); e.target.blur(); }
  });
  document.addEventListener("keydown", (e) => {
    // Sheets handle Escape themselves; this is for the desktop side panels.
    if (e.key !== "Escape" || !isDesktop() || state.activeTab === "calendar" || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    setTab("calendar");
  });

  // tabs / chat / reading
  for (const t of ["calendar", "chat", "reading"]) $(`#tab-${t}`).onclick = () => tapTab(t);
  $("#btn-chat").onclick = () => setTab(state.activeTab === "chat" ? "calendar" : "chat");
  $("#chat-close").onclick = () => setTab("calendar");
  $("#btn-reading").onclick = () => setTab(state.activeTab === "reading" ? "calendar" : "reading");
  $("#reading-close").onclick = () => setTab("calendar");
  $("#rdsub-today").onclick = () => { state.reading.sub = "today"; renderReading(); $("#reading-scroll").scrollTop = 0; };
  $("#rdsub-plan").onclick = () => { state.reading.sub = "plan"; state.reading.planId = null; renderReading(); $("#reading-scroll").scrollTop = 0; };
  const input = $("#chat-input");
  const log = $("#chat-log");
  $("#chat-form").addEventListener("submit", (e) => { e.preventDefault(); sendChat(); });
  // Keep the keyboard up when tapping Send.
  $("#chat-send").addEventListener("pointerdown", (e) => e.preventDefault());
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendChat(); }
  });
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = Math.min(120, Math.max(44, input.scrollHeight)) + "px";
    setSendReady();
  });
  input.addEventListener("focus", () => { if (navigator.maxTouchPoints) document.body.classList.add("is-typing"); });
  // Wait a beat: bringing the tabs back mid-tap would move the thing being tapped.
  input.addEventListener("blur", () => setTimeout(() => {
    if (document.activeElement !== input) document.body.classList.remove("is-typing");
  }, 160));
  log.addEventListener("click", () => input.blur());
  const far = () => log.scrollHeight - log.scrollTop - log.clientHeight > 320;
  log.addEventListener("scroll", () => {
    $("#chat-jump").hidden = !far();
    if (log.scrollTop < 200 && far() && !$(".chatlog__more")?.textContent.startsWith("Couldn't")) loadEarlier();
  }, { passive: true });
  // A draft card or a taller message box takes room from the log. Stay at the newest message.
  let logH = 0;
  new ResizeObserver(() => {
    const lost = logH - log.clientHeight;
    logH = log.clientHeight;
    if (lost > 0 && log.scrollHeight - log.scrollTop - log.clientHeight < lost + 60) log.scrollTop = log.scrollHeight;
  }).observe(log);
  $("#chat-jump").onclick = () => log.scrollTo({ top: log.scrollHeight, behavior: SMOOTH });
  $("#chat-emoji").onclick = toggleEmojiPop;
  $("#attach-open").onclick = openAttachPicker;
  $("#photo-open").onclick = () => $("#photo-input").click();
  $("#photo-input").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; pickPhoto(f); };
  input.addEventListener("paste", (e) => {
    const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/"));
    if (f) { e.preventDefault(); pickPhoto(f); }
  });
  document.addEventListener("click", (e) => {
    const pop = $("#emoji-pop");
    if (!pop.hidden && !pop.contains(e.target) && !e.target.closest("#chat-emoji")) pop.hidden = true;
  });

  // you + settings
  $$(".js-me").forEach((b) => (b.onclick = openMe));
  $("#me-edit").onclick = async () => { if (state.myUserId || (await ensureMember())) { if (await changeName()) toast("Name saved", { kind: "ok" }); } };
  $("#me-add-device").onclick = addDevice;
  $("#me-enter-code").onclick = enterDeviceCode;
  $("#btn-help-device").onclick = pickPersonToHelp;
  $("#me-push").onchange = (e) => setReminders(e.target.checked);
  $("#me-chat").onchange = (e) => setChatMuted(!e.target.checked);
  $("#me-install").onclick = installApp;
  $("#lnk-subscribe").onclick = () => openSubscribe();
  $("#lnk-export").onclick = exportIcs;
  $("#sub-new").onclick = async () => {
    if (!(await confirmSheet({ title: "Make a new link?", body: "Your old link stops working, so calendars you already added it to stop updating. Use this if someone else got hold of it.", confirm: "New link" }))) return;
    openSubscribe(true);
  };
  refreshRemindersButton();

  // admin
  $$(".js-admin").forEach((b) => (b.onclick = openAdmin));
  $("#form-auth").addEventListener("submit", (e) => { e.preventDefault(); sendAdminLink(); });
  $("#form-auth").noValidate = true;
  $("#btn-resend").onclick = () => { state.linkSent = false; refreshAuthUI(); };
  $("#btn-sign-out").onclick = async () => { dropCache(); await signOut(); location.reload(); };   // back to who this device was before
  $("#btn-copy-invite").onclick = shareInvite;
  $("#btn-new-invite").onclick = async () => {
    if (!(await confirmSheet({ title: "Make a new code?", body: "The old code and link stop working. Everyone already in the group stays in.", confirm: "New code" }))) return;
    try { $("#invite-code").textContent = await newInviteCode(); toast("New code is ready to share", { kind: "ok" }); }
    catch (e) { oops(e); }
  };
  $("#btn-manage-categories").onclick = openCategories;
  $("#btn-manage-plans").onclick = async () => {
    await closeSheet($("#dialog-auth"));
    state.reading.sub = "plan"; state.reading.planId = null;
    setTab("reading");
  };
  $("#form-plan").addEventListener("submit", (e) => { e.preventDefault(); savePlanFromEditor(); });
  $("#p-days").oninput = $("#p-start").oninput = refreshPlanSummary;
  $("#btn-plan-fill").onclick = fillPlanFromBook;
  $("#btn-plan-delete").onclick = deletePlanFromEditor;

  $("#dialog-event").addEventListener("close", () => { state.openOcc = null; });
  $("#form-reading").addEventListener("submit", (e) => { e.preventDefault(); saveReadingFromDialog(); });
  $("#form-learned").addEventListener("submit", (e) => { e.preventDefault(); saveLearned(); });
}


// ---------- init ----------
async function init() {
  state.todayStr = ymd(new Date());
  state.selectedDate = state.todayStr;
  const [ty, tm] = state.todayStr.split("-").map(Number);
  state.visible = { year: ty, month: tm };
  hydrateIcons();
  wireControls();
  restoreCache();
  renderAll();
  setStatus("");
  const startTab = takeStartTab();
  setTab(startTab);

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", onWorkerMessage);
    navigator.serviceWorker.register("./sw.js").catch((e) => console.warn("SW failed", e));
  }

  state.session = await getSession();
  if (!isEmailUser(state.session)) {
    try { state.session = await ensureAnonSession(); } catch (e) { console.warn("anon session failed", e); }
  }
  const uid = await personFor(state.session);
  // No session while offline is normal; a different one means someone else's copy.
  if (uid && state.loaded && uid !== state.myUserId) { dropCache(); renderAll(); }
  state.myUserId = uid || state.myUserId;
  await computeIsAdmin();
  await refreshAuthUI();

  onAuthChange(async (session) => {
    state.session = session;
    state.myUserId = (await personFor(session)) || state.myUserId;
    await computeIsAdmin();
    await refreshAuthUI();
    await loadRsvpData();
    renderAll();
    if (location.hash.includes("access_token")) history.replaceState(null, "", location.pathname + location.search);
  });

  await ensureGroupAccess();
  await loadData();
  sayAfterReload();
  offerAdminLink().then(welcome).catch((e) => console.warn("welcome failed", e)).then(openDeepLinkedEvent);
  lastRefresh = Date.now();
  document.addEventListener("visibilitychange", () => refreshOnReturn(false));
  window.addEventListener("focus", () => refreshOnReturn(false));
  setInterval(() => {
    refreshOnReturn(true);
    // "Next up" moves on by itself as events start and finish.
    if (state.loaded && state.upNext !== upNextStamp(nextUp())) renderAll();
  }, 60000);

  state.ready = true;
  if (state.activeTab !== "calendar") setTab(state.activeTab);

  // chat: passive unread badge + live subscription for the session
  probeUnread();
  startChatRealtime();

  // scripture: live-update the log while the app is open
  if (!state.readingSub) {
    state.readingSub = subscribeReadings(async (p) => {
      if (p.table === "reading_reactions") {
        const rx = p.eventType === "DELETE" ? p.old : p.new;
        if (!rx) return;
        const key = (x) => x.reading_id === rx.reading_id && x.user_id === rx.user_id && x.emoji === rx.emoji;
        if (p.eventType === "DELETE") state.reading.reax = state.reading.reax.filter((x) => !key(x));
        else if (!state.reading.reax.some(key)) {
          state.reading.reax.push({ reading_id: rx.reading_id, user_id: rx.user_id, emoji: rx.emoji });
        }
        if (state.activeTab === "reading") renderReading();
        return;
      }
      if (p.table === "reading_plan_members") {
        const m = p.eventType === "DELETE" ? p.old : p.new;
        // A plan this device hasn't seen yet, or a new name: fetch both.
        if (!planById(m.plan_id) || !state.members.has(m.user_id)) await loadRsvpData();
        else applyPlanMember(m.plan_id, m.user_id, p.eventType !== "DELETE");
        if (state.activeTab === "reading") renderReading();
        return;
      }
      if (p.eventType === "DELETE") applyReadingLocal(p.old, true);
      else {
        const row = p.new;
        if (!state.members.has(row.user_id)) {
          try { state.members = await fetchMembers(); } catch { /* ignore */ }
        }
        row.display_name = state.members.get(row.user_id) || null;
        applyReadingLocal(row);
      }
      refreshReadingViews();
    });
  }

  // sign-up sheet: live-update so a claimed slot disappears for everyone
  if (!state.signupSub) {
    state.signupSub = subscribeSignups((p) => {
      const row = p.eventType === "DELETE" ? p.old : p.new;
      if (!row) return;
      if (p.eventType === "DELETE") {
        state.signups = state.signups.filter((x) => x.id !== row.id);
      } else {
        const i = state.signups.findIndex((x) => x.id === row.id);
        if (i >= 0) state.signups[i] = row; else state.signups.push(row);
      }
      recomputeSignups();
      refreshSignupViews(row.event_id);
    });
  }
}

window.__gc = state;
init();
