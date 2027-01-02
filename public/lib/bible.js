// Turns a typed reading ("1 Samuel 18-20; Psalms 11, 59") into links to
// bible.com, which open the Bible app where it's installed and the browser
// where it isn't. Text that isn't clearly a passage gets no link.
// No DOM, no database.

import { BIBLE_VERSION } from "../config.js";
import { BOOKS } from "./plans.js";

// bible.com's book codes, in the same order as BOOKS.
const CODES = ("GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA PRO ECC SNG ISA JER LAM " +
  "EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL " +
  "1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV").split(" ");
const LIST = BOOKS.map(([name, chapters], i) => ({
  name: name === "Psalms" ? "Psalm" : name, key: name.toLowerCase(), chapters, code: CODES[i],
}));
// Short forms that aren't just the start of the name.
const ALIASES = {
  gn: "genesis", ex: "exodus", lv: "leviticus", nm: "numbers", dt: "deuteronomy", jdg: "judges", jgs: "judges",
  ps: "psalms", pss: "psalms", psm: "psalms", prv: "proverbs", "song of songs": "song of solomon", sos: "song of solomon",
  is: "isaiah", ezk: "ezekiel", dn: "daniel", mt: "matthew", mk: "mark", lk: "luke", jn: "john", jhn: "john",
  rm: "romans", phil: "philippians", php: "philippians", phlm: "philemon", phm: "philemon", jas: "james", rv: "revelation",
  "1 sm": "1 samuel", "2 sm": "2 samuel", "1 kgs": "1 kings", "2 kgs": "2 kings", "1 pt": "1 peter", "2 pt": "2 peter",
  "1 jn": "1 john", "2 jn": "2 john", "3 jn": "3 john",
};
// bible.com has no page for a range much longer than this.
const MAX_VERSES = 40;

function findBook(text, hasNumbers) {
  const t = text.toLowerCase().replace(/\./g, " ").replace(/\s+/g, " ").trim()
    .replace(/^(i{1,3}) /, (_, n) => `${n.length} `).replace(/^([123])(?=[a-z])/, "$1 ");
  const key = ALIASES[t] || t;
  const exact = LIST.find((b) => b.key === key);
  if (exact || !hasNumbers) return exact || null;
  // "Gen", "1 Cor", "Rev": at least three letters, and only one book fits.
  if (key.replace(/^\d /, "").length < 3) return null;
  const fits = LIST.filter((b) => b.key.startsWith(key));
  return fits.length === 1 ? fits[0] : null;
}

const WHERE = /^(\d+)(?:\s*[:.]\s*(\d+)[a-c]?)?(?:\s*-\s*(?:(\d+)\s*[:.]\s*)?(\d+)[a-c]?)?$/;

// "John 3:16-21" -> [{ label: "John 3:16-21", url }]. One entry per stretch of
// reading; bible.com can't show several chapters, so a range opens its first.
export function passageLinks(text) {
  const out = [];
  const add = (book, where, target) => out.push({
    label: `${book.name === "Psalm" && /^\d+-/.test(where) ? "Psalms" : book.name}${where ? " " + where : ""}`,
    url: `https://www.bible.com/bible/${BIBLE_VERSION.id}/${book.code}.${target}.${BIBLE_VERSION.name}`,
  });
  for (const part of String(text || "").replace(/[–—]/g, "-").split(/[;\n]/)) {
    let book = null, verseOf = 0;            // what a bare number after a comma belongs to
    for (const raw of part.split(/,|&|\band\b/i)) {
      const item = raw.trim();
      if (!item) continue;
      const m = /^((?:[123]\s*)?[a-z][a-z. ]*?)?\s*(\d.*)?$/i.exec(item);
      if (!m) { book = null; continue; }
      if (m[1]) {
        book = findBook(m[1].replace(/\s+(?:chapters?|chs?)\.?$/i, ""), !!m[2]);
        verseOf = 0;
      }
      if (!book) continue;
      if (!m[2]) { add(book, "", 1); continue; }
      const w = WHERE.exec(m[2].trim());
      if (!w) continue;
      let [c, v, c2, n2] = w.slice(1).map((x) => (x ? Number(x) : 0));
      // "John 3:16, 18" carries on in verses; so does "Jude 3-5", with no chapter to name.
      const only = book.chapters === 1 && !v && !c2 && (c > 1 || n2 > 1);
      if (!v && !c2 && (verseOf || only)) { v = c; c = verseOf || 1; }
      const lastChapter = c2 || (v ? c : n2 || c);
      if (c < 1 || lastChapter < c || lastChapter > book.chapters) continue;
      if (v && !c2 && n2 && n2 < v) continue;
      verseOf = c2 ? c2 : v ? c : 0;
      const where = `${only ? "" : c}${v ? `${only ? "" : ":"}${v}` : ""}${n2 ? `-${c2 ? c2 + ":" : ""}${n2}` : ""}`;
      const wholeChapter = !v || c2 > c || n2 - v >= MAX_VERSES;
      add(book, where, wholeChapter ? c : `${c}.${v}${n2 > v ? `-${n2}` : ""}`);
    }
  }
  return out;
}
