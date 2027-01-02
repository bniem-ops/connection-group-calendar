// Turning typed readings into bible.com links.
import test from "node:test";
import assert from "node:assert/strict";
import { passageLinks } from "../public/lib/bible.js";
import { BOOKS, bookPassages } from "../public/lib/plans.js";

// "John 3" -> "John 3 > JHN.3"
const show = (t) => passageLinks(t).map((l) => `${l.label} > ${/\/bible\/59\/(.+)\.ESV$/.exec(l.url)[1]}`);

test("plan readings link to where each stretch starts", () => {
  const cases = {
    "Genesis 1-3": ["Genesis 1-3 > GEN.1"],
    "Numbers 7": ["Numbers 7 > NUM.7"],
    "Deuteronomy 32-34; Psalm 90": ["Deuteronomy 32-34 > DEU.32", "Psalm 90 > PSA.90"],
    "Psalms 56, 120, 140-142": ["Psalm 56 > PSA.56", "Psalm 120 > PSA.120", "Psalms 140-142 > PSA.140"],
    "2 John 1; 3 John 1": ["2 John 1 > 2JN.1", "3 John 1 > 3JN.1"],
    "Song of Solomon 1–8": ["Song of Solomon 1-8 > SNG.1"],
    "Genesis 1, Exodus 2 and 4": ["Genesis 1 > GEN.1", "Exodus 2 > EXO.2", "Exodus 4 > EXO.4"],
  };
  for (const [text, want] of Object.entries(cases)) assert.deepEqual(show(text), want, text);
});

test("verses, short names and one-chapter books", () => {
  const cases = {
    "John 3:16-21": ["John 3:16-21 > JHN.3.16-21"],
    "John 3:16, 18": ["John 3:16 > JHN.3.16", "John 3:18 > JHN.3.18"],
    "Genesis 1:1-2:3": ["Genesis 1:1-2:3 > GEN.1"],
    "Psalm 119:1-88": ["Psalm 119:1-88 > PSA.119"],   // too long for a bible.com verse page
    "1 cor 13": ["1 Corinthians 13 > 1CO.13"],
    "II Tim. 2:1-7": ["2 Timothy 2:1-7 > 2TI.2.1-7"],
    "Ps 23": ["Psalm 23 > PSA.23"],
    "Phil 4": ["Philippians 4 > PHP.4"],
    "John chapter 3": ["John 3 > JHN.3"],
    Ruth: ["Ruth > RUT.1"],
    Jude: ["Jude > JUD.1"],
    "Jude 3-5": ["Jude 3-5 > JUD.1.3-5"],
  };
  for (const [text, want] of Object.entries(cases)) assert.deepEqual(show(text), want, text);
});

test("anything that isn't a passage gets no link", () => {
  for (const t of ["", null, "Catch-up day", "Rest", "Day 3", "Week 2", "Genesis 51", "John 0", "John 5-3", "Ju 3", "Chapter 4 of the book", "Pray and rest"]) {
    assert.deepEqual(passageLinks(t), [], String(t));
  }
  assert.deepEqual(show("Psalm 23; pray, 5"), ["Psalm 23 > PSA.23"]);
});

test("every book the plan editor can fill in links, with its own code", () => {
  const codes = new Set();
  for (const [book, chapters] of BOOKS) {
    const lines = bookPassages(book, 3);
    for (const l of lines) assert.equal(passageLinks(l).length, 1, l);
    codes.add(/\/59\/(\w+)\./.exec(passageLinks(`${book} ${chapters}`)[0].url)[1]);
  }
  assert.equal(codes.size, 66);
});
