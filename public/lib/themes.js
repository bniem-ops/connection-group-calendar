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
  { id: "charcoal", name: "Charcoal" },   // dark day and night
  { id: "midnight", name: "Midnight" },   // and so is this one
];
const KEY = "gc.theme";   // also read in index.html, before the first paint

export function chosenTheme() {
  let id = null;
  try { id = localStorage.getItem(KEY); } catch { /* ignore */ }
  return THEMES.some((t) => t.id === id) ? id : null;
}
export function applyTheme(id = chosenTheme() || THEMES[0].id) {
  document.documentElement.dataset.theme = id;
  paintSystemBar();
}
export function chooseTheme(id) {
  try { localStorage.setItem(KEY, id); } catch { /* ignore */ }
  applyTheme(id);
}
// The strip around the clock and battery takes its color from these tags.
export function paintSystemBar() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  if (bg) for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.content = bg;
}
