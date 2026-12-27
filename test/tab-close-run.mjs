// node test/drive.mjs test/tab-close-run.mjs: several tabs closed with the pointer kept in one place, as
// in Chrome: the tabs keep their width till it leaves the strip, so each next × comes under it. And a
// wheel turned while ≡ goes from one box to the next moves the new one at once. The pointer's events
// are real ones sent to the views; pages are data:, no network. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.UP = (js) => R.win.webContents.executeJavaScript(js, true);
globalThis.OV = (js) => R.overlay.webContents.executeJavaScript(js, true);
globalThis.SEND = (type, p, button = "left") => R.win.webContents.sendInputEvent({ type, x: Math.round(p.x), y: Math.round(p.y), button, clickCount: 1 });
globalThis.PRESS = (p, button) => { for (const type of ["mouseMove", "mouseDown", "mouseUp"]) SEND(type, p, button); };
globalThis.SPOT = (sel, n) => UP("(() => { const all = [...document.querySelectorAll('" + sel + "')], r = all.at(" + n + ").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
globalThis.WIDTHS = () => UP("[...document.querySelectorAll('.tab:not(.pinned)')].map((t) => Math.round(t.getBoundingClientRect().width))");
globalThis.OPEN = async (n) => { SEND("mouseMove", { x: 600, y: 60 }); while (R.tabs.length < n) { R.newTab("data:text/html,<title>t" + R.tabs.length + "</title>", { background: true }); await sleep(30); } await sleep(700); };
globalThis.RUN = async (p, times, button) => { const n = R.tabs.length; for (let i = 0; i < times; i++) { PRESS(p, button); await sleep(180); } await sleep(400); return n - R.tabs.length; };
globalThis.AWAY = async () => { SEND("mouseMove", { x: 600, y: 60 }); await sleep(900); };
R.win.setContentSize(1280, 800); await sleep(300);`;
export default [
  { js: H + `await OPEN(12); R.select(R.tabs[0]); await sleep(400); const w = (await WIDTHS())[0], closed = await RUN(await SPOT(".tab[aria-selected=true] .x", 0), 10), held = (await WIDTHS())[0];
    return CHECK("the first of twelve: × pressed ten times in one place closes ten, the width kept", closed === 10 && Math.abs(held - w) <= 1, { closed, w, held });` },
  { js: `const held = (await WIDTHS())[0]; await AWAY(); const w = (await WIDTHS())[0];
    return CHECK("the pointer gone from the strip: the tabs take the room", w > held + 40 && w <= 220, { held, w });` },
  // down to the last tab but one, the strip gets smaller while they still glide: it does not scroll along with them
  { js: `const closed = []; for (let i = 0; i < 4; i++) { await OPEN(9); R.select(R.tabs[3]); await sleep(400); closed.push(await RUN(await SPOT(".tab[aria-selected=true] .x", 0), 5)); await AWAY(); }
    return CHECK("from the middle, five times, four times over", closed.every((n) => n === 5), { closed });` },
  { js: `await OPEN(12); R.select(R.tabs.at(-1)); await sleep(400); const closed = await RUN(await SPOT(".tab .x", -1), 6), w = await WIDTHS(); await AWAY();
    return CHECK("from the last one: the rest widen up to the pointer, six times", closed === 6, { closed, w });` },
  // the last tab alone in a group: its label goes with it, and the room it took too
  { js: `await OPEN(10); R.select(R.tabs.at(-1)); R.groupNew(R.tabs.at(-1)); await sleep(500); const label = await UP("document.querySelectorAll('.grp').length"), closed = await RUN(await SPOT(".tab .x", -1), 4); await AWAY();
    return CHECK("the last one with a group's label before it: four times all the same", label === 1 && closed === 4, { label, closed });` },
  { js: `await OPEN(10); const [a, b] = R.tabs.slice(-2); const g = R.groupNew(a); R.groupAdd(b, g.id); R.groupFold(g.id, true); R.select(R.tabs[0]); await sleep(500); await RUN(await SPOT(".tab[aria-selected=true] .x", 0), 1); const held = await UP("document.getElementById('tabs').className"); R.groupFold(g.id, false); await sleep(500);
    const got = { held, now: await UP("document.getElementById('tabs').className"), all: (await WIDTHS()).length }; await AWAY(); return CHECK("a group unfolded while they are kept: they share again", /kept/.test(got.held) && !/kept/.test(got.now) && got.all === 9, got);` },
  { js: `await OPEN(10); R.select(R.tabs[0]); await sleep(400); const p = await SPOT(".tab", 4), closed = await RUN(p, 5, "middle"); await AWAY();
    return CHECK("the wheel button on one place, five times", closed === 5, { closed });` },
  { js: `await OPEN(10); R.select(R.tabs[0]); await sleep(400); await RUN(await SPOT(".tab[aria-selected=true] .x", 0), 3); const held = (await WIDTHS())[0]; PRESS(await SPOT("#new", 0)); await sleep(600); const w = await WIDTHS(), even = Math.max(...w) - Math.min(...w) <= 1; await AWAY();
    return CHECK("a new tab while they are kept: all take the room again", even && w[0] > held, { held, w });` },
  { js: `R.select(R.tabs[0]); await sleep(300); const n = R.tabs.length; await RUN(await SPOT(".tab[aria-selected=true] .x", 0), 1); const held = (await WIDTHS())[0]; R.win.webContents.sendInputEvent({ type: "mouseLeave", x: 5, y: 200 }); await sleep(900); const w = (await WIDTHS())[0];
    return CHECK("out onto the page (another view): the same", w > held, { held, w });` },
  { js: `await OPEN(10); const was = (await WIDTHS())[0]; R.closeTab(R.tabs.at(-1)); await sleep(500); const w = (await WIDTHS())[0]; return CHECK("closed by a key: no waiting, the room is taken at once", w > was, { was, w });` },
  // ≡ in a short window, 설정 pressed, the wheel turned while the box is still on its way
  { js: `R.win.setContentSize(900, 330); await sleep(500); R.showOverlay({ kind: "menu" }); await sleep(400);
    const wc = R.overlay.webContents, p = await OV("(() => { const b = document.querySelector('.pop.menu [data-do=settings]'); b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return { x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2) }; })()");
    for (const type of ["mouseMove", "mouseDown", "mouseUp"]) wc.sendInputEvent({ type, x: p.x, y: p.y, button: "left", clickCount: 1 });
    let on = false; for (let i = 0; i < 40 && !on; i++) { on = await OV("!!document.querySelector('.pop.settings')"); await sleep(5); }
    const q = await OV("(() => { const r = document.querySelector('.pop').getBoundingClientRect(); return { x: Math.round(r.left + 100), y: Math.round(r.top + 60) }; })()");
    wc.sendInputEvent({ type: "mouseWheel", ...q, deltaX: 0, deltaY: -80, canScroll: true, hasPreciseScrollingDeltas: true }); await sleep(90);
    const early = await OV("({ top: document.querySelector('.pop').scrollTop, moving: document.getAnimations().length })"); await sleep(500); const room = await OV("(() => { const b = document.querySelector('.pop'); return b.scrollHeight - b.clientHeight; })()"); R.hideOverlay();
    return CHECK("the wheel turned while the box changes: it scrolls then, not after", room > 0 && early.moving > 0 && early.top > 0, { early, room });` },
];
