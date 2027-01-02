// The looks people can choose between. Colors, fonts and corners live in
// styles.css under [data-theme="<id>"]; this is the list and the choice.
// Kept on the device, so a phone and a laptop can differ.
//
// To add one: a line here, and its blocks in styles.css.
// test/themes.test.mjs then checks that its text is readable.

export const THEMES = [
  { id: "paper", name: "Paper" },
  { id: "garden", name: "Garden" },
  { id: "coast", name: "Coast" },
  { id: "blossom", name: "Blossom" },
  { id: "charcoal", name: "Charcoal", alwaysDark: true },
  { id: "midnight", name: "Midnight", alwaysDark: true },
];
export const MODES = [
  { id: "light", name: "Light" },
  { id: "dark", name: "Dark" },
  { id: "device", name: "Match device" },
];
const KEY = "gc.theme", MODE_KEY = "gc.mode";   // also read in index.html, before the first paint
const deviceDark = globalThis.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : { matches: false };   // tests import this file too

export function chosenTheme() {
  let id = null;
  try { id = localStorage.getItem(KEY); } catch { /* ignore */ }
  return THEMES.some((t) => t.id === id) ? id : null;
}
export function chosenMode() {
  let id = null;
  try { id = localStorage.getItem(MODE_KEY); } catch { /* ignore */ }
  return MODES.some((m) => m.id === id) ? id : "device";
}
export function applyTheme(id = chosenTheme() || THEMES[0].id, mode = chosenMode()) {
  const root = document.documentElement;
  root.dataset.theme = id;
  root.toggleAttribute("data-dark", mode === "dark" || (mode === "device" && deviceDark.matches));
  paintSystemBar();
}
export function chooseTheme(id) {
  try { localStorage.setItem(KEY, id); } catch { /* ignore */ }
  applyTheme(id);
}
export function chooseMode(id) {
  try { localStorage.setItem(MODE_KEY, id); } catch { /* ignore */ }
  applyTheme(undefined, id);
}
// Devices can go dark at sunset while the app is open.
export function followDevice() { deviceDark.addEventListener("change", () => applyTheme()); }
// The strip around the clock and battery takes its color from these tags.
function paintSystemBar() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  if (bg) for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.content = bg;
}
