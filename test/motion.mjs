// node test/drive.mjs test/motion.mjs: what moves in the strip and the pop-overs, and what must not
// (a key's own changes, a box drawn again, reduced motion). Pages from a server here, no network.
// The pointer's events are real ones sent to the views. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.UP = (js) => R.win.webContents.executeJavaScript(js, true);
globalThis.OV = (js) => R.overlay.webContents.executeJavaScript(js, true);
globalThis.PRESS = (wc, x, y) => { for (const type of ["mouseMove", "mouseDown", "mouseUp"]) wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: "left", clickCount: 1 }); };
globalThis.MID = (id) => UP("(() => { const r = document.querySelector('.tab[data-id=\\"" + id + "\\"]').getBoundingClientRect(); return { x: r.left + r.width / 3, y: r.top + r.height / 2, left: r.left, width: r.width }; })()");
// every "glide" from now on, with where it starts from (the reload mark's turn made long, to be seen on its way)
globalThis.WATCH = () => UP("window.seen = []; if (!window.plain) { window.plain = Element.prototype.animate; Element.prototype.animate = function (f, o) { seen.push({ what: this.className, drawn: this.checkVisibility(), reload: !!this.closest('#reload'), id: this.closest('.tab')?.dataset.id || this.id, from: f[0].translate || '', w: f[0].width || '' }); const a = plain.call(this, f, o); if (this.closest('#reload')) a.updatePlaybackRate(.02); return a; }; } 0");
globalThis.SEEN = () => UP("seen");
globalThis.REST = () => UP("({ moving: document.getAnimations().filter((a) => a.id === 'glide').length, off: [...document.querySelectorAll('.tab')].filter((t) => t.style.translate).length, faces: [...document.querySelectorAll('.face')].filter((f) => f.offsetParent).length })");`;
export default [
  { js: H + `const http = process.getBuiltinModule("node:http");
    globalThis.SRV = http.createServer((q, r) => { r.setHeader("content-type", "text/html; charset=utf-8"); const say = () => r.end("<title>" + q.url + "</title>"); if (q.url === "/slow") globalThis.GO = say; else say(); });
    globalThis.MARK = async (name) => { for (let i = 0; i < 60; i++) { if (await UP("document.getElementById('reload').dataset.mark") === name) return true; await sleep(50); } return false; };
    await new Promise((r) => SRV.listen(0, "127.0.0.1", r)); globalThis.BASE = "http://127.0.0.1:" + SRV.address().port;
    R.win.setContentSize(1280, 800); for (const p of ["/a", "/b", "/c"]) { R.newTab(BASE + p); await sleep(400); } await sleep(500);` },
  { js: `const [first, , , last] = R.tabs, a = await MID(first.id), z = await MID(last.id); await WATCH();
    PRESS(R.win.webContents, a.x, a.y); await sleep(120); const f = (await SEEN()).find((s) => s.what === "face");
    await sleep(400); const rest = await REST();
    return CHECK("a tab pressed: its face comes from the tab before", R.active === first && f && Math.abs(parseFloat(f.from) - (z.left - a.left)) < 2 && rest.moving === 0 && rest.faces === 1, { f, want: z.left - a.left, rest });` },
  { js: `await sleep(400); await WATCH(); R.select(R.tabs[2]); await sleep(120); const s = await SEEN(); return CHECK("chosen by a key: nothing slides", s.filter((x) => x.what === "face" || /tab/.test(x.what)).length === 0, s);` },
  { js: `await WATCH(); const was = await MID(R.tabs[2].id); R.closeTab(R.tabs[1]); await sleep(120); const s = await SEEN(), row = s.filter((x) => /^tab/.test(x.what)); await sleep(400); const now = await MID(R.tabs[1].id);
    return CHECK("a tab closed: the ones after it glide over from where they were", row.length === 2 && Math.abs(parseFloat(row[0].from) - (was.left - now.left)) < 2, { row, by: was.left - now.left });` },
  { js: `await WATCH(); R.newTab(BASE + "/d"); await sleep(100); const s = await SEEN(), id = String(R.active.id); await sleep(400); return CHECK("a new tab comes in, the + moves over", s.some((x) => x.id === id && x.what === "t") && s.some((x) => x.id === "new"), s.map((x) => x.id + " " + x.what));` },
  // a moving part with no box is not the compositor's: the page's styles were worked out again at every frame for it
  { js: `const n = R.tabs.length; for (let i = 0; i < 12; i++) { R.newTab(BASE + "/n" + i); await sleep(60); } await sleep(400); await WATCH(); R.newTab(BASE + "/thin"); await sleep(100); const s = await SEEN(), id = String(R.active.id), thin = await UP("document.querySelectorAll('.tab.narrow').length");
    while (R.tabs.length > n) R.closeTab(R.tabs.at(-1)); await sleep(500);
    return CHECK("a new tab among thin ones: only what is drawn moves", thin > 12 && s.some((x) => x.id === id) && s.every((x) => x.drawn), { thin, unseen: s.filter((x) => !x.drawn).map((x) => x.what) });` },
  { js: `const before = R.active; await WATCH(); R.newTab(BASE + "/slow"); const on = await MARK("close"); for (let i = 0; i < 60 && !globalThis.GO; i++) await sleep(50); const other = (await SEEN()).filter((x) => x.reload).length;
    GO(); const off = await MARK("refresh"), own = (await SEEN()).filter((x) => x.reload).length, slow = R.active;
    const turning = () => UP("document.getElementById('reload').getAnimations({ subtree: true }).filter((a) => !a.transitionProperty).length"), going = await turning(); R.select(before); await sleep(200); const left = await turning(); R.closeTab(slow); await sleep(400);
    return CHECK("the reload mark turns when its own tab is done, not for another tab", on && other === 0 && off && own === 1 && going === 1 && left === 0, { on, other, off, own, going, left });` },
  // closing several with the pointer in one place: each next × is there for the next press
  { js: `R.select(R.tabs[0]); await sleep(500); const n = R.tabs.length;
    const p = await UP("(() => { const r = document.querySelector('.tab[data-id=\\"" + R.tabs[0].id + "\\"] .x').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
    for (let i = 0; i < 2; i++) { PRESS(R.win.webContents, p.x, p.y); await sleep(90); } await sleep(400); const left = R.tabs.length; for (const p of ["/x", "/y"]) { R.newTab(BASE + p); await sleep(300); }
    return CHECK("× pressed twice in one place, 90 ms apart: two tabs closed", left === n - 2, { n, left });` },
  { js: `const wc = R.win.webContents, t = R.tabs[1], a = await MID(t.id), y = Math.round(a.y); let x = Math.round(a.x); const grab = a.x - a.left;
    wc.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 }); const off = [], order = [R.tabs.indexOf(t)];
    for (let i = 0; i < 16; i++) { x += 20; wc.sendInputEvent({ type: "mouseMove", x, y, button: "left", modifiers: ["leftButtonDown"] }); await sleep(30); off.push(Math.round((await MID(t.id)).left + grab - x)); order.push(R.tabs.indexOf(t)); }
    wc.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 }); await sleep(500); const rest = await REST();
    return CHECK("a tab dragged stays under the pointer, goes one place at a time and rests", off.every((o) => Math.abs(o) <= 2) && order.every((o, i) => !i || o - order[i - 1] === 0 || o - order[i - 1] === 1) && order.at(-1) > order[0] && rest.off === 0 && rest.moving === 0, { off, order, rest });` },
  // taken again while it is still going back to its place
  { js: `const wc = R.win.webContents, t = R.tabs[1], a = await MID(t.id), y = Math.round(a.y); let x = Math.round(a.x); const send = (type) => wc.sendInputEvent({ type, x, y, button: "left", clickCount: 1, modifiers: type === "mouseMove" ? ["leftButtonDown"] : [] });
    send("mouseDown"); for (let i = 0; i < 5; i++) { x += 12; send("mouseMove"); await sleep(20); } send("mouseUp"); await sleep(30);
    const m = await MID(t.id); x = Math.round(m.x); const grab = x - m.left; send("mouseDown"); const off = [];
    for (let i = 0; i < 6; i++) { x += 8; send("mouseMove"); await sleep(16); off.push(Math.round((await MID(t.id)).left + grab - x)); }
    send("mouseUp"); await sleep(400); const rest = await REST(); return CHECK("a tab taken again on its way back: under the pointer at once", off.every((o) => Math.abs(o) <= 30) && Math.max(...off) - Math.min(...off) <= 2 && rest.off === 0, { off, rest });` },
  { js: `const many = []; for (let i = 0; i < 26; i++) { R.newTab(BASE + "/m" + i, { back: false }); await sleep(60); } await sleep(700); R.select(R.tabs[7]); await sleep(700);
    const got = await UP("(() => { const t = document.querySelector('.tab[aria-selected=true]').getBoundingClientRect(), s = document.getElementById('tabs').getBoundingClientRect(); return { left: Math.round(t.left - s.left), right: Math.round(s.right - t.right) }; })()");
    while (R.tabs.length > 5) R.closeTab(R.tabs.at(-1)); await sleep(500); return CHECK("a tab far up the strip chosen: it rests in view", got.left >= -1 && got.right >= -1, got);` },
  { js: `const at = () => OV("(() => { const p = document.querySelector('.pop'); return { enter: p?.classList.contains('enter'), run: p ? p.getAnimations().map((a) => a.animationName + ' ' + a.playState) : [] }; })()"); globalThis.AT = at;
    R.showOverlay({ kind: "menu" }); await sleep(60); const a = await at(); await sleep(400); R.win.webContents.send("rove:state", R.snapshot()); R.overlay.webContents.send("rove:state", R.snapshot()); await sleep(80); const b = await at();
    return CHECK("the menu comes in once; drawn again it stays", a.enter && a.run[0]?.startsWith("pop-in") && !b.enter && !b.run.length, { a, b });` },
  { js: `PRESS(R.overlay.webContents, 300, 500); await sleep(45); const during = { on: !!R.overlayOn, seen: R.overlay.getVisible() }; await sleep(300); const after = { seen: R.overlay.getVisible(), left: await OV("document.getElementById('root').childElementCount") };
    return CHECK("pressed beside it: it fades out, then the view goes", !during.on && during.seen && !after.seen && after.left === 0, { during, after });` },
  { js: `R.showOverlay({ kind: "menu" }); await sleep(300); PRESS(R.overlay.webContents, 300, 500); await sleep(50); const off = !R.overlayOn; R.showOverlay({ kind: "settings" }); await sleep(400);
    const got = { off, on: R.overlayOn?.kind, seen: R.overlay.getVisible(), box: await OV("!!document.querySelector('.pop.settings') && !document.querySelector('.leaving')") };
    return CHECK("opened again while it fades: it stays", off && got.on === "settings" && got.seen && got.box, got);` },
  { js: `const p = await OV("(() => { const r = document.querySelector('.pop.settings [data-sleep]').getBoundingClientRect(); return { x: r.left + 8, y: r.top + 8 }; })()"), was = R.settings.sleep; PRESS(R.overlay.webContents, p.x, p.y); await sleep(100);
    const got = await OV("(() => { const b = document.querySelector('.pop.settings [data-sleep]'), s = document.querySelector('.pop'); return { turned: b.classList.contains('turned'), others: document.querySelectorAll('.rk-switch.turned').length, box: s.classList.contains('enter') }; })()");
    return CHECK("a switch pressed: its knob crosses, the box stays", R.settings.sleep !== was && got.turned && got.others === 1 && !got.box, got);` },
  { js: `const wc = R.overlay.webContents, key = async (keyCode) => { for (const type of ["keyDown", "char", "keyUp"]) wc.sendInputEvent({ type, keyCode }); await sleep(70); };
    wc.focus(); await OV("document.querySelector('.pop.settings [data-sleep]').focus()"); const was = R.settings.sleep; await key("Space"); const s = { turned: await OV("document.querySelectorAll('.rk-switch.turned').length"), changed: R.settings.sleep !== was };
    await OV("document.querySelector('.pop.settings [data-do=engine]').focus()"); await key("Enter"); const e = { on: R.overlayOn?.kind, moving: await OV("document.getAnimations().length") };
    return CHECK("Space on a switch, Enter into another box: nothing moves", s.changed && s.turned === 0 && e.on === "search" && e.moving === 0, { s, e });` },
  { js: `R.hideOverlay(); const gone = !R.overlay.getVisible(); R.showOverlay({ kind: "drawer", panel: "history", keyed: true }); await sleep(100); const a = await AT();
    return CHECK("put away or opened by a key: at once", gone && !a.run.length, { gone, a });` },
  { js: `const p = await OV("(() => { const r = document.querySelector('[data-panel=downloads]').getBoundingClientRect(); return { x: r.left + 20, y: r.top + 10 }; })()"); PRESS(R.overlay.webContents, p.x, p.y); await sleep(70);
    const run = await OV("document.getAnimations().filter((a) => a.effect.pseudoElement === '::before').map((a) => a.effect.getKeyframes()[0].translate)"); await sleep(400);
    return CHECK("another part of the drawer: the pearl face travels to it", run.length === 1 && parseFloat(run[0]) < -50, run);` },
  { js: `R.hideOverlay(); const calm = async (wc, on) => { if (on) wc.debugger.attach("1.3"); await wc.debugger.sendCommand("Emulation.setEmulatedMedia", { features: on ? [{ name: "prefers-reduced-motion", value: "reduce" }] : [] }); };
    await calm(R.win.webContents, true); await calm(R.overlay.webContents, true); await WATCH(); R.newTab(BASE + "/e"); await sleep(200); const a = await MID(R.tabs[0].id); PRESS(R.win.webContents, a.x, a.y); await sleep(150); const s = await SEEN();
    R.showOverlay({ kind: "menu" }); await sleep(50); const m = await AT(); PRESS(R.overlay.webContents, 300, 500); await sleep(45); const left = R.overlay.getVisible(); SRV.close(); return CHECK("reduced motion: nothing slides, a box only fades in and is gone at once", !left && s.length === 0 && m.run.every((r) => r.startsWith("fade")), { s, m });` },
];
