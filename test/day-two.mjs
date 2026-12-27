// node test/drive.mjs test/day-two.mjs: another day in one go, with a mouse and keys sent as they come from the
// hand — two windows, vertical tabs, four extensions, a private window. Keys go where the keyboard was last given
// (a hidden window has no real focus: focus.mjs is the real one), and before each one the other window is made
// "the one in use", so what acts on the wrong window shows. A local server: no network. Prints ok or FAIL.
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash, generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import { join } from "node:path";
let port;
export async function before(home, runOnce) {
  const srv = createServer((q, a) => {
    if (q.url === "/file.bin") { a.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": "attachment; filename=two.bin" }); a.end(Buffer.alloc(3000)); return; }
    if (q.url.startsWith("/slow")) { setTimeout(() => { a.setHeader("content-type", "text/html; charset=utf-8"); a.end(`<title>${q.url}</title><h1>${q.url}</h1>`); }, 1500); return; }
    a.setHeader("content-type", "text/html; charset=utf-8");
    a.end(`<title>${q.url}</title><h1>${q.url}</h1><p>${"사과 ".repeat(q.url.length)}</p><a id=n href=/next>다음</a> <a id=f href=/file.bin>받기</a> <input id=i><div style="height:4000px"></div>`);
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r)); port = srv.address().port; srv.unref();
  const U = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 4; i++) {
    const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" });
    const id = [...createHash("sha256").update(der).digest("hex").slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
    const at = join(home, "Extensions", id, "1.0_0"); mkdirSync(at, { recursive: true });
    writeFileSync(join(at, "manifest.json"), JSON.stringify({ manifest_version: 3, name: `확장 ${i}`, version: "1.0", key: der.toString("base64"), permissions: ["storage", "tabs"],
      action: i === 0 ? { default_popup: "pop.html", default_title: "확장 0" } : { default_title: `확장 ${i}` },
      ...(i === 1 ? { commands: { _execute_action: { suggested_key: { default: "Alt+Shift+K" } } } } : {}),
      background: { service_worker: "worker.js" }, content_scripts: [{ matches: ["http://127.0.0.1/*"], js: ["page.js"], run_at: "document_start" }] }));
    writeFileSync(join(at, "pop.html"), `<!doctype html><title>pop</title><p id=p>…</p><script src=pop.js></script>`);
    writeFileSync(join(at, "pop.js"), `chrome.tabs.query({ active: true, currentWindow: true }).then((t) => { document.title = "pop:" + t.map((x) => x.title).join("+"); });`);
    writeFileSync(join(at, "page.js"), `document.documentElement.dataset.ext${i} = "on"; chrome.runtime.onMessage.addListener((m) => { document.documentElement.dataset["said${i}"] = m; });`);
    writeFileSync(join(at, "worker.js"), `globalThis.LOG = []; for (const ev of ["onCreated", "onRemoved", "onActivated", "onUpdated", "onAttached", "onDetached", "onMoved"]) chrome.tabs[ev]?.addListener((...a) => LOG.push([ev, ...a.map((x) => typeof x === "object" ? { id: x.id ?? x.tabId, w: x.windowId, closing: x.isWindowClosing } : x)]));
      chrome.action.onClicked.addListener((t) => { chrome.tabs.sendMessage(t.id, "clicked"); });`);
  }
  writeFileSync(join(home, "settings.json"), JSON.stringify({ welcomed: true, downloadDir: home }));
  writeFileSync(join(home, "tabs.json"), JSON.stringify({ windows: [
    { urls: [U + "/a1", U + "/a2", U + "/a3"], titles: ["/a1", "/a2", "/a3"], pinned: [false, false, false], group: [null, null, null], groups: [], active: 0 },
    { urls: [U + "/b1", U + "/b2"], titles: ["/b1", "/b2"], pinned: [false, false], group: [null, null], groups: [], active: 1 }] }));
  await runOnce(4500);
}
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
Object.assign(globalThis, process.mainModule.require("electron"));
globalThis.UNTIL = async (f, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return Date.now() - t; await sleep(40); } return -1; };
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.FOCUS = [];
globalThis.HEAR = (wc) => { if (wc.__h) return; wc.__h = 1; const f = wc.focus.bind(wc); wc.focus = () => { FOCUS.push(wc); f(); }; wc.isFocused = () => FOCUS.at(-1) === wc; }; // a hidden window has no real focus: the last given has it
const FRONT = (w) => { w.isFocused = () => true; }; BrowserWindow.getAllWindows().forEach(FRONT); app.on("browser-window-created", (e, w) => FRONT(w));
webContents.getAllWebContents().forEach(HEAR); app.on("web-contents-created", (e, wc) => HEAR(wc));
globalThis.ON = (w) => { R.use(w); return R.active; };
globalThis.ALIVE = () => R.windows.filter((w) => !w.gone);
globalThis.OTHER = (w) => ALIVE().find((x) => x !== w) || w;
// where w's keys go: the last view given them, if it is still there and seen; else the bar (what Chromium does when a focused view goes)
globalThis.KEYSAT = (w) => { const mine = FOCUS.filter((wc) => wc === w.win.webContents || wc === w.overlay?.webContents || w.tabs.some((t) => t.view.webContents === wc) || wc.__w === w); const last = mine.at(-1);
  if (!last || last.isDestroyed()) return { wc: w.win.webContents, at: "lost" };
  if (last === w.win.webContents) return { wc: last, at: "bar" };
  if (last === w.overlay?.webContents) return w.overlay.getVisible() ? { wc: last, at: "overlay" } : { wc: w.win.webContents, at: "lost" };
  const t = w.tabs.find((x) => x.view.webContents === last); return t?.view.getVisible() ? { wc: last, at: "page" } : { wc: w.win.webContents, at: "lost" }; };
