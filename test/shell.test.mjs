// The page, its script and the service worker must agree on a build number, and
// everything the service worker precaches must exist (one 404 fails the install).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";

const pub = new URL("../public/", import.meta.url);
const read = (f) => readFileSync(new URL(f, pub), "utf8");
const sw = read("sw.js");
const build = /const BUILD = "(\d+)"/.exec(sw)[1];
const shell = [.../const SHELL = \[([\s\S]*?)\];/.exec(sw)[1].matchAll(/["`]\.\/([^"`]*)["`]/g)]
  .map((m) => m[1].replace("${BUILD}", build));

test("index.html loads the build the service worker caches", () => {
  const html = read("index.html");
  for (const f of ["styles.css", "app.js"]) {
    assert.ok(html.includes(`"${f}?v=${build}"`), `${f} should be loaded with ?v=${build}`);
    assert.ok(shell.includes(`${f}?v=${build}`), `${f} should be precached with ?v=${build}`);
  }
});

test("every precached file exists, and every module and font is precached", () => {
  for (const f of shell) if (f) assert.ok(existsSync(new URL(f.split("?")[0], pub)), `${f} is missing`);
  for (const dir of ["lib", "vendor", "fonts"]) {
    for (const f of readdirSync(new URL(`${dir}/`, pub))) {
      if (/\.(js|woff2)$/.test(f)) assert.ok(shell.includes(`${dir}/${f}`), `${dir}/${f} isn't precached`);
    }
  }
});

test("every element app.js looks up by id exists in the page", () => {
  const html = read("index.html");
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const used = new Set([...read("app.js").matchAll(/\$\("#([\w-]+)/g)].map((m) => m[1]));
  used.delete("toast");
  assert.deepEqual([...used].filter((id) => !ids.has(id)), []);
});
