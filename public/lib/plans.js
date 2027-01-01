// Reading plan logic: dates, status, and turning text or a whole book into a
// list of daily passages. No DOM, no database.

import { addDays } from "./calendar.js";

export const HIDE_AFTER_DAYS = 7;

export const planLength = (plan) => (plan.days.length ? plan.days[plan.days.length - 1].day_index : 0);
export const planDate = (plan, dayIndex) => addDays(plan.starts_on, dayIndex - 1);
export const planEnd = (plan) => planDate(plan, Math.max(1, planLength(plan)));
// Last date an ended plan still shows.
export const planLastShown = (plan) => addDays(planEnd(plan), HIDE_AFTER_DAYS);

export function planStatus(plan, today) {
  if (today < plan.starts_on) return "upcoming";
  return today > planEnd(plan) ? "ended" : "active";
}
export const planHidden = (plan, today) =>
  plan.is_active === false || !plan.days.length || today > planLastShown(plan);

// The plan's { day_index, reference } for a date, or null.
export function planDayOn(plan, dateStr) {
  const i = Math.round((Date.parse(dateStr) - Date.parse(plan.starts_on)) / 86400000) + 1;
  return plan.days.find((d) => d.day_index === i) || null;
}

// One passage per line. Forgives blank lines and a pasted "Day 3:" prefix.
export function parsePassages(text) {
  return String(text || "").split(/\r?\n/)
    .map((l) => l.trim().replace(/^day\s*\d+\s*[:.)\-–—]?\s*/i, "").trim())
    .filter(Boolean);
}

// Chapters per book, in order.
export const BOOKS = Object.entries({
  Genesis: 50, Exodus: 40, Leviticus: 27, Numbers: 36, Deuteronomy: 34, Joshua: 24, Judges: 21, Ruth: 4,
  "1 Samuel": 31, "2 Samuel": 24, "1 Kings": 22, "2 Kings": 25, "1 Chronicles": 29, "2 Chronicles": 36,
  Ezra: 10, Nehemiah: 13, Esther: 10, Job: 42, Psalms: 150, Proverbs: 31, Ecclesiastes: 12,
  "Song of Solomon": 8, Isaiah: 66, Jeremiah: 52, Lamentations: 5, Ezekiel: 48, Daniel: 12, Hosea: 14,
  Joel: 3, Amos: 9, Obadiah: 1, Jonah: 4, Micah: 7, Nahum: 3, Habakkuk: 3, Zephaniah: 3, Haggai: 2,
  Zechariah: 14, Malachi: 4,
  Matthew: 28, Mark: 16, Luke: 24, John: 21, Acts: 28, Romans: 16, "1 Corinthians": 16, "2 Corinthians": 13,
  Galatians: 6, Ephesians: 6, Philippians: 4, Colossians: 4, "1 Thessalonians": 5, "2 Thessalonians": 3,
  "1 Timothy": 6, "2 Timothy": 4, Titus: 3, Philemon: 1, Hebrews: 13, James: 5, "1 Peter": 5, "2 Peter": 3,
  "1 John": 5, "2 John": 1, "3 John": 1, Jude: 1, Revelation: 22,
});

// bookPassages("John", 2) -> ["John 1-2", "John 3-4", ..., "John 21"]
export function bookPassages(book, perDay) {
  const total = (BOOKS.find(([b]) => b === book) || [])[1];
  if (!total) return [];
  if (total === 1) return [book];
  const step = Math.max(1, Math.floor(perDay) || 1);
  const out = [];
  for (let c = 1; c <= total; c += step) {
    const last = Math.min(total, c + step - 1);
    const name = book === "Psalms" && last === c ? "Psalm" : book;
    out.push(last === c ? `${name} ${c}` : `${name} ${c}-${last}`);
  }
  return out;
}