const NAME = { Tab: "Tab", Enter: "Return", Space: "Space", Escape: "Escape", Down: "Down", Up: "Up" };
// a real key in window w: "Ctrl+Shift+T"; another window is "the one in use" meanwhile
globalThis.KEY = async (w, combo, rest = 250) => { const parts = combo.split("+"), k = parts.pop(), modifiers = parts.map((m) => ({ Ctrl: "control", Shift: "shift", Alt: "alt" })[m]); const { wc, at } = KEYSAT(w); R.use(OTHER(w));
  wc.sendInputEvent({ type: "keyDown", keyCode: k, modifiers }); if (!modifiers.includes("control") && !modifiers.includes("alt") && (k === "Space" || k === "Return" || k.length === 1)) wc.sendInputEvent({ type: "char", keyCode: k === "Return" ? "\\r" : k === "Space" ? " " : k, modifiers }); wc.sendInputEvent({ type: "keyUp", keyCode: k, modifiers }); if (rest) await sleep(rest); return at; };
globalThis.TYPE = async (w, text, gap = 25) => { for (const ch of text) { const { wc } = KEYSAT(w); R.use(OTHER(w)); wc.sendInputEvent({ type: "keyDown", keyCode: ch }); wc.sendInputEvent({ type: "char", keyCode: ch }); wc.sendInputEvent({ type: "keyUp", keyCode: ch }); if (gap) await sleep(gap); } };
globalThis.IN = (wc, js) => wc.executeJavaScript(js, true);
globalThis.BAR = (w, js) => IN(w.win.webContents, js); globalThis.OVER = (w, js) => IN(w.overlay.webContents, js); globalThis.PAGE = (w, js) => IN(ON(w).view.webContents, js);
globalThis.PRESS = async (w, wc, find, { button = "left", modifiers = [], rest = 350 } = {}) => { const p = await IN(wc, "(() => { const e = " + find + "; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; const top = e.getRootNode().elementFromPoint(x, y); return { x, y, hit: !!top && (e.contains(top) || top.contains(e)) }; })()");
  if (!p) return "none"; if (!p.hit) return "covered"; R.use(OTHER(w)); const m = { x: Math.round(p.x), y: Math.round(p.y), button, clickCount: 1, modifiers }; wc.sendInputEvent({ ...m, type: "mouseMove" }); wc.focus(); wc.sendInputEvent({ ...m, type: "mouseDown" }); wc.sendInputEvent({ ...m, type: "mouseUp" }); await sleep(rest); return "ok"; };
