// node test/drive.mjs test/strip-first.mjs: what was pressed shows before the slow work it starts. The strip
// hears of a tab opened or closed before its page is asked for or ended, and a new page's view goes
// in under the overlay (an open menu stays over it). No network.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.LOG = []; globalThis.SEEN = []; const { app } = process.mainModule.require("electron"), say = R.win.webContents.send.bind(R.win.webContents);
R.win.webContents.send = (name, s) => { if (name === "rove:state") { LOG.push("strip " + s.tabs.length); SEEN.push(s.tabs.map((t) => t.id).join()); globalThis.TOLD ??= { back: s.canBack, forward: s.canForward }; if (globalThis.BREAK) { BREAK = false; throw new Error("told badly"); } } return say(name, s); };
app.on("web-contents-created", (e, wc) => { for (const m of ["loadURL", "close"]) { const f = wc[m].bind(wc); wc[m] = (...a) => { LOG.push(m); return f(...a); }; }
  const h = wc.navigationHistory, back = h.restore.bind(h); h.restore = (a) => { LOG.push("restore"); return back(a); }; });
globalThis.TOP = () => R.win.contentView.children.at(-1) === R.overlay && R.win.contentView.children.length === R.tabs.length + 1;`;
export default [
  { js: H + `for (let i = 0; i < 40 && !R.win.isVisible(); i++) await sleep(50); await sleep(500); LOG.length = 0; const n = R.tabs.length; R.newTab("data:text/html,one"); const at = LOG.slice(); await sleep(500);
    return CHECK("a tab opened: the strip first, then its page", at.join() === "strip " + (n + 1) + ",loadURL", at);` },
  { js: `LOG.length = 0; const n = R.tabs.length; R.newTab("data:text/html,two", { background: true }); const at = LOG.slice(); await sleep(500); return CHECK("one opened behind: the same", at.join() === "strip " + (n + 1) + ",loadURL", at);` },
  { js: `LOG.length = 0; const n = R.tabs.length, wc = R.tabs.at(-1).view.webContents; R.closeTab(R.tabs.at(-1)); const at = LOG.slice(); await sleep(500);
    return CHECK("a tab closed: the strip first, then its page ends", at.join() === "strip " + (n - 1) + ",close" && wc.isDestroyed(), { at, gone: wc.isDestroyed() });` },
  { js: `R.showOverlay({ kind: "menu" }); await sleep(400); R.newTab("data:text/html,three"); await sleep(300); const open = { top: TOP(), on: R.overlayOn?.kind }; R.hideOverlay();
    const t = R.tabs.at(-1); R.select(R.tabs[0]); R.newTab("https://example.invalid/", { asleep: true, background: true }); await sleep(200); const asleep = TOP(); R.closeTab(R.tabs.at(-1)); await sleep(300);
    return CHECK("a new page's view goes under the overlay", open.top && open.on === "menu" && asleep && TOP(), { open, asleep, after: TOP() });` },
  // no network: these addresses never answer. A tab that comes back, or was asleep, has its Back list to bring back first
  { js: `const nav = { index: 1, entries: [{ url: "https://one.invalid/", title: "1" }, { url: "https://two.invalid/", title: "2" }, { url: "https://five.invalid/", title: "5" }] };
    globalThis.NAP = R.newTab("https://two.invalid/", { nav, background: true }); await sleep(300); LOG.length = 0; TOLD = null; const n = R.tabs.length; R.select(NAP); const at = LOG.slice(), told = TOLD; await sleep(300);
    return CHECK("a sleeping tab looked at: the strip first (its way back and forward too), then its page", at.join() === "strip " + n + ",restore" && told.back === true && told.forward === true, { at, told });` },
  { js: `const bad = [], hear = (e) => bad.push(e.message); process.on("uncaughtException", hear); LOG.length = 0; globalThis.BREAK = true; const t = R.newTab("data:text/html,six"); const opened = LOG.slice(); await sleep(300); const first = bad.length; const wc = t.view.webContents; LOG.length = 0; BREAK = true; R.closeTab(t); const shut = LOG.slice(); await sleep(400); process.off("uncaughtException", hear);
    return CHECK("the strip not told (an error): the page still opens and ends, and the error is not hidden", opened.at(-1) === "loadURL" && shut.at(-1) === "close" && wc.isDestroyed() && first === 1 && bad.join() === "told badly,told badly", { opened, shut, first, bad });` },
  { js: `const a = R.newTab("data:text/html,four", { after: R.tabs[0] }); await sleep(400); R.newTab("https://two.invalid/", { nav: { index: 1, entries: [{ url: "https://three.invalid/", title: "3" }, { url: "https://two.invalid/", title: "2" }] }, after: a, background: true });
    const nap = R.tabs[2]; R.select(a); await sleep(400); LOG.length = 0; const n = R.tabs.length; R.closeTab(a); const at = LOG.slice(); await sleep(300);
    return CHECK("one closed, the next asleep: the strip first, then both pages", at[0] === "strip " + (n - 1) && at.slice(1).sort().join() === "close,restore" && R.active === nap, at);` },
  { js: `const mid = R.newTab("https://four.invalid/", { asleep: true, background: true, after: R.tabs[0] }), n = R.tabs.length; await sleep(300); const was = R.tabs.map((t) => t.url).join(" "); R.closeTab(mid); await sleep(300);
    LOG.length = 0; SEEN.length = 0; R.keys({ type: "keyDown", key: "T", control: true, shift: true }); const at = LOG.slice(); await sleep(400); const now = R.tabs.map((t) => t.id).join(), other = SEEN.filter((s) => s !== now);
    return CHECK("a closed tab brought back: in its place from the first the strip hears", R.tabs.length === n && R.tabs.map((t) => t.url).join(" ") === was && R.active === R.tabs[1] && at[0] === "strip " + n && SEEN.length > 0 && !other.length, { at, now, other });` },
  { js: `const g = R.tabs.slice(-2); R.groupNew(g[0]); g[1].group = g[0].group; await sleep(300); LOG.length = 0; const n = R.tabs.length; R.groupClose(g[0].group); for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r)); const strips = LOG.filter((x) => x.startsWith("strip"));
    return CHECK("a group closed: one change", strips.join() === "strip " + (n - 2), LOG);` },
  { js: `R.newTab("data:text/html,five"); while (R.tabs.length > 1) R.closeTab(R.tabs[0]); const last = R.tabs[0].view.webContents; await sleep(300); LOG.length = 0; R.closeTab(R.tabs[0]); const at = LOG.slice(); await sleep(600);
    return CHECK("the last tab closed: the strip first, a new one in its place", at.join() === "strip 1,loadURL,close" && R.tabs.length === 1 && R.active === R.tabs[0] && last.isDestroyed() && TOP(), { at, tabs: R.tabs.length, gone: last.isDestroyed(), top: TOP() });` },
];
