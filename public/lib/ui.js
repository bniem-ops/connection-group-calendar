// Shared interface pieces: icons, avatars, bottom sheets, toasts, and the
// ask/confirm sheets that stand in for the browser's alert/confirm/prompt.
// Nothing here knows about the calendar or the database.

const mk = (t, c, txt) => {
  const n = document.createElement(t);
  if (c) n.className = c;
  if (txt != null) n.textContent = txt;
  return n;
};
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- icons (24px stroke set) ----------
const PATHS = {
  calendar: '<rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M8 2.5v4M16 2.5v4M3 10h18"/>',
  book: '<path d="M12 7v13.5M12 7c-1-2-3-3-5.500-3H3v14h5c2 0 3.300.8 4 2.500.7-1.700 2-2.500 4-2.500h5V4h-3.500C15 4 13 5 12 7Z"/>',
  chat: '<path d="M21 11.500a8 8 0 0 1-8.500 8 9.600 9.600 0 0 1-3.800-.8L3.500 20.500l1.700-4.300a7.600 7.600 0 0 1-1.200-4.700 8 8 0 0 1 8.500-8 8 8 0 0 1 8.500 8Z"/>',
  bell: '<path d="M6 9.500a6 6 0 0 1 12 0c0 5 2 6.500 2 6.500H4s2-1.500 2-6.500M10 19.500a2.200 2.200 0 0 0 4 0"/>',
  bellOff: '<path d="M8.700 4.500A6 6 0 0 1 18 9.500c0 2.300.4 3.900.9 5M17 16H4s2-1.500 2-6.500c0-.7.1-1.300.3-1.900M10 19.500a2.200 2.200 0 0 0 4 0M3 3l18 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  left: '<path d="m14.500 5.500-6.500 6.500 6.500 6.500"/>',
  right: '<path d="m9.500 5.500 6.500 6.500-6.500 6.500"/>',
  check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
  clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>',
  pin: '<path d="M12 21s-7-6-7-11.500a7 7 0 0 1 14 0C19 15 12 21 12 21Z"/><circle cx="12" cy="9.500" r="2.500"/>',
  repeat: '<path d="M17 3l3.500 3.500L17 10M3.500 11.500v-1a4 4 0 0 1 4-4h13M7 21l-3.500-3.500L7 14M20.500 12.500v1a4 4 0 0 1-4 4h-13"/>',
  share: '<path d="M12 15V3.500M8 7l4-3.500L16 7M6 11H5v10h14V11h-1"/>',
  edit: '<path d="M4 20l1-4.500L16 4.500 19.500 8 8.500 19 4 20Z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2.500"/><path d="M15 9V6.500A2.500 2.500 0 0 0 12.500 4h-6A2.500 2.500 0 0 0 4 6.500v6A2.500 2.500 0 0 0 6.500 15H9"/>',
  reply: '<path d="M9.5 6 4 11.500 9.500 17M4.500 11.500H14a6 6 0 0 1 6 6v1"/>',
  photo: '<rect x="3" y="4.500" width="18" height="15" rx="3"/><circle cx="8.500" cy="9.800" r="1.700"/><path d="m3.500 17 5-4.500 3.500 3 3.500-3.500 5 4.500"/>',
  more: '<circle cx="5.500" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18.500" cy="12" r="1"/>',
  send: '<path d="M12 19V5M5.500 11.500 12 5l6.500 6.500"/>',
  smile: '<circle cx="12" cy="12" r="8.500"/><path d="M8.500 14a4.200 4.200 0 0 0 7 0M9 9.500v.01M15 9.500v.01"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 20.500c.8-4 4-6 8-6s7.200 2 8 6"/>',
  people: '<circle cx="9" cy="8.500" r="3.500"/><path d="M2.500 19.500c.6-3.400 3-5 6.500-5s5.900 1.600 6.500 5M15.500 5.300a3.500 3.500 0 0 1 0 6.400M18 14.800c2 .6 3.200 2.200 3.500 4.700"/>',
  devices: '<rect x="2.500" y="4.500" width="14" height="10.500" rx="2"/><path d="M5.500 19h7M9.500 15v4"/><rect x="15.500" y="9.500" width="6" height="10.500" rx="1.700"/>',
  lock: '<rect x="5" y="10.500" width="14" height="10" rx="2.500"/><path d="M8 10.500V7.500a4 4 0 0 1 8 0v3"/>',
  download: '<path d="M12 4v11M8 11.500l4 4 4-4M5 20h14"/>',
  tag: '<path d="M3.500 12.500v-8a1 1 0 0 1 1-1h8L21 12l-8.500 8.500-9-8Z"/><path d="M8 8v.01"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7.500 8 6 8-6"/>',
  basket: '<path d="M3.500 10h17l-1.700 9.500H5.200L3.500 10ZM8 10l3-6M16 10l-3-6"/>',
};
export function iconSvg(name, size = 22) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ""}</svg>`;
}
export function icon(name, size) {
  const s = mk("span", "ico");
  s.innerHTML = iconSvg(name, size);
  return s;
}
// Static markup asks for an icon with <span data-icon="bell">.
export function hydrateIcons(root = document) {
  for (const n of root.querySelectorAll("[data-icon]")) {
    n.classList.add("ico");
    n.innerHTML = iconSvg(n.dataset.icon, n.dataset.size || 22);
  }
}

// ---------- avatars ----------
const AVATAR_COLORS = ["#8a5a12", "#8a4a59", "#3d5f6e", "#55683a", "#8f4a28", "#33665a", "#655691"];
export function initials(name) {
  const w = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!w.length) return "?";
  const first = [...w[0]][0] || "?";
  return (first + (w.length > 1 ? [...w[w.length - 1]][0] : "")).toUpperCase();
}
// Keyed on the member id, so a person keeps their color after a rename.
export function avatar(name, key, size = "") {
  const a = mk("span", "avatar" + (size ? ` avatar--${size}` : ""), initials(name));
  let h = 0;
  for (const c of String(key || name || "")) h = (h * 31 + c.codePointAt(0)) >>> 0;
  a.style.background = AVATAR_COLORS[h % AVATAR_COLORS.length];
  a.setAttribute("aria-hidden", "true");
  return a;
}

// A light tap on phones that support it. No-op elsewhere (including iPhone).
export function haptic(ms = 8) {
  try { if (navigator.vibrate && !reduced()) navigator.vibrate(ms); } catch { /* ignore */ }
}

// ---------- sheets ----------
// Every <dialog class="sheet"> slides up on phones and fades in on desktop,
// closes on the backdrop, Escape / Android back, or a downward swipe.
export function openSheet(dlg) {
  clearTimeout(dlg._closeTimer);
  dlg.classList.remove("is-closing");
  dlg.style.transform = "";
  if (!dlg._sheetReady) setupSheet(dlg);
  if (!dlg.open) {
    dlg.showModal();
    // showModal() focuses the first control, which draws a ring on a button
    // nobody asked for. Fields that want focus ask for it themselves.
    if (document.activeElement && dlg.contains(document.activeElement)) document.activeElement.blur();
  }
}
export function closeSheet(dlg) {
  if (!dlg.open || dlg.classList.contains("is-closing")) return Promise.resolve();
  if (reduced()) { dlg.close(); return Promise.resolve(); }
  dlg.classList.add("is-closing");
  return new Promise((resolve) => {
    dlg._closeTimer = setTimeout(() => {
      dlg.close();
      dlg.classList.remove("is-closing");
      dlg.style.transform = "";
      resolve();
    }, 190);
  });
}
// A sheet can veto or replace closing (unsaved changes) with dlg._onRequestClose.
function requestClose(dlg) {
  if (dlg.dataset.locked !== undefined) return;
  if (dlg._onRequestClose) dlg._onRequestClose(); else closeSheet(dlg);
}
function setupSheet(dlg) {
  dlg._sheetReady = true;
  dlg.addEventListener("cancel", (e) => {
    if (e.target !== dlg) return;
    e.preventDefault();
    requestClose(dlg);
  });
  // Close only when the press both starts and ends outside, so selecting text
  // and letting go past the edge doesn't dismiss the sheet.
  let downOutside = false;
  const outside = (e) => {
    if (e.target !== dlg) return false;
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  dlg.addEventListener("pointerdown", (e) => { downOutside = outside(e); });
  dlg.addEventListener("click", (e) => {
    if (downOutside && outside(e)) { requestClose(dlg); return; }
    const c = e.target.closest("[data-close]");
    if (c && c.closest("dialog") === dlg) { e.preventDefault(); requestClose(dlg); }
  });

  // Swipe down to dismiss: from the handle, or from content already at its top.
  let y0 = 0, x0 = 0, t0 = 0, dy = 0, mode = null;
  const reset = () => { mode = null; dy = 0; };
  dlg.addEventListener("touchstart", (e) => {
    reset();
    if (e.touches.length !== 1 || dlg.dataset.locked !== undefined) return;
    if (e.target.closest("input, textarea, select")) return;
    const sc = e.target.closest(".sheet__body");
    if (sc && sc.scrollTop > 0) return;
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; t0 = e.timeStamp;
    mode = "maybe";
  }, { passive: true });
  dlg.addEventListener("touchmove", (e) => {
    if (!mode) return;
    dy = e.touches[0].clientY - y0;
    const dx = Math.abs(e.touches[0].clientX - x0);
    if (mode === "maybe") {
      if (dy < -4 || dx > 12) { reset(); return; }
      if (dy < 8) return;
      mode = "drag";
      dlg.style.transition = "none";
    }
    if (e.cancelable) e.preventDefault();
    dlg.style.transform = `translateY(${Math.max(0, dy)}px)`;
  }, { passive: false });
  const end = (e) => {
    if (mode !== "drag") { reset(); return; }
    const fast = dy / Math.max(1, e.timeStamp - t0) > 0.55;
    dlg.style.transition = "";
    if (dy > 120 || (fast && dy > 40)) {
      if (dlg._onRequestClose) { dlg.style.transform = ""; requestClose(dlg); }
      else { dlg.style.setProperty("--from", `${dy}px`); dlg.style.transform = ""; closeSheet(dlg).then(() => dlg.style.removeProperty("--from")); }
    } else dlg.style.transform = "";
    reset();
  };
  dlg.addEventListener("touchend", end);
  dlg.addEventListener("touchcancel", end);
}

// ---------- toasts ----------
let toastTimer = null;
// opts: { kind: "ok" | "error", action: "Undo", onAction: fn, ms }
export function toast(text, opts = {}) {
  let host = document.getElementById("toast");
  if (!host) {
    host = mk("div", "toast");
    host.id = "toast";
    host.setAttribute("role", "status");
    if ("popover" in host) host.popover = "manual";
    document.body.appendChild(host);
  }
  host.innerHTML = "";
  host.className = "toast" + (opts.kind ? ` toast--${opts.kind}` : "");
  if (opts.kind === "ok") host.appendChild(icon("check", 18));
  host.appendChild(mk("span", "toast__text", text));
  if (opts.action) {
    const b = mk("button", "toast__btn", opts.action);
    b.type = "button";
    b.onclick = () => { hide(); opts.onAction && opts.onAction(); };
    host.appendChild(b);
  }
  // Re-showing puts it above whichever sheet opened most recently.
  const hide = () => {
    clearTimeout(toastTimer);
    host.classList.remove("is-in");
    toastTimer = setTimeout(() => { try { host.hidePopover && host.hidePopover(); } catch { /* not shown */ } }, 200);
  };
  clearTimeout(toastTimer);
  if (host.showPopover) {
    try { host.hidePopover(); } catch { /* not shown */ }
    try { host.showPopover(); } catch { /* ignore */ }
  }
  void host.offsetWidth;
  host.classList.add("is-in");
  const ms = opts.ms || (opts.action ? 8000 : opts.kind === "error" ? 5200 : 2600);
  toastTimer = setTimeout(hide, ms);
}

// ---------- ask / confirm ----------
function miniSheet(title, body) {
  const dlg = mk("dialog", "sheet sheet--mini");
  const head = mk("div", "sheet__grab");
  const wrap = mk("div", "sheet__body");
  const h = mk("h3", "mini__title", title);
  h.id = `mini-${Math.random().toString(36).slice(2)}`;
  dlg.setAttribute("aria-labelledby", h.id);
  wrap.appendChild(h);
  if (body) wrap.appendChild(mk("p", "mini__text", body));
  dlg.append(head, wrap);
  document.body.appendChild(dlg);
  return { dlg, wrap };
}

// -> Promise<boolean>
export function confirmSheet({ title, body, confirm = "OK", cancel = "Cancel", danger = false }) {
  return new Promise((resolve) => {
    const { dlg, wrap } = miniSheet(title, body);
    let answer = false;
    const foot = mk("div", "mini__foot");
    const yes = mk("button", "btn btn--big " + (danger ? "btn--danger" : "btn--primary"), confirm);
    yes.type = "button";
    yes.onclick = () => { answer = true; closeSheet(dlg); };
    const no = mk("button", "btn btn--big", cancel);
    no.type = "button";
    no.onclick = () => closeSheet(dlg);
    foot.append(no, yes);
    wrap.appendChild(foot);
    dlg.addEventListener("close", () => { dlg.remove(); resolve(answer); });
    openSheet(dlg);
  });
}

// -> Promise<string | null>; null means cancelled. An empty answer is only
// possible with optional: true.
export function askSheet({ title, body, label, value = "", placeholder = "", confirm = "Save", optional = false, maxLength = 200, alt = null }) {
  return new Promise((resolve) => {
    const { dlg, wrap } = miniSheet(title, body);
    let answer = null, altPicked = false;
    const form = mk("form");
    const field = mk("label", "field");
    field.appendChild(mk("span", null, label || title));
    const input = mk("input");
    input.type = "text"; input.value = value; input.placeholder = placeholder; input.maxLength = maxLength;
    field.appendChild(input);
    const foot = mk("div", "mini__foot");
    const no = mk("button", "btn btn--big", "Cancel");
    no.type = "button";
    no.onclick = () => closeSheet(dlg);
    const yes = mk("button", "btn btn--big btn--primary", confirm);
    yes.type = "submit";
    const sync = () => { yes.disabled = !optional && !input.value.trim(); };
    input.oninput = sync;
    sync();
    foot.append(no, yes);
    form.append(field, foot);
    form.onsubmit = (e) => {
      e.preventDefault();
      if (yes.disabled) return;
      answer = input.value.trim();
      closeSheet(dlg);
    };
    wrap.appendChild(form);
    // alt: { label, onPick } is another way to answer. Its result is the answer.
    if (alt) {
      const b = mk("button", "btn btn--text btn--wide", alt.label);
      b.type = "button";
      b.onclick = () => { altPicked = true; closeSheet(dlg); };
      wrap.appendChild(b);
    }
    dlg.addEventListener("close", () => { dlg.remove(); resolve(altPicked ? alt.onPick() : answer); });
    openSheet(dlg);
    input.focus();
  });
}

// A short list of actions. items: [{ label, note, icon, danger, onPick }]
export function actionSheet({ title, top, items }) {
  const { dlg, wrap } = miniSheet(title);
  if (top) wrap.appendChild(top(() => closeSheet(dlg)));
  const list = mk("div", "rows");
  for (const it of items) {
    const b = mk("button", "row" + (it.danger ? " row--danger" : ""));
    b.type = "button";
    const label = mk("span", "row__label", it.label);
    if (it.note) label.appendChild(mk("small", "", it.note));
    b.append(icon(it.icon, 20), label);
    b.onclick = () => { closeSheet(dlg).then(it.onPick); };
    list.appendChild(b);
  }
  if (items.length) wrap.appendChild(list);
  dlg.addEventListener("close", () => dlg.remove());
  openSheet(dlg);
}
