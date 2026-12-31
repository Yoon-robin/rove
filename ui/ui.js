// The top of the window: tabs, the toolbar and the find row. All it knows
// comes from the main process ("rove:state"); all it does is ask it.
const $ = (id) => document.getElementById(id);
const icon = (name) => `<svg class="rk-ico"><use href="#rk-i-${name}"/></svg>`;
let state = { tabs: [], active: null, downloads: [] };
let editing = false; // the address bar is being typed in: state does not overwrite it
let sel = 0; // the chosen suggestion
let suggestShown = false;

// ---- motion: what moved, came or changed goes there from where it was (Web Animations: nothing
// is left on the elements afterwards). What a key asked for does not slide; reduced motion: none.
let handAt = -1e4, pressed = null; // the last press of the pointer up here, and where
addEventListener("pointerdown", (e) => { handAt = performance.now(); pressed = e; }, true);
const byHand = () => performance.now() - handAt < 600;
const play = (el, frames, t, id = "") => (el && !calm.matches ? el.animate(frames, timing(t, { id })) : null);
// a button's mark, drawn only when it is another one; the new one turns in (turn), unless it is only
// another tab's: what was still turning for the tab before stops
let turning = null;
function mark(btn, name, turn) {
  if (!turn) turning?.cancel();
  if (btn.dataset.mark === name) return;
  btn.dataset.mark = name;
  btn.innerHTML = icon(name);
  if (turn) turning = play(btn.firstElementChild, [{ opacity: 0, transform: "rotate(-60deg) scale(.7)" }, { opacity: 1, transform: "none" }], "open");
}

// ---- tabs ----------------------------------------------------------------------
const tabsEl = $("tabs");
function tabEl(t) {
  let el = tabsEl.querySelector(`[data-id="${t.id}"]`);
  if (!el) {
    el = document.createElement("div");
    el.className = "tab";
    el.dataset.id = t.id;
    el.setAttribute("role", "tab");
    el.innerHTML = `<i class="face"></i><span class="ic"></span><span class="t"></span><button class="btn snd" type="button" tabindex="-1" hidden></button><button class="btn x" type="button" aria-label="탭 닫기" tabindex="-1">${icon("close")}</button><i class="gl"></i>`;
    el.addEventListener("mousedown", (e) => {
      if (e.button === 1) { e.preventDefault(); keepWidths(el); rove.send("rove:close", t.id); return; }
      if (e.button === 0 && !e.target.closest(".x, .snd")) { rove.send("rove:select", t.id); dragFrom(el, e); }
    });
    el.querySelector(".x").addEventListener("click", (e) => { if (e.pointerType === "mouse") keepWidths(el); rove.send("rove:close", t.id); });
    el.addEventListener("contextmenu", (e) => { e.preventDefault(); rove.send("rove:tab-menu", Number(el.dataset.id)); });
    el.querySelector(".snd").addEventListener("click", () => rove.send("rove:mute", Number(el.dataset.id)));
  }
  const snd = el.querySelector(".snd");
  snd.hidden = !t.sound;
  if (snd.dataset.k !== (t.sound || "")) {
    snd.dataset.k = t.sound || "";
    snd.innerHTML = t.sound ? icon(t.sound === "muted" ? "mute" : "sound") : "";
    const say = t.sound === "muted" ? "탭 소리 켜기" : "탭 소리 끄기";
    snd.setAttribute("aria-label", say);
    snd.title = say;
  }
  el.classList.toggle("muted", t.sound === "muted");
  el.classList.toggle("shown", !!t.shown);
  el.classList.toggle("asleep", !!t.asleep);
  el.classList.toggle("pinned", !!t.pinned);
  el.classList.toggle("paired", (state.paired || []).includes(t.id));
  const ic = el.querySelector(".ic");
  el.classList.toggle("crashed", !!t.crashed);
  // a stopped page shows on its tab, as Chrome's sad tab, so it is seen before it is chosen
  const want = t.crashed ? "alarm" : t.loading ? "spin" : t.favicon ? "img:" + t.favicon : "globe";
  if (ic.dataset.k !== want) {
    const loaded = ic.dataset.k === "spin";
    ic.dataset.k = want;
    if (t.crashed) ic.innerHTML = icon("alarm");
    else if (t.loading) ic.innerHTML = '<span class="spin"></span>';
    else if (t.favicon) {
      ic.innerHTML = "";
      const img = new Image(16, 16);
      img.alt = "";
      img.src = t.favicon;
      img.onerror = () => { ic.dataset.k = "globe"; ic.innerHTML = icon("globe"); };
      ic.append(img);
    } else ic.innerHTML = icon("globe");
    if (loaded) play(ic.firstElementChild, [{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "none" }], "open");
  }
  el.querySelector(".t").textContent = t.title || readable(t.url || "");
  const g = (state.groups || []).find((x) => x.id === t.group);
  el.title = (t.title || readable(t.url || "")) + (t.shown ? ` · ${t.shown}에 보이는 중` : "") + (t.crashed ? " · 멈춤" : "") + (t.asleep ? " · 자는 중" : "") + (t.pinned ? " · 고정" : "") + (g ? ` · ${g.name || state.colors[g.color]}` : "");
  el.setAttribute("aria-selected", String(t.id === state.active));
  return el;
}
// a tab group's label: a click folds and unfolds it, a right click names and colours it
function groupEl(g, count) {
  let el = tabsEl.querySelector(`.grp[data-g="${g.id}"]`);
  if (!el) {
    el = document.createElement("button");
    el.type = "button";
    el.className = "grp";
    el.dataset.g = g.id;
    el.innerHTML = `<i class="dot"></i><span class="n"></span><small class="c rk-num"></small>${icon("down")}`;
    el.addEventListener("click", () => rove.send("rove:group-fold", Number(el.dataset.g)));
    el.addEventListener("contextmenu", (e) => { e.preventDefault(); editGroup(Number(el.dataset.g)); });
  }
  const name = g.name || state.colors[g.color] || "묶음";
  el.dataset.color = g.color;
  el.classList.toggle("named", !!g.name);
  el.classList.toggle("folded", !!g.collapsed);
  el.querySelector(".n").textContent = state.vertical ? name : g.name;
  el.querySelector(".c").textContent = g.collapsed ? String(count) : "";
  el.setAttribute("aria-expanded", String(!g.collapsed));
  el.setAttribute("aria-label", `묶음 ${name} · 탭 ${count}개`);
  el.title = `${name} · 탭 ${count}개`;
  return el;
}
let editWanted = null; // a group just made: its name is asked for once its label is drawn
function editGroup(id) {
  const el = tabsEl.querySelector(`.grp[data-g="${id}"]`);
  if (!el) { editWanted = id; return; }
  editWanted = null;
  const r = el.getBoundingClientRect();
  rove.send("rove:overlay", state.vertical ? { kind: "group", id, x: Math.round(r.right + 6), y: Math.round(r.top) } : { kind: "group", id, x: Math.round(r.left), y: Math.round(r.bottom + 6) });
}
rove.on("rove:edit-group", (id) => editGroup(id));