globalThis.CLICKBAR = (w, find, o) => PRESS(w, w.win.webContents, find, o); globalThis.CLICKOVER = (w, find, o) => PRESS(w, w.overlay.webContents, find, o); globalThis.CLICKPAGE = (w, find, o) => PRESS(w, ON(w).view.webContents, find, o);
globalThis.NAMES = (w) => w.tabs.map((t) => t.title); globalThis.SHOWN = (w) => BAR(w, "[...document.querySelectorAll('.tab')].map((t) => t.querySelector('.t')?.textContent.trim())");
globalThis.BTN = (i) => "[...document.getElementById('actions').shadowRoot.querySelectorAll('.action')].find((b) => (b.title || b.getAttribute('aria-label') || '').includes('확장 " + i + "'))";
globalThis.ASKEXT = async (js) => { const e = EXTS().find((x) => x.name === '확장 3'); const bw = globalThis.EXTWIN ??= new BrowserWindow({ show: false, webPreferences: { session: session.fromPartition("persist:rove") } }); if (!bw.__on) { bw.__on = 1; await bw.loadURL(e.url + "pop.html").catch(() => {}); } return bw.webContents.executeJavaScript(js + ".then((x) => x, (e) => 'ERR ' + e.message)"); };
globalThis.EXTS = () => session.fromPartition("persist:rove").extensions.getAllExtensions();
`;
export default [
  { js: H + `await UNTIL(() => ALIVE().length === 2 && ALIVE().every((w) => ON(w) && !ON(w).loading)); await sleep(1500); [globalThis.A, globalThis.B] = ALIVE(); globalThis.U = new URL(A.tabs[0].url).origin;
    const row = async (w) => ({ tabs: NAMES(w), shown: await SHOWN(w), front: ON(w).title, buttons: await BAR(w, "document.getElementById('actions').shadowRoot?.querySelectorAll('.action').length"), marks: Object.keys(await PAGE(w, "({ ...document.documentElement.dataset })")).filter((k) => /^ext/.test(k)).length });
    const a = await row(A), b = await row(B); return CHECK("morning: two windows back, the four extensions in both", a.tabs.join() === "/a1,/a2,/a3" && b.tabs.join() === "/b1,/b2" && b.front === "/b2" && a.buttons === 4 && b.buttons === 4 && a.marks === 4 && b.marks === 4 && a.shown.join() === a.tabs.join(), { a, b });` },
  { js: `ON(B).view.webContents.focus(); const n = B.tabs.length; await KEY(B, "Ctrl+T", 15); await TYPE(B, U.slice(7) + "/typed", 12); await KEY(B, "Return", 0); const ms = await UNTIL(() => ON(B).title === "/typed"); 
    return CHECK("a new tab in the second window, an address typed at once", ms >= 0 && B.tabs.length === n + 1 && A.tabs.length === 3, { ms, b: NAMES(B), a: NAMES(A), url: ON(B).url });` },
  { js: `await sleep(300); const at = await KEY(B, "Space", 500); return CHECK("the page opened with Enter scrolls with Space", (await PAGE(B, "scrollY")) > 100, { at, y: await PAGE(B, "scrollY") });` },
  { js: `const got = []; for (const [k, find] of [["Ctrl+H", "drawer"], ["Ctrl+Shift+A", "tabs"], ["Alt+F", "menu"], ["Ctrl+J", "drawer"]]) { ON(B).view.webContents.focus(); await PAGE(B, "scrollTo(0, 0)"); await KEY(B, k, 400); R.use(B); const on = R.overlayOn?.kind; const at1 = await KEY(B, "Escape", 400); R.use(B); const off = !R.overlayOn; const at = await KEY(B, "Space", 500); got.push({ k, on, at1, off, at, y: await PAGE(B, "scrollY"), bar: await BAR(B, "document.activeElement?.id") }); }
    return CHECK("history, tabs, the menu, downloads closed with Esc: the page has the keys", got.every((g) => g.on && g.off && g.y > 100), got);` },
  { js: `ON(A).view.webContents.focus(); const got = []; got.push(await CLICKBAR(A, "document.getElementById('menu')")); got.push(await CLICKOVER(A, "document.querySelector('[data-do=settings]')")); const rows = await OVER(A, "[...document.querySelectorAll('.pop.settings button')].map((b) => b.textContent.trim() + '|' + JSON.stringify({ ...b.dataset }))");
    got.push(await CLICKOVER(A, "document.querySelector('.pop.settings [data-vertical]')", { rest: 900 })); await KEY(A, "Escape", 500);
    const v = []; for (const w of [A, B]) v.push(await BAR(w, "({ v: document.body.classList.contains('vertical'), rows: [...document.querySelectorAll('#sidelist .tab')].map((t) => t.querySelector('.t').textContent.trim()) })"));
    return CHECK("vertical tabs from the first window's menu: both windows", v.every((x) => x.v) && v[0].rows.length === 3 && v[1].rows.length === 3, { got, v, rows });` },
  { js: `const c = await CLICKBAR(B, "document.querySelectorAll('#sidelist .tab')[0]"); const front = ON(B).title; const at = await KEY(B, "Space", 500); const y = await PAGE(B, "scrollY"); await KEY(B, "Ctrl+Tab"); const next = ON(B).title; const at2 = await KEY(B, "Space", 500);
    return CHECK("a tab pressed in the list, Space, Ctrl+Tab", front === "/b1" && y > 100 && next === "/b2" && ON(A).title === "/a1", { c, front, at, y, next, at2, a: ON(A).title });` },
  { js: `const tell = {}; for (const w of [A, B]) { const c = await CLICKBAR(w, BTN(2), { rest: 700 }); tell[w === A ? "A" : "B"] = { c, said: await PAGE(w, "document.documentElement.dataset.said2 || null") }; } 
    const c = [], title = []; for (const w of [B, A, B]) { w.win.emit("focus"); c.push(await CLICKBAR(w, BTN(0), { rest: 300 })); let pop = null; await UNTIL(() => { pop = BrowserWindow.getAllWindows().find((b) => b !== globalThis.EXTWIN && b.webContents.getURL().endsWith("/pop.html")); return pop?.webContents.getTitle().startsWith("pop:"); }); title.push(pop?.webContents.getTitle()); pop?.close(); await sleep(300); }
    return CHECK("an extension's button and popup: the tab of the window it is in", tell.A.said === "clicked" && tell.B.said === "clicked" && title.join() === "pop:/b2,pop:/a1,pop:/b2", { tell, c, title, front: ON(B).title });` },
  { js: `ON(A).view.webContents.focus(); const c = await KEY(A, "Alt+Shift+K", 900); return CHECK("an extension's shortcut: the window it is pressed in", (await PAGE(A, "document.documentElement.dataset.said1 || null")) === "clicked" && !(await PAGE(B, "document.documentElement.dataset.said1 || null")), { c, a: await PAGE(A, "document.documentElement.dataset.said1 || null") });` },
  { js: `const t = A.tabs[2]; const c = await CLICKBAR(A, "document.querySelectorAll('#sidelist .tab')[2]", { button: "right" }); const items = R.lastMenu.map((i) => i.label); const m = R.lastMenu.find((i) => i.label === "다른 창으로 옮기기"); R.use(B); m?.submenu[0].click(); await sleep(900);
    const at = KEYSAT(B).at; return CHECK("a tab moved to the other window from its menu", B.tabs.includes(t) && A.tabs.length === 2 && ON(B) === t && at === "page", { c, a: NAMES(A), b: NAMES(B), front: ON(B).title, at });` },
  { js: `const got = {}; got.moved = await ASKEXT("chrome.tabs.query({}).then((l) => l.map((t) => [t.title, t.windowId, t.index, t.active]))"); const ids = { A: A.win.id, B: B.win.id }; const want = [A, B].flatMap((w) => w.tabs.map((t, i) => [t.title, w.win.id, i, t === ON(w)])).sort().join(";");
    const awake = got.moved.filter((x) => !/^pop/.test(x[0])).sort().join(";"); return CHECK("chrome.tabs.query: the windows, places, names and front tabs as they are", awake === want, { want, awake });` },
  { js: `const pwBefore = ALIVE(); ON(B).view.webContents.focus(); await KEY(B, "Ctrl+Shift+N", 100); await UNTIL(() => ALIVE().length === 3); globalThis.P = ALIVE().find((w) => !pwBefore.includes(w)); await UNTIL(() => P.overlay && ON(P)); await sleep(900); const at = KEYSAT(P).at;
    await KEY(P, "Ctrl+L", 60); await TYPE(P, U.slice(7) + "/secret", 15); await KEY(P, "Return", 0); await UNTIL(() => ON(P).title === "/secret"); await sleep(400);
    const got = { at, priv: P.private, title: ON(P).title, vertical: await BAR(P, "document.body.classList.contains('vertical')"), marks: Object.keys(await PAGE(P, "({ ...document.documentElement.dataset })")).join(), buttons: await BAR(P, "document.getElementById('actions')?.shadowRoot?.querySelectorAll('.action').length ?? 0"), history: R.history.some((h) => /secret/.test(h.url)), a: NAMES(A).join(), b: NAMES(B).join(), seen: (await ASKEXT("chrome.tabs.query({}).then((l) => l.map((t) => t.url))")).filter((u) => /secret/.test(u)).length };
    return CHECK("a private window: an address typed at once; not in history, nor for the extensions", got.priv && got.title === "/secret" && got.vertical && !got.marks && !got.history && !got.seen, got);` },
  { js: `const at = await KEY(P, "Space", 500); const y = await PAGE(P, "scrollY"); await PAGE(P, "scrollTo(0, 0)"); const c = await CLICKPAGE(P, "document.getElementById('f')", { rest: 1200 }); await KEY(P, "Ctrl+J", 500); const p = await OVER(P, "document.body.innerText"); await KEY(P, "Escape", 400); ON(A).view.webContents.focus(); await KEY(A, "Ctrl+J", 500); const a = await OVER(A, "document.body.innerText"); await KEY(A, "Escape", 400);
    return CHECK("a file from the private window: in its own downloads only", /two/.test(p) && !/two/.test(a) && y > 100, { at, y, c, p: p.slice(0, 80), a: a.slice(0, 80) });` },
  { js: `await PAGE(A, "scrollTo(0, 0)"); const n = A.tabs.length, front = ON(A); const c = await CLICKPAGE(A, "document.getElementById('n')", { modifiers: ["control"], rest: 900 }); const c2 = await CLICKPAGE(A, "document.getElementById('n')", { button: "middle", rest: 900 }); const got = { c, c2, a: NAMES(A), front: ON(A) === front, b: NAMES(B).length, rows: await SHOWN(A) };
    return CHECK("Ctrl+click and the middle button: two behind, the front one stays", A.tabs.length === n + 2 && got.front && got.a.indexOf("/next") === got.a.indexOf("/a1") + 1, got);` },
  { js: `ON(A).view.webContents.focus(); await KEY(A, "Ctrl+L", 100); await TYPE(A, "127.0.0.1:" + new URL(U).port + "/b1", 20); await sleep(400); const n = R.overlayOn; const rows = await OVER(A, "[...document.querySelectorAll('[data-i]')].map((x) => x.textContent.trim())"); const k = rows.findIndex((x) => /탭으로 전환/.test(x)); let asked = 0; const f = B.win.focus; B.win.focus = () => { asked++; }; for (let i = 0; i < k; i++) await KEY(A, "Down", 80); await KEY(A, "Return", 700); B.win.focus = f;
    const at = KEYSAT(B).at, y0 = await PAGE(B, "scrollY"); await KEY(B, "Space", 500); return CHECK("to the other window's tab from the address bar: it has the keys", ON(B).title === "/b1" && asked === 1 && at === "page" && (await PAGE(B, "scrollY")) !== y0, { rows, k, asked, front: ON(B).title, at }); ` },
  { js: `const find = async (w, word) => { ON(w).view.webContents.focus(); await KEY(w, "Ctrl+F", 400); await TYPE(w, word, 30); await sleep(500); return BAR(w, "document.getElementById('findCount').textContent.trim()"); }; const a = await find(A, "사과"), b = await find(B, "사과"); await KEY(B, "Return", 400); const b2 = await BAR(B, "document.getElementById('findCount').textContent.trim()"), a2 = await BAR(A, "document.getElementById('findCount').textContent.trim()"); await KEY(B, "Escape", 400);
    const open = [A, B].map((w) => { R.use(w); return !!R.snapshot().findOpen; }); const y = await PAGE(B, "scrollY"); await KEY(B, "Space", 500); const y2 = await PAGE(B, "scrollY"); await KEY(A, "Escape", 300);
    return CHECK("find in both windows, one closed: the other's stays", /^1\\/3$/.test(a) && /^1\\/3$/.test(b) && b2 === "2/3" && a2 === a && open.join() === "true,false" && y2 > y, { a, b, b2, a2, open, y, y2 });` },
  { js: `const [t1, t2] = [B.tabs[0], B.tabs[1]]; await CLICKBAR(B, "document.querySelectorAll('#sidelist .tab')[1]"); await CLICKBAR(B, "document.querySelectorAll('#sidelist .tab')[0]", { button: "right" }); R.lastMenu.find((i) => i.label === "지금 탭과 나란히 보기")?.click(); await sleep(600); R.use(B); const two = R.snapshot().split; const both = [t1, t2].every((t) => t.view.getVisible());
    t2.view.webContents.focus(); await CLICKPAGE(B, "document.querySelector('h1')"); const front = ON(B); const n = B.tabs.length; const at0 = await KEY(B, "Ctrl+W", 700); R.use(B); const left = R.snapshot().split, w = ON(B).view.getBounds(), c = B.win.getContentSize(); const at = await KEY(B, "Space", 500);
    return CHECK("side by side, one closed: the other whole, with the keys", !!two && both && !left && B.tabs.length === n - 1 && Math.abs(w.x + w.width - c[0]) <= 12 && at === "page", { two, both, closed: front.title, now: ON(B).title, w, c, at0, at });` },
  { js: `const before = NAMES(B); ON(B).view.webContents.focus(); for (const k of ["Ctrl+T", "Ctrl+T", "Ctrl+W", "Ctrl+Shift+T", "Ctrl+Tab", "Ctrl+Shift+Tab", "Ctrl+W", "Ctrl+Shift+Tab", "Ctrl+W", "Ctrl+Shift+T"]) await KEY(B, k, 20); await sleep(1200); const rows = await SHOWN(B), sel = await BAR(B, "document.querySelector('.tab[aria-selected=true] .t')?.textContent.trim()"), vis = B.tabs.filter((t) => t.view.getVisible()).length;
    return CHECK("ten shortcuts in a row: the tabs shown are the tabs there, one page seen", rows.join() === NAMES(B).join() && vis === 1 && sel === ON(B).title && B.tabs.every((t) => !t.view.webContents.isDestroyed()), { before, after: NAMES(B), rows, sel, vis });` },
  { js: `await KEY(B, "Ctrl+H", 400); await KEY(B, "Escape", 200); const kept = NAMES(B), front = ON(B).title; let ended = false; B.win.once("closed", () => { ended = true; }); ON(B).view.webContents.focus(); await KEY(B, "Ctrl+Shift+W", 900); const left = ALIVE().length; ON(A).view.webContents.focus(); await KEY(A, "Ctrl+Shift+T", 100); await UNTIL(() => ALIVE().length === 3); globalThis.B2 = ALIVE().find((w) => w !== A && w !== P); await UNTIL(() => ON(B2) && !ON(B2).loading && B2.overlay); await sleep(1200);
    const got = { ended, left, kept, back: NAMES(B2), front: ON(B2).title, wasFront: front, vertical: await BAR(B2, "document.body.classList.contains('vertical')"), buttons: await BAR(B2, "document.getElementById('actions').shadowRoot?.querySelectorAll('.action').length"), marks: Object.keys(await PAGE(B2, "({ ...document.documentElement.dataset })")).length, at: KEYSAT(B2).at };
    return CHECK("the window closed and brought back from the other", got.ended && got.left === 2 && got.back.join() === got.kept.filter((t) => t !== "새 탭").join() && got.vertical && got.buttons === 4 && got.marks >= 4, got);` },
  { js: `const at = await KEY(B2, "Space", 500); const y = await PAGE(B2, "scrollY"); const c = await CLICKBAR(B2, BTN(3), { rest: 800 }); return CHECK("Space and an extension's button in it at once", y > 100 && (await PAGE(B2, "document.documentElement.dataset.said3 || null")) === "clicked", { at, y, c });` },
  { js: `ON(A).view.webContents.focus(); await CLICKBAR(A, "document.getElementById('menu')"); await CLICKOVER(A, "document.querySelector('[data-do=extensions]')", { rest: 700 }); const sw = await OVER(A, "[...document.querySelectorAll('[role=switch]')].map((s) => (s.getAttribute('aria-label') || '') + s.getAttribute('aria-checked'))"); await CLICKOVER(A, "[...document.querySelectorAll('.list [role=switch]')].find((s) => (s.getAttribute('aria-label') || '').includes('확장 0'))", { rest: 900 }); await KEY(A, "Escape", 400); const n = []; for (const w of [A, B2]) n.push(await BAR(w, "document.getElementById('actions').shadowRoot?.querySelectorAll('.action').length"));
    return CHECK("an extension turned off: its button gone from both windows", n.join() === "3,3", { sw, n });` },
  { js: `const q = await ASKEXT("chrome.tabs.query({}).then((l) => l.map((t) => [t.title, t.windowId, t.index, t.active]))"); const want = [A, B2].flatMap((w) => w.tabs.map((t, i) => [t.title, w.win.id, i, t === ON(w)])).sort().join(";"); const have = Array.isArray(q) ? q.filter((x) => !/^pop/.test(x[0])).sort().join(";") : q; const log = await ASKEXT("chrome.runtime.getBackgroundPage ? Promise.resolve(0) : Promise.resolve(1)");
    return CHECK("the evening: chrome.tabs.query again", have === want, { want, have });` },
  { js: `P.sure = true; ON(P).view.webContents.focus(); await KEY(P, "Ctrl+Shift+W", 900); await KEY(A, "Ctrl+Shift+T", 700); const back = ALIVE().some((w) => w.private) || NAMES(A).includes("/secret"); R.win.emit("session-end"); const fs = process.mainModule.require("node:fs"), path = process.mainModule.require("node:path"); const files = fs.readdirSync(process.env.ROVE_HOME).filter((f) => f.endsWith(".json")); const leak = files.filter((f) => /secret/.test(fs.readFileSync(path.join(process.env.ROVE_HOME, f), "utf8"))); const k = JSON.parse(fs.readFileSync(path.join(process.env.ROVE_HOME, "tabs.json"), "utf8"));
    return CHECK("the night: nothing kept of the private window, two windows for tomorrow", !back && !leak.length && k.windows.length === 2, { back, leak, windows: k.windows.map((w) => w.titles) });` },
];
