// node test/drive.mjs test/permissions.mjs: a site asking for something (here: to send
// notifications), as a user meets it — Rove asks in its bar; the answer is kept for that site
// (asked again on the same site: no bar, the same answer), not for another site; a private window
// asks for itself and keeps nothing on disk; its answers go with its last window.
// No notification is shown (only asked). A local server, no network. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.FS = process.mainModule.require("node:fs"); globalThis.PATH = process.mainModule.require("node:path");
globalThis.SRV = process.mainModule.require("node:http").createServer((q, s) => { s.writeHead(200, { "content-type": "text/html" }); s.end("<title>p</title>"); });
await new Promise((r) => SRV.listen(0, "127.0.0.1", r));
const port = SRV.address().port; globalThis.A = "http://127.0.0.1:" + port; globalThis.B = "http://localhost:" + port;
globalThis.LOAD = async (tab, url) => { tab.view.webContents.loadURL(url).catch(() => {}); await sleep(900); };
// the page asks; the answer comes back later (a promise in the page), the ask shows in Rove at once
globalThis.ASK = (tab) => { tab.view.webContents.executeJavaScript("window.__p = Notification.requestPermission(); 1", true).catch(() => {}); };
globalThis.GOT = (tab) => tab.view.webContents.executeJavaScript("window.__p").catch((e) => "err " + e.message);
globalThis.MINE = (tab) => R.asks.filter((a) => a.tab === tab);
globalThis.SAVED = () => { try { return JSON.parse(FS.readFileSync(PATH.join(process.env.ROVE_HOME, "permissions.json"), "utf8")); } catch { return {}; } };
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);`;
export default [
  { js: H + `const t = R.active; await LOAD(t, A + "/one"); ASK(t); await sleep(600); const asks = MINE(t).map((a) => a.what);
    const a = MINE(t)[0]; if (a) R.answer(a.id, false); const page = await GOT(t); await sleep(1200);
    const got = { asks, page, saved: SAVED()[A] };
    return CHECK("a site asks: Rove asks; no is kept for the site", asks.length === 1 && asks[0].includes("notifications") && page === "denied" && got.saved?.notifications === false, got);` },
  { js: `const t = R.active; await LOAD(t, A + "/two"); ASK(t); await sleep(600); const again = MINE(t).length; const page = await GOT(t);
    const o = R.newTab(B + "/x"); await sleep(1000); ASK(o); await sleep(600); const other = MINE(o).length; const oa = MINE(o)[0]; if (oa) R.answer(oa.id, true, false); const opage = await GOT(o);
    const got = { again, page, other, opage, savedB: SAVED()[B] || null };
    return CHECK("the same site again: no bar, the same answer; another site asks for itself", again === 0 && page === "denied" && other === 1 && opage === "granted" && !got.savedB, got);` },
  // the narrowest window, the tabs at the side: who asks and what for must still be read before 허용
  { js: `const size = R.win.getContentSize(), t = R.newTab("http://localhost:" + SRV.address().port + "/narrow"); R.win.setContentSize(480, 320); R.setVertical(true); await sleep(1000);
    R.asks.push({ id: 7001, kind: "site", tab: t, origin: "https://meet.example.com", host: "meet.example.com", what: ["camera", "microphone"], done: [] }); R.select(t); R.win.setContentSize(480, 321); await sleep(600);
    const got = await R.win.webContents.executeJavaScript("(() => { const w = (id) => { const e = document.getElementById(id); return { width: e.clientWidth, cut: e.scrollWidth > e.clientWidth }; }, box = (q) => document.querySelector(q).getBoundingClientRect(); return { who: w('askWho'), what: w('askWhat'), under: box('.side').top >= box('.ask').bottom }; })()");
    R.asks.splice(0); R.setVertical(false); R.closeTab(t); R.win.setContentSize(...size); await sleep(400);
    return CHECK("480 wide, tabs at the side: who asks and for what, whole", !got.who.cut && !got.what.cut && got.what.width > 40 && got.under, got);` },
  { js: `R.createWindow({ priv: true }); await sleep(1500); const p = R.windows.find((w) => w.private && !w.gone); const t = p.tabs[0]; R.use(p);
    await LOAD(t, B + "/secret"); ASK(t); await sleep(600); const asks = MINE(t).length; const a = MINE(t)[0]; if (a) R.answer(a.id, true); const page = await GOT(t); await sleep(1200);
    const got = { asks, page, priv: { ...R.privGrants }, saved: Object.keys(SAVED()) };
    p.win.close(); await sleep(800); got.after = Object.keys(R.privGrants);
    return CHECK("a private window: asks for itself, keeps nothing on disk, forgets with its window", asks === 1 && page === "granted" && !!got.priv[B]?.notifications && !got.saved.includes(B) && got.after.length === 0, got);` },
  // Chrome's incognito: a site said no to in a normal window is no there too (a yes is not taken)
  { js: `R.createWindow({ priv: true }); await sleep(1500); const p = R.windows.find((w) => w.private && !w.gone); const t = p.tabs[0]; R.use(p);
    await LOAD(t, A + "/again"); ASK(t); await sleep(600); const asks = MINE(t).length; const page = await GOT(t); p.win.close(); await sleep(800);
    return CHECK("a private window takes a normal window's no without asking", asks === 0 && page === "denied", { asks, page });` },
  // 이번만 허용 (Chrome's): the bar's own button; yes for this tab while it stays on the site, kept nowhere
  { js: `R.use(R.windows[0]); const q = R.newTab(B + "/once"); await sleep(1000); ASK(q); await sleep(700);
    const shown = await R.win.webContents.executeJavaScript("(() => { const b = document.getElementById('askOnce'); return !b.hidden && b.getBoundingClientRect().width > 0 && b.textContent; })()");
    await R.win.webContents.executeJavaScript("document.getElementById('askOnce').click()"); await sleep(500); const page = await GOT(q);
    await LOAD(q, B + "/once2"); ASK(q); await sleep(600); const again = MINE(q).length, page2 = await GOT(q);
    await LOAD(q, "about:blank"); await LOAD(q, B + "/once3"); ASK(q); await sleep(600); const back = MINE(q).length; MINE(q).forEach((a) => R.answer(a.id, false, false));
    const got = { shown, page, again, page2, back, saved: SAVED()[B] || null, kept: R.grants[B] || null };
    return CHECK("이번만 허용: granted, not asked again on the site, asked again after leaving it, kept nowhere", shown === "이번만 허용" && page === "granted" && again === 0 && page2 === "granted" && back === 1 && !got.saved && !got.kept, got);` },
  { js: `SRV.close(); return undefined;` },
];