// dragging a tab along the strip (down it, when the tabs are at the left):
// past the middle of another, it takes that place. A folded group's tabs are
// where its label is.
let dragging = null; // { id, p, on, was (the tab in front when it was pressed), side, grab (the pointer from the tab's start), now }
// where a tab or label sits in the strip, whatever is moving over it just now
const start = (el) => { const r = tabsEl.getBoundingClientRect(); return state.vertical ? r.top + el.offsetTop - tabsEl.scrollTop : r.left + el.offsetLeft - tabsEl.scrollLeft; };
const long = (el) => (state.vertical ? el.offsetHeight : el.offsetWidth);
// the tab held stays under the pointer, inside the strip; the others make room (glide)
function follow() {
  const me = tabsEl.querySelector(`.tab[data-id="${dragging.id}"]`);
  if (!me) return;
  const from = state.vertical ? tabsEl.getBoundingClientRect().top : tabsEl.getBoundingClientRect().left;
  const room = Math.max(0, long(tabsEl) - long(me));
  const by = Math.round(Math.max(from, Math.min(from + room, dragging.now - dragging.grab)) - start(me));
  me.style.translate = state.vertical ? `0 ${by}px` : `${by}px 0`;
}
function dragFrom(el, e) {
  const v = !!state.vertical;
  const at = (ev) => (v ? ev.clientY : ev.clientX);
  const mid = (x) => start(x) + long(x) / 2;
  const off = parseFloat(getComputedStyle(el).translate.split(" ")[v ? 1 : 0]) || 0; // still on its way: held where it is seen
  dragging = { id: Number(el.dataset.id), p: at(e), on: false, was: state.active, grab: at(e) - start(el) - off, now: at(e) };
  const move = (ev) => {
    if (!dragging) return;
    if (!dragging.on && Math.abs(at(ev) - dragging.p) < 5) return;
    if (!dragging.on) for (const a of tabsEl.querySelector(`.tab[data-id="${dragging.id}"]`)?.getAnimations() || []) if (a.id === "glide") a.cancel();
    dragging.on = true;
    dragging.now = at(ev);
    const me = tabsEl.querySelector(`.tab[data-id="${dragging.id}"]`);
    if (!me) return;
    me.classList.add("dragging");
    follow();
    const others = state.tabs.filter((t) => t.id !== dragging.id).map((t) => {
      const te = tabsEl.querySelector(`.tab[data-id="${t.id}"]`);
      const ref = te && !te.classList.contains("folded") ? te : tabsEl.querySelector(`.grp[data-g="${t.group}"]`) || te;
      return ref ? mid(ref) : -Infinity;
    });
    const side = edge(ev, dragging);
    if (side !== dragging.side) { dragging.side = side; rove.send("rove:overlay", side ? { kind: "splitdrop", side, id: dragging.id, was: dragging.was } : null); }
    if (away(ev)) return; // out over the page: the strip keeps its order
    const to = others.filter((m) => m < at(ev)).length;
    if (to !== state.tabs.findIndex((t) => t.id === dragging.id)) rove.send("rove:move", dragging.id, to);
  };
  const up = (ev) => {
    const me = tabsEl.querySelector(".dragging");
    me?.classList.remove("dragging");
    if (me?.style.translate) { const from = me.style.translate; me.style.translate = ""; play(me, [{ translate: from }, { translate: "0 0" }], "move", "glide"); }
    const d = dragging;
    dragging = null;
    if (d?.side) rove.send("rove:overlay", null);
    if (d?.on && d.side) rove.send("rove:split-drop", d.id, d.side, d.was);
    else if (d?.on && away(ev)) rove.send("rove:tear", d.id, ev.screenX, ev.screenY);
    removeEventListener("mousemove", move);
    removeEventListener("mouseup", up);
  };
  addEventListener("mousemove", move);
  addEventListener("mouseup", up);
}
// let go well away from the tabs (or out of the window): the tab goes to a window of its own
function away(ev) {
  if (ev.clientX < 0 || ev.clientY < 0 || ev.clientX >= innerWidth || ev.clientY >= innerHeight) return true;
  return state.vertical ? ev.clientX > (state.frame?.left || 240) + 60 : ev.clientY > 84 + 40;
}
// held at the page's left or right edge (Brave's split view drag and drop): let go, the tab is
// side by side with the one that was in front when it was pressed (pressing it brings it to the
// front), on that side. Not when it was the one in front, not in full screen.
function edge(ev, { id, was }) {
  const f = state.frame || { top: 84, left: 0 };
  const w = innerWidth - f.left, zone = Math.min(200, Math.max(80, w * 0.18));
  if (state.full || id === was || !state.tabs.some((t) => t.id === was) || w < 2 * 320 + 4 || ev.clientY < f.top || ev.clientY >= innerHeight) return null;
  if (ev.clientX >= f.left && ev.clientX < f.left + zone) return "left";
  if (ev.clientX >= innerWidth - zone && ev.clientX < innerWidth) return "right";
  return null;
}
let shownActive = null; // the tab the strip last scrolled to
let shownVertical = false, shownFolded = false;
// across: bring the current tab into the strip (it may sit past the edge once tabs are at their 44px least)
function showChosen() {
  const sel = tabsEl.querySelector('.tab[aria-selected="true"]');
  if (!sel) return;
  if (state.vertical) { sel.scrollIntoView({ block: "nearest" }); return; }
  // where it stands, not where it is on its way: that pushed the whole strip along, and the × from under the pointer
  const left = sel.offsetLeft - tabsEl.scrollLeft, past = left + sel.offsetWidth - tabsEl.clientWidth;
  tabsEl.scrollLeft += left < 0 ? left : past > 0 ? past : 0;
}
// the strip before and after a change: a tab that moved glides, a new one comes in, the current
// tab's face travels from the tab before it. Read first, write after: one layout each.
const keyOf = (el) => (el.dataset.id ? "t" + el.dataset.id : el.dataset.g ? "g" + el.dataset.g : el.id);
const strip = () => [...tabsEl.children, $("new"), $("sideNew")].filter((el) => el.offsetParent);
let shape = null; // the order, folds and current tab last drawn
function stood() {
  const was = new Map(strip().map((el) => [keyOf(el), el.getBoundingClientRect()]));
  const face = tabsEl.querySelector('.tab[aria-selected="true"] > .face');
  was.face = face?.offsetParent && face.getBoundingClientRect();
  for (const el of strip()) for (const a of el.getAnimations({ subtree: true })) if (a.id === "glide") a.cancel();
  return was;
}
// Only what is drawn is moved: a moving part with no box (a × or a name a thin tab leaves out) can not be
// left to the compositor, and has the whole page's styles worked out again at every frame.
const boxed = (el) => (el?.checkVisibility() ? el : null);
function glide(was) {
  const v = !!state.vertical;
  const now = strip().map((el) => {
    const from = was.get(keyOf(el)), isTab = el.classList.contains("tab");
    return [el, from, el.getBoundingClientRect(), boxed(el.querySelector(".x")), isTab, from ? [] : isTab ? [...el.querySelectorAll(":scope > :not(.face)")].filter(boxed) : [el]];
  });
  for (const [el, from, to, x, isTab, parts] of now) {
    const held = dragging?.on && Number(el.dataset.id) === dragging.id;
    const dx = from ? from.left - to.left : 0, dy = from ? from.top - to.top : 0;
    if (held) continue;
    if (!from) {
      const near = v ? "0 -8px" : "-10px 0";
      for (const part of parts) play(part, [{ opacity: 0, translate: near }, { opacity: 1, translate: "0 0" }], "move", isTab ? "come" : "glide"); // (another tab opened meanwhile lets a tab's parts finish: stood. A group's name is moved itself)
    } else if (dx || dy) play(el, [{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], "move", "glide");
    // the × coming under the pointer is there from the start: the next press in the same place closes the next tab
    const under = byHand() && pressed.clientX >= to.left && pressed.clientX < to.right && pressed.clientY >= to.top && pressed.clientY < to.bottom;
    if (from && under && (dx || dy)) play(x, [{ translate: `${-dx}px ${-dy}px` }, { translate: "0 0" }], "move", "glide");
    const face = el.getAttribute("aria-selected") === "true" && el.querySelector(".face");
    if (!face) continue;
    if (from && !under && from.width !== to.width) play(x, [{ translate: `${from.width - to.width}px 0` }, { translate: "0 0" }], "move", "glide"); // with its face's edge
    // its own way on top of its tab's: the two add up to a straight line from the old place
    const same = was.active === el.dataset.id;
    if (was.face && (same || byHand())) {
      const fx = was.face.left - to.left - dx, fy = was.face.top - to.top - dy;
      if (fx || fy || was.face.width !== to.width) play(face, [{ translate: `${fx}px ${fy}px`, width: `${was.face.width}px`, height: `${was.face.height}px` }, { translate: "0 0", width: `${to.width}px`, height: `${to.height}px` }], "move", "glide");
    } else if (!from) play(face, [{ opacity: 0, scale: ".92" }, { opacity: 1, scale: "1" }], "open", "glide");
  }
}
// Closed with the mouse, the tabs keep their width till it leaves the strip (Chrome's way): the next
// one's × comes to where the pointer is. After the last one the rest widen up to it instead.
let kept = null; // { width, count, last: the last tab's id while it is being closed, end: where it ended }
let letGo = 0;
const loose = () => [...tabsEl.querySelectorAll(".tab:not(.pinned, .folded)")]; // the tabs that share the room
const endOf = (el) => el.offsetLeft + el.offsetWidth - tabsEl.scrollLeft;
function keepWidths(el) {
  if (state.vertical || el.classList.contains("pinned")) return;
  const all = loose();
  kept = { width: el.getBoundingClientRect().width, count: all.length, last: all.at(-1) === el ? Number(el.dataset.id) : null, end: endOf(el) };
}
function setWidths() {
  const all = kept ? loose() : [];
  if (kept && (state.vertical || all.length > kept.count)) kept = null; // one more (new, or out of a fold): they share again
  const put = () => tabsEl.style.setProperty("--kept", `${kept.width}px`);
  tabsEl.classList.toggle("kept", !!kept);
  if (!kept) return;
  put();
  kept.count = all.length;
  if (!kept.last || state.tabs.some((t) => t.id === kept.last)) return;
  kept.last = null;
  if (!all.length) return;
  kept.width = Math.min(220, kept.width + (kept.end - endOf(all.at(-1))) / all.length);
  put();
}
function shareWidths() { if (!kept) return; kept = null; shape = "let go"; drawTabs(); }
const stripEl = document.querySelector(".strip");
stripEl.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") letGo = setTimeout(shareWidths, 300); });
stripEl.addEventListener("pointerenter", () => clearTimeout(letGo));
addEventListener("resize", shareWidths);
function drawTabs() {
  const v = !!state.vertical;
  const next = JSON.stringify([v, !!state.narrow, state.active, state.tabs.map((t) => [t.id, !!t.pinned, t.group]), (state.groups || []).map((g) => [g.id, !!g.collapsed, g.name])]);
  const list = `${v}${!!state.narrow}`;
  // not the first time, nor when the whole list goes to the other side
  const was = shape && shape !== next && tabsEl.dataset.list === list && !calm.matches ? stood() : null;
  if (was) was.active = tabsEl.querySelector('.tab[aria-selected="true"]')?.dataset.id;
  if (shape !== next) stir();
  drew(shape !== next);
  shape = next;
  tabsEl.dataset.list = list;
  // a private window says so, at the left of the top row
  const priv = $("priv");
  priv.hidden = !state.private;
  document.body.classList.toggle("private", !!state.private);
  const spot = v ? document.querySelector(".tools") : document.querySelector(".strip");
  if (priv.parentElement !== spot) { if (v) spot.prepend(priv); else document.querySelector(".mark").after(priv); }
  document.body.classList.toggle("vertical", v);
  $("side").hidden = !v;
  $("side").classList.toggle("narrow", v && !!state.narrow);
  $("side").classList.toggle("tucked", v && !!state.narrow && !!state.hideFolded);
  const fold = $("sideFold");
  const say = state.narrow ? "탭 이름 보이기" : "탭을 아이콘만";
  fold.setAttribute("aria-label", say);
  fold.title = say;
  // the same list, in the strip or at the left
  const home = v ? $("sidelist") : $("tabs-home");
  if (tabsEl.parentElement !== home) home.append(tabsEl);
  const groups = new Map((state.groups || []).map((g) => [g.id, g]));
  const els = [];
  let last = null;
  state.tabs.forEach((t, i) => {
    const g = groups.get(t.group) || null;
    if (g && t.group !== last) els.push(groupEl(g, state.tabs.filter((x) => x.group === g.id).length));
    last = g ? t.group : null;
    const el = tabEl(t);
    el.classList.toggle("ing", !!g);
    el.classList.toggle("folded", !!g?.collapsed);
    el.classList.toggle("gend", !!g && state.tabs[i + 1]?.group !== t.group);
    if (g) el.dataset.color = g.color; else delete el.dataset.color;
    els.push(el);
  });
  els.forEach((el, i) => { if (tabsEl.children[i] !== el) tabsEl.insertBefore(el, tabsEl.children[i] || null); });
  while (tabsEl.children.length > els.length) tabsEl.lastChild.remove();
  setWidths();
  if (dragging?.on) follow();
  if (was) {
    markNarrow(); // before it is measured: which parts a tab shows goes by it
    // scrolled first: the way there is measured after it (and not again on the way: below)
    if (state.active !== shownActive) { showChosen(); shownActive = state.active; }
    glide(was);
  }
  if (editWanted) editGroup(editWanted);
  requestAnimationFrame(() => {
    markNarrow();
    // when it changes (or the list moves to the left or top), not on every redraw: a list scrolled by hand stays
    const folded = v && !!state.narrow;
    if (state.active !== shownActive || v !== shownVertical || folded !== shownFolded) showChosen();
    shownActive = state.active;
    shownVertical = v;
    shownFolded = folded;
    markEdges();
    markSide();
  });
}
// tabs too thin for a name: the mark alone. Also as the window is made smaller, with nothing drawn again
function markNarrow() {
  const first = loose()[0], narrow = !state.vertical && !!first && first.getBoundingClientRect().width < 96;
  for (const el of tabsEl.children) el.classList.toggle("narrow", narrow);
}
// tabs past an edge of the strip (it scrolls with no bar): that edge fades, so they are seen to be there
function markEdges() {
  // to where the last tab stands: scrollWidth counts what is still gliding past it
  const across = !state.vertical, x = tabsEl.scrollLeft, last = [...tabsEl.children].findLast((el) => el.offsetWidth);
  tabsEl.classList.toggle("more-left", across && x > 0);
  tabsEl.classList.toggle("more-right", across && !!last && x + tabsEl.clientWidth < last.offsetLeft + last.offsetWidth - 1);
}
tabsEl.addEventListener("scroll", markEdges, { passive: true });
// the same for the folded list at the left, which scrolls with no bar (ui.css .side.narrow .sidelist)
const sideList = $("sidelist");
function markSide() {
  const folded = $("side").classList.contains("narrow"), y = sideList.scrollTop;
  sideList.classList.toggle("more-up", folded && y > 0);
  sideList.classList.toggle("more-down", folded && y + sideList.clientHeight < sideList.scrollHeight - 1);
}
sideList.addEventListener("scroll", markSide, { passive: true });
new ResizeObserver(markSide).observe(sideList);
// and when the strip narrows (the window made smaller)
let stripWidth = 0;
new ResizeObserver(() => { markNarrow(); if (tabsEl.clientWidth < stripWidth) showChosen(); stripWidth = tabsEl.clientWidth; markEdges(); }).observe(tabsEl);
// a plain wheel over the strip moves it sideways
tabsEl.addEventListener("wheel", (e) => { if (state.vertical || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; tabsEl.scrollLeft += e.deltaY; e.preventDefault(); }, { passive: false });
// extensions' buttons past their 40% (ui.css .actions) scroll the same way, their cut edge faded;
// a button added or removed changes no box size, so the list itself is watched too
const actionsEl = $("actions");
function markActions() {
  const x = actionsEl.scrollLeft;
  actionsEl.classList.toggle("more-left", x > 0);
  actionsEl.classList.toggle("more-right", x + actionsEl.clientWidth < actionsEl.scrollWidth - 1);
  if (actionsEl.shadowRoot && !actionsEl.watched) { actionsEl.watched = true; new MutationObserver(markActions).observe(actionsEl.shadowRoot, { childList: true }); }
}
actionsEl.addEventListener("scroll", markActions, { passive: true });
new ResizeObserver(markActions).observe(actionsEl);
actionsEl.addEventListener("wheel", (e) => { if (!e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; actionsEl.scrollLeft += e.deltaY; e.preventDefault(); }, { passive: false });
$("sideNew").addEventListener("click", () => rove.send("rove:new-tab"));
$("sideFold").addEventListener("click", () => rove.send("rove:narrow", !state.narrow));
// folded to icons: the pointer resting on them a moment shows the names (laid over the page, ui/overlay.js)
let peekWait = 0;
function peekSoon(e, ms) {
  if (!state.vertical || !state.narrow || e.buttons) return;
  clearTimeout(peekWait);
  peekWait = setTimeout(() => { const r = $("side").getBoundingClientRect(); rove.send("rove:peek", { y: r.top, height: r.height }, $("sidelist").scrollTop); }, ms);
}
$("sidelist").addEventListener("mouseenter", (e) => peekSoon(e, 400));
$("sidelist").addEventListener("mouseleave", () => clearTimeout(peekWait));
// folded and hidden: only an edge is left, and the pointer on it is asking for the tabs (Brave)
$("side").addEventListener("mouseenter", (e) => { if (state.hideFolded) peekSoon(e, 150); });
$("side").addEventListener("mouseleave", () => clearTimeout(peekWait));
$("sidelist").addEventListener("mousedown", () => clearTimeout(peekWait));

// ---- the toolbar --------------------------------------------------------------
const url = $("url");
// %EC%84%9C%EC%9A%B8 reads as 서울; what would change the address when typed
// back (/ ? # & = + % and spaces), controls and invisible or bidi marks stay escaped.
const RESERVED = /[%/?#&=+;:@$,[\]\\^`{|}<>"' ]/;
const HIDDEN = [[0, 0x1f], [0x7f, 0xa0], [0xad, 0xad], [0x61c, 0x61c], [0x115f, 0x1160], [0x180e, 0x180e], [0x2000, 0x200f], [0x2028, 0x202f], [0x205f, 0x206f], [0x3000, 0x3000], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff0, 0xffff], [0xe0000, 0xe0fff]];
const bytes = new TextEncoder();
const keep = (c) => RESERVED.test(c) || HIDDEN.some(([a, b]) => c.codePointAt(0) >= a && c.codePointAt(0) <= b);
function readable(u) {
  if (!/^(https?|file):\/\//i.test(u)) return u;
  const at = u.indexOf("/", u.indexOf("//") + 2);
  if (at < 0) return u;
  return u.slice(0, at) + u.slice(at).replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    let text;
    try { text = decodeURIComponent(run); } catch { return run; } // not UTF-8: leave it
    return [...text].map((c) => (keep(c) ? [...bytes.encode(c)].map((b) => "%" + b.toString(16).toUpperCase().padStart(2, "0")).join("") : c)).join("");
  });
}
const shown = (u) => readable((u || "").replace(/^rove:\/\/ui\/newtab\.html$/, ""));
// copying the whole, untouched address gives the real one
for (const kind of ["copy", "cut"]) url.addEventListener(kind, (e) => {
  const t = state.tabs.find((x) => x.id === state.active);
  if (!t?.url || url.value !== shown(t.url) || url.value === t.url) return;
  if (url.selectionStart !== 0 || url.selectionEnd !== url.value.length) return;
  e.preventDefault();
  e.clipboardData.setData("text/plain", t.url);
  if (kind === "cut") url.value = "";
});
// the address as it reads when not typed in: scheme and path quieter, the host in full
function paintShown() {
  const m = !editing && /^(https?:\/\/)([^/?#]+)(.*)$/i.exec(url.value);
  $("address").classList.toggle("showing", !!m);
  if (!m) { $("shown").replaceChildren(); return; }
  const host = document.createElement("b");
  host.textContent = m[2];
  $("shown").replaceChildren(m[1], host, m[3]);
}
// the icon before the address: the page's lock or globe; once something else is typed, what Enter
// will do (as Chrome, Brave) — a lock beside typed words read as if they were a safe site
let leadIcon = "";
let starAt = ""; // the tab and page the star was last drawn for: it pops when that page is kept, not when another tab is chosen
function drawLead() {
  const u = state.tabs.find((x) => x.id === state.active)?.url || "";
  const typed = editing && url.value !== shown(u);
  const name = typed ? (suggestShown && items[sel] && items[sel].kind !== "search" ? "globe" : "search") : /^https:/.test(u) ? "lock" : "globe";
  if (name !== leadIcon) { $("lead").innerHTML = icon(name); leadIcon = name; }
  $("lead").classList.toggle("plain", !typed && /^http:/.test(u) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(u));
  $("lead").disabled = typed || !/^(https?|file):/.test(u);
}
let toolsOf = null; // the tab the buttons were last drawn for
function drawTools() {
  const t = state.tabs.find((x) => x.id === state.active);
  // extensions: the normal windows only; their buttons show what they say for the tab in front
  $("actions").hidden = !!state.private;
  if (state.page != null && $("actions").getAttribute("tab") !== String(state.page)) $("actions").setAttribute("tab", String(state.page));
  $("back").disabled = !state.canBack;
  $("forward").disabled = !state.canForward;
  const loading = !!t?.loading;
  mark($("reload"), loading ? "close" : "refresh", toolsOf === state.active);
  toolsOf = state.active;
  $("reload").setAttribute("aria-label", loading ? "멈추기" : "새로 고침");
  $("reload").title = loading ? "멈추기" : "새로 고침";
  if (document.activeElement !== url) editing = false;
  if (!editing) url.value = shown(t?.url);
  paintShown();
  drawLead();
  const at = `${state.active} ${t?.url}`;
  if (state.starred && starAt === at && !$("star").classList.contains("on")) play($("star").firstElementChild, [{ transform: "scale(.5)" }, { transform: "scale(1.2)", offset: .45 }, { transform: "none" }], "move");
  starAt = at;
  $("star").classList.toggle("on", !!state.starred);
  $("star").setAttribute("aria-pressed", String(!!state.starred));
  $("star").hidden = !/^https?:/.test(t?.url || "");
  $("read").hidden = !(t?.readable || t?.reader);
  $("read").classList.toggle("on", !!t?.reader);
  $("read").setAttribute("aria-pressed", String(!!t?.reader));
  const a = state.account, known = !!a?.user;
  $("account").hidden = !a;
  $("face").hidden = !known;
  $("account").classList.toggle("known", known);
  // the login has ended, or this PC's bookmarks are another account's: it waits for the user
  $("account").classList.toggle("asks", !!a && ((a.on && a.live === "out") || a.stopped || !!a.other || a.fail === "clear"));
  $("account").title = known ? `Robin 계정 · ${a.display || a.user}` : "Robin 계정";
  if (known) drawFace($("face"), a);
  const p = state.pass;
  $("pass").classList.toggle("on", !!p?.count);
  $("pass").title = p?.count ? `RobinPass · ${p.count}` : "RobinPass (Ctrl+Shift+L)";
  const dl = state.downloads || [];
  const going = dl.filter((d) => d.state === "progressing");
  $("downloads").hidden = !dl.length;
  $("downloads").classList.toggle("going", going.length > 0);
  const total = going.reduce((a, d) => a + (d.total || 0), 0);
  const got = going.reduce((a, d) => a + (d.received || 0), 0);
  $("downloads").style.setProperty("--p", total ? `${Math.round((got / total) * 100)}%` : "30%");
  const ready = state.update?.ready;
  $("newver").hidden = !ready;
  if (ready) $("newver").title = `Rove ${ready}`;
  // closed with the keyboard in it (Escape, ×): the page has the keyboard again
  if (!state.findOpen && $("find").contains(document.activeElement)) rove.send("rove:find-left");
  $("find").hidden = !state.findOpen;
  drawAsk();
  drawSplit();
  $("gone").hidden = !t?.crashed;
  const f = state.frame || { top: 84, left: 0 };
  $("gone").style.top = `${f.top}px`;
  $("gone").style.left = `${f.left}px`;
  document.body.style.setProperty("--side", `${f.full ? 0 : f.left}px`);
  document.body.classList.toggle("full", !!state.full);
}

// ---- two tabs side by side: which is in front (a line over it), and the gap between ----
const GAP = 4;
function drawSplit() {
  const s = state.split;
  const el = $("split");
  el.hidden = !s || !!state.full;
  if (el.hidden) return;
  const f = state.frame || { top: 84, left: 0 };
  const left = Math.round((innerWidth - f.left - GAP) * s.ratio);
  el.style.top = `${f.top}px`;
  el.style.left = `${f.left}px`;
  el.style.setProperty("--left", `${left}px`);
  el.classList.toggle("right", state.active === s.b);
  for (const [k, id] of [["l", s.a], ["r", s.b]]) {
    const t = state.tabs.find((x) => x.id === id), i = el.querySelector(`.${k}`);
    i.textContent = /^https?:\/\/([^/?#]+)/i.exec(t?.url || "")?.[1] || t?.title || "";
    i.dataset.id = id;
  }
}
for (const i of $("split").querySelectorAll("i")) i.addEventListener("click", () => rove.send("rove:select", Number(i.dataset.id)));
$("gap").addEventListener("mousedown", (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  // the pages would take the pointer: the overlay holds it while dragging
  rove.send("rove:overlay", { kind: "splitdrag" });
});
$("read").addEventListener("click", () => rove.send("rove:read"));

// ---- the ask bar: a site's question, or a program coming down ----------------------
const WHAT = { camera: "카메라", microphone: "마이크", location: "위치", notifications: "알림", clipboard: "클립보드 읽기", midi: "MIDI 기기", popups: "팝업" };
const RUNS = { program: "실행 파일", script: "스크립트", disk: "디스크 이미지" };
const once = (a) => (a?.kind === "site" && a.what[0] === "external") || a?.kind === "extension";
let askShown = null;
function drawAsk() {
  const a = state.ask;
  if (!a && document.hasFocus() && $("ask").contains(document.activeElement)) rove.send("rove:focus-tab"); // answered: the page has the keys again
  $("ask").hidden = !a;
  if (!a) { askShown = null; return; }
  const key = JSON.stringify(a);
  if (askShown === key) return;
  askShown = key;
  fillAsk(a);
  // a narrow window cuts the line with …: the whole of it on hover
  $("askWho").title = $("askWho").textContent;
  $("askWhat").title = $("askWhat").textContent;
}
// what of Rove's own an extension asks for (extension-own.cjs ASK)
const DATA = { history: "방문 기록", topSites: "자주 가는 사이트", bookmarks: "즐겨찾기", downloads: "내려받기" };
// and what else one asks for later (extension-api.cjs LATER)
const MORE = { tabs: "모든 탭의 주소 보기", webNavigation: "모든 탭의 주소 보기", sessions: "닫은 탭 보고 다시 열기", tabGroups: "탭 묶음 바꾸기", notifications: "알림 보내기", nativeMessaging: "이 PC의 프로그램과 주고받기" };
const ofSites = (hosts) => hosts.length && `${hosts.slice(0, 2).map((h) => h.replace(/^\*\./, "")).join("·")}${hosts.length > 2 ? ` 외 ${hosts.length - 2}곳` : ""}의 내용을 읽고 바꿀 수 있음`;
const ofRove = (names) => { const all = Object.keys(DATA).filter((n) => names.includes(n)).map((n) => DATA[n]); return all.length && `${all.join("·")}${all.at(-1) === DATA.history ? "을" : "를"} 보고 바꿀 수 있음`; };
// what each question says: icon, who, what, no, yes; without: its buttons not shown
const ASKS = {
  // the first run: 기본 브라우저로 and 가져오기, whichever is left to do
  welcome: (a) => ({ icon: "globe", who: "Rove", what: [!state.isDefault && !a.madeDefault && "기본 브라우저 아님", a.from && `즐겨찾기 ${a.from} 가져올 수 있음`],
    no: "가져오기", yes: "기본 브라우저로", without: [!a.from && "askNo", (state.isDefault || a.madeDefault) && "askYes"] }),
  // a blocker (declarativeNetRequest) installs but would block nothing: said before it is added. The warnings
  // first, reading every site before anything: a narrow window cuts the end of the line
  // use: it is here already, and calls for one of these the first time
  extension: (a) => ({ warn: a.wontBlock, icon: a.wontBlock ? "alarm" : a.use ? "lock" : "plus", who: a.name,
    what: [a.allSites && "모든 사이트의 내용을 읽고 바꿀 수 있음", ofSites(a.sites), a.wontBlock && "광고·요청 막기는 작동 안 함", ofRove(a.data), ...new Set(a.data.map((n) => MORE[n])), "확장 프로그램"], no: a.use ? "차단" : "취소", yes: a.use ? "허용" : "추가", without: ["askShut"] }),
  // a page that answers nothing, while another was asked for in its tab
  stuck: (a) => ({ warn: true, icon: "alarm", what: ["응답 없음", a.shared && `같은 사이트 탭 ${a.shared}개도 함께 끝남`], no: "기다리기", yes: "페이지 끝내기", without: ["askShut"] }),
  // a login just sent: RobinPass offers to keep it (main has the password, not this page)
  pass: (a) => ({ warn: a.error, icon: a.error ? "alarm" : "key", what: [a.error || `RobinPass에 저장 · ${a.name || "사용자 이름 없음"}`], no: "안 함", yes: a.error ? "다시" : "저장", without: ["askShut"] }),
  download: (a) => ({ warn: true, icon: "alarm", who: a.name, what: [a.host, RUNS[a.what[0]]], no: "버리기", danger: true, yes: "받기", without: ["askShut"] }),
  site: (a) => (once(a) ? { icon: "out", what: [`${a.scheme}: 링크를 다른 앱으로`], no: "취소", yes: "열기", without: ["askShut"] }
    : { icon: "lock", what: a.what[0] === "popups" ? [`팝업 ${a.count}개 막음`] : a.what.map((k) => WHAT[k] || k), no: "차단", yes: "허용", without: [] }),
};
function fillAsk(a) {
  const q = ASKS[a.kind](a);
  $("ask").classList.toggle("warn", !!q.warn);
  $("askIcon").innerHTML = `<use href="#rk-i-${q.icon}"/>`;
  $("askWho").textContent = q.who ?? a.host;
  $("askWhat").textContent = q.what.filter(Boolean).join(" · ");
  $("askNo").textContent = q.no;
  $("askNo").classList.toggle("rk-btn--danger", !!q.danger);
  $("askYes").textContent = q.yes;
  for (const id of ["askNo", "askYes", "askShut"]) $(id).hidden = q.without.includes(id);
  $("askShut").title = $("askShut").ariaLabel = a.kind === "welcome" ? "닫기" : "이번만 거절";
  // 이번만 허용: a site's own question only; 늘 열기: a link to another app
  $("askOnce").hidden = a.kind !== "site" || once(a);
  $("askAlways").hidden = a.kind !== "site" || !once(a) || !a.keepable;
}
// one question may go and the next take its buttons between a press and its release: the answer is
// for the question that was pressed
let askPress = null;
for (const press of ["pointerdown", "keydown"]) $("ask").addEventListener(press, (e) => {
  if (e.repeat && (e.key === "Enter" || e.key === " ")) return e.preventDefault(); // held down: one answer
  askPress = { id: state.ask?.id, by: e.type };
});
const askLeft = (by) => { if (askPress?.by === by) setTimeout(() => { askPress = null; }); }; // after its click
for (const end of ["pointerup", "pointercancel"]) addEventListener(end, () => askLeft("pointerdown"));
addEventListener("keyup", () => askLeft("keydown"));
function reply(yes, keep) {
  const a = state.ask, on = askPress;
  askPress = null;
  if (a && (!on || on.id === a.id)) rove.send("rove:answer", a.id, yes, keep);
}
$("askYes").addEventListener("click", () => reply(true, !once(state.ask)));
$("askNo").addEventListener("click", () => reply(false, !once(state.ask)));
$("askAlways").addEventListener("click", () => reply(true, true));
$("askShut").addEventListener("click", () => reply(false, false));
$("askOnce").addEventListener("click", () => reply(true, false));

rove.on("rove:state", (s) => { state = s; drawTabs(); drawTools(); });
// What was drawn and thrown away (styles, boxes) is cleared by JavaScript's collector, which goes by the
// 2 MB our scripts hold and lets 60 MB of it lie. So it is asked for by hand, once some has gathered and
// the hand and the strip have been still a while (it holds this page 10-30 ms): a collector told to run
// more by itself does it in the middle of a tab opening. The overlay (overlay.js) is in this process: it
// calls stir() and drew() too. (gc: main.cjs ourPage(); rs/ has none)
const ENOUGH = 40, STILL = 2000;
// The first comes soon after the start, whatever was drawn: the engine lets the room grow to a multiple of
// what the last clearing left, and before any it lets it grow far (36 tabs opened and closed: 93 MB instead
// of 57) and then stops the page longer
let drawn = ENOUGH, sweep = 0;
let stirred = 0; // the last key or pointer, or change of the strip or of the window's size
function stir() { stirred = performance.now(); }
for (const kind of ["keydown", "pointerdown", "pointermove", "wheel", "resize"]) addEventListener(kind, stir, { capture: true, passive: true });
// much: a tab come, gone or chosen, a drawer drawn; without it, a title or an address
function drew(much) { drawn += much ? 4 : 1; if (drawn >= ENOUGH && !sweep && globalThis.gc) sweepWhenStill(); }
function sweepWhenStill() {
  // (the timeout: in a window that was resized once, no idle callback comes while nothing moves)
  sweep = setTimeout(() => requestIdleCallback(() => {
    if (performance.now() - stirred < STILL) { sweepWhenStill(); return; }
    sweep = drawn = 0;
    gc({ type: "major", execution: "async", flavor: "last-resort" }); // (the plain kind keeps the emptied room)
  }, { timeout: 1000 }), STILL);
}
rove.ask("rove:state").then((s) => { if (s) { state = s; drawTabs(); drawTools(); if (!document.activeElement.matches("input")) rove.send("rove:ready"); } })
  // the view over the pages (menus, suggestions), once this one is drawn: opened from here it shares this process
  .then(() => window.open("overlay.html"));

$("new").addEventListener("click", () => rove.send("rove:new-tab"));
$("back").addEventListener("click", () => rove.send("rove:back"));
$("forward").addEventListener("click", () => rove.send("rove:forward"));
$("reload").addEventListener("click", (e) => {
  const t = state.tabs.find((x) => x.id === state.active);
  if (t?.loading) rove.send("rove:stop"); else rove.send("rove:reload", e.shiftKey || e.ctrlKey);
});
$("home").addEventListener("click", () => rove.send("rove:home"));
$("star").addEventListener("click", () => rove.send("rove:star"));
// keyed: opened from the keyboard (Enter or Space on the button: a click with no detail, or the
// shortcut), the overlay is there at once
const keyed = (e) => e === true || e?.detail === 0;
function openPass(e) { const r = $("pass").getBoundingClientRect(); rove.send("rove:overlay", { kind: "pass", keyed: keyed(e), x: Math.round(r.right), y: Math.round(r.bottom + 6) }); }
$("pass").addEventListener("click", openPass);
rove.on("rove:pass-open", openPass);
$("lead").addEventListener("click", (e) => { const r = $("lead").getBoundingClientRect(); rove.send("rove:overlay", { kind: "site", keyed: keyed(e), x: Math.round(r.left), y: Math.round(r.bottom + 10) }); });
$("account").addEventListener("click", (e) => rove.send("rove:overlay", { kind: "account", keyed: keyed(e) }));
$("menu").addEventListener("click", (e) => rove.send("rove:overlay", { kind: "menu", keyed: keyed(e) }));
$("downloads").addEventListener("click", (e) => rove.send("rove:overlay", { kind: "drawer", panel: "downloads", keyed: keyed(e) }));
$("revive").addEventListener("click", () => rove.send("rove:reload"));
$("newver").addEventListener("click", () => rove.send("rove:relaunch"));
// pressed with the mouse these leave the keys with the page, as in Chrome: on the way out, after their own word (and
// after the press, not on it: a drag from the strip keeps going). An extension's popup is a window of its own
const LETS_GO = ".tab, .grp, #sideFold, #back, #forward, #reload, #home, #star, #read, #revive, #actions";
addEventListener("click", (e) => { if (!keyed(e) && e.target.closest(LETS_GO)) rove.send("rove:focus-tab"); });
// and so does a press on nothing: the bar's bare ground, a button that is off
addEventListener("pointerup", (e) => { if (e.pointerType === "mouse" && document.activeElement === document.body) rove.send("rove:focus-tab"); }, true);
rove.on("rove:page-focus", () => { if (!document.hasFocus()) document.activeElement.blur(); }); // the field left for the page is not where to come back to
// a window come back to with the keys on nothing (a menu was open when it was left, or its front tab changed): the page
rove.on("rove:window-focus", () => setTimeout(() => { if (document.hasFocus() && document.activeElement === document.body) rove.send("rove:focus-tab"); }, 50)); // (after a press on the address bar that brought it back)

// ---- the address bar ------------------------------------------------------------
let items = [];
let fill = false; // the last edit typed one more letter at the end (not a delete, not Hangul being put together): the rest may be filled
let filled = ""; // what was typed when the rest was filled in (the filled part is selected after it)
function suggest() {
  const r = $("address").getBoundingClientRect();
  sel = 0;
  rove.send("rove:suggest", url.value, { x: r.left, y: r.bottom + 4, width: r.width }, fill);
}
// the filled part taken back (Esc, Shift+Delete): what was typed stays
function unfill() {
  if (!filled || url.selectionStart !== filled.length || url.selectionEnd !== url.value.length) return false;
  url.value = filled; filled = "";
  return true;
}
url.addEventListener("focus", () => { editing = true; paintShown(); requestAnimationFrame(() => url.select()); });
url.addEventListener("input", (e) => {
  editing = true; paintShown(); filled = "";
  fill = e.inputType === "insertText" && !e.isComposing && url.selectionStart === url.value.length;
  if (url.value.trim()) suggest(); else close();
  drawLead();
});
url.addEventListener("blur", () => { setTimeout(() => { if (document.hasFocus() && document.activeElement === url) return; editing = false; close(); drawTools(); }, 150); });
url.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    if (!suggestShown) return;
    e.preventDefault();
    sel = Math.max(0, Math.min(items.length - 1, sel + (e.key === "ArrowDown" ? 1 : -1)));
    rove.send("rove:suggest-sel", sel);
    drawLead();
  } else if (e.key === "Enter" && (e.ctrlKey || e.altKey || e.shiftKey) && !e.isComposing) {
    // as Chrome, Brave: Ctrl+Enter adds www. and .com to a bare word, Alt+Enter opens a new tab, Shift a new window
    e.preventDefault();
    submit({ dotcom: e.ctrlKey && !e.altKey, how: e.shiftKey ? "window" : e.altKey ? "tab" : "" });
  } else if (e.key === "Delete" && e.shiftKey && suggestShown && items[sel]?.kind === "history") {
    // Shift+Delete on a history row: that page forgotten, as in Chrome (the row after it stays chosen)
    e.preventDefault();
    const at = sel;
    rove.send("rove:forget", items[sel].url);
    unfill(); fill = false; suggest(); sel = at;
  } else if (e.key === "Escape") {
    e.preventDefault();
    if (suggestShown) { unfill(); close(); return; }
    editing = false;
    drawTools();
    rove.send("rove:focus-page");
  }
});
$("address").addEventListener("submit", (e) => { e.preventDefault(); submit(); });
function submit({ dotcom = false, how = "" } = {}) {
  if (dotcom) unfill(); // what was typed, not the rest filled in
  const word = url.value.trim();
  const pick = !(dotcom && /^[^\s./:]+$/.test(word)) && suggestShown && items[sel];
  editing = false;
  close();
  if (pick && pick.kind !== "search" && pick.kind !== "go") rove.send("rove:open", pick.url, how || false, pick.tab);
  else if (word) rove.send("rove:go", dotcom && /^[^\s./:]+$/.test(word) ? `www.${word}.com` : url.value, how);
}
function close() { if (suggestShown) { suggestShown = false; rove.send("rove:overlay", null); } }
rove.on("rove:suggested", (list, typed, inline) => {
  items = list || []; suggestShown = items.length > 0;
  sel = Math.min(sel, Math.max(0, items.length - 1));
  if (sel) rove.send("rove:suggest-sel", sel);
  // still what was typed, the caret at its end: the rest filled in, selected (typing on replaces it)
  if (inline && url.value === typed && document.activeElement === url && url.selectionStart === typed.length) {
    url.value = typed + inline.slice(typed.length);
    url.setSelectionRange(typed.length, url.value.length);
    filled = typed;
  }
  drawLead();
});
rove.on("rove:overlay-closed", (kind) => { if (kind === "suggest") { suggestShown = false; drawLead(); } });
rove.on("rove:focus-address", (text) => {
  url.focus();
  if (text == null) { url.select(); return; }
  // after the focus handler's select (a frame later), so the caret stays after the text
  requestAnimationFrame(() => { url.value = text; url.setSelectionRange(text.length, text.length); close(); drawLead(); });
});

// ---- find in page -------------------------------------------------------------------
const findText = $("findText");
rove.on("rove:focus-find", () => { $("find").hidden = false; findText.focus(); findText.select(); if (findText.value) rove.send("rove:find", findText.value, true, false); });
findText.addEventListener("input", () => rove.send("rove:find", findText.value, true, false));
findText.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  if (e.key === "Enter") { e.preventDefault(); rove.send("rove:find", findText.value, !e.shiftKey, true); }
  if (e.key === "Escape") { e.preventDefault(); rove.send("rove:find-open", false); }
});
$("findNext").addEventListener("click", () => rove.send("rove:find", findText.value, true, true));
$("findPrev").addEventListener("click", () => rove.send("rove:find", findText.value, false, true));
$("findClose").addEventListener("click", () => rove.send("rove:find-open", false));
rove.on("rove:found", (found) => {
  const c = $("findCount"), { at, of } = found || {};
  if (!found) { c.textContent = ""; c.classList.remove("none"); return; }
  c.textContent = findText.value ? `${of ? at : 0}/${of}` : "";
  c.classList.toggle("none", !!findText.value && !of);
});
