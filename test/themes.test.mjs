// Every theme in the picker has its colors in styles.css, and its text stays
// readable (WCAG AA, 4.5:1) by day and by night, category colors included.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { THEMES } from "../public/lib/themes.js";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const css = read("public/styles.css").replace(/\/\*[\s\S]*?\*\//g, "");
const BASE = ":root, [data-theme]";
const NIGHT = ":root:where([data-dark]), [data-theme]:where([data-dark] *)";
const own = (id) => `[data-theme="${id}"]`;
const ownNight = (id) => `${own(id)}:where([data-dark], [data-dark] *)`;

function block(selector) {
  const at = css.indexOf(`\n${selector} {`);
  if (at < 0) return null;
  const body = css.slice(at, css.indexOf("}", at));
  return { at, vars: Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()])) };
}
// These selectors all weigh the same, so the later one in the file wins.
function colors(id, night) {
  const blocks = [BASE, own(id), ...(night ? [NIGHT, ownNight(id)] : [])].map(block).filter(Boolean);
  return Object.assign({}, ...blocks.sort((a, b) => a.at - b.at).map((b) => b.vars));
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, pct) => a.map((v, i) => v * (parseFloat(pct) / 100) + b[i] * (1 - parseFloat(pct) / 100));
const lum = (c) => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

const PAIRS = [
  ["text", "bg"], ["text", "card"], ["text", "sunk"], ["text", "accent-soft"],
  ["muted", "bg"], ["muted", "card"], ["muted", "sunk"],
  ["accent", "bg"], ["accent", "card"], ["accent", "accent-soft"], ["on-accent", "accent"],
  ["danger", "bg"], ["danger", "danger-soft"], ["ok", "card"], ["ok", "ok-soft"], ["ok", "accent-soft"],
];
const categories = [...read("supabase/18_category_colors.sql").matchAll(/'#\w{6}', '(#\w{6})'/g)].map((m) => m[1]);

test("every theme has its own colors, and the picker offers no others", () => {
  const inCss = new Set([...css.matchAll(/\[data-theme="(\w+)"\]/g)].map((m) => m[1]));
  assert.deepEqual([...inCss].sort(), THEMES.map((t) => t.id).filter((id) => id !== "paper").sort());
});

test("every theme is either always dark or has a dark version", () => {
  assert.ok(block(BASE) && block(NIGHT));
  for (const t of THEMES) {
    if (t.id !== "paper") assert.equal(!!block(ownNight(t.id)), !t.alwaysDark, t.name);
    if (t.alwaysDark) assert.deepEqual(colors(t.id, true), colors(t.id, false), t.name);
  }
});

for (const { id, name } of THEMES) for (const night of [false, true]) {
  test(`${name} is readable by ${night ? "night" : "day"}`, () => {
    const c = colors(id, night), v = (k) => rgb(c[`--${k}`]), low = [];
    const check = (what, a, b) => { const r = contrast(a, b); if (r < 4.5) low.push(`${what} ${r.toFixed(2)}`); };
    for (const [a, b] of PAIRS) check(`${a} on ${b}`, v(a), v(b));
    assert.equal(categories.length, 9);
    for (const hex of categories) {
      const ink = mix(rgb(hex), v("text"), c["--cat-ink"]);
      check(`label ${hex}`, ink, v("card"));
      check(`chip ${hex}`, ink, mix(rgb(hex), v("card"), c["--cat-fill"]));
    }
    assert.deepEqual(low, []);
  });
}
