// node test/drive.mjs test/page-hung.mjs: a page stuck in its own script (its renderer answers nothing) must not hold
// Rove: other tabs go on, it can be closed, and left (address bar, reload, back)
// once its end is agreed to. One only long at work keeps what was typed in it. A local server, no network. Prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.UNTIL = async (f, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return Date.now() - t; await sleep(50); } return -1; };
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.SRV = process.mainModule.require("node:http").createServer((q, s) => { if (q.url === "/204") { s.writeHead(204); return s.end(); } s.setHeader("content-type", "text/html"); s.end("<title>" + q.url + "</title>" + (q.url.startsWith("/stuck") ? "<script>onbeforeunload = () => 1; setTimeout(() => { for (;;); }, 700)</script>" : "")); });
await new Promise((r) => SRV.listen(0, "127.0.0.1", r)); globalThis.SITE = "http://127.0.0.1:" + SRV.address().port; globalThis.OTHER = "http://localhost:" + SRV.address().port;
globalThis.SEND = (name, ...a) => process.mainModule.require("electron").ipcMain.emit(name, { sender: R.win.webContents, senderFrame: R.win.webContents.mainFrame }, ...a);
globalThis.ASKED = async (t) => { const asked = await UNTIL(() => R.asks.some((a) => a.kind === "stuck" && a.tab === t), 5000); await sleep(200); return { asked, says: await R.win.webContents.executeJavaScript("document.getElementById('ask').innerText") }; };
globalThis.STUCK = async (p) => { const t = R.newTab(SITE + p); await sleep(700); t.view.webContents.focus(); t.view.webContents.sendInputEvent({ type: "mouseDown", x: 50, y: 50, button: "left", clickCount: 1 }); t.view.webContents.sendInputEvent({ type: "mouseUp", x: 50, y: 50, button: "left", clickCount: 1 }); await sleep(1200); return t; };`;
export default [
  { js: H + `const t = await STUCK("/stuck1"); const b = R.newTab(OTHER + "/fine"); const other = await UNTIL(() => b.title === "/fine", 4000);
    R.select(t); await sleep(200); const n = R.tabs.length; R.closeTab(t); const gone = await UNTIL(() => R.tabs.length === n - 1, 6000);
    return CHECK("a stuck page: another tab opens, the stuck one closes", other >= 0 && gone >= 0 && gone < 3000, { other, gone });` },
  { js: `const t = await STUCK("/stuck2"); R.go(OTHER + "/away"); const ms = await UNTIL(() => t.title === "/away", 8000);
    return CHECK("a stuck page: the address bar leaves it", ms >= 0 && ms < 5000, { ms, title: t.title });` },
  { js: `const t = await STUCK("/stuck3"); R.go(SITE + "/same"); const { asked, says } = await ASKED(t); R.answer(R.asks[0].id, true); const ms = await UNTIL(() => t.title === "/same", 4000);
    return CHECK("a stuck page, to another of the same site: asked, ended, there", asked < 4000 && /응답 없음/.test(says) && ms >= 0 && ms < 1500 && !R.asks.length, { asked, says, ms, title: t.title });` },
  { js: `const t = await STUCK("/stuck4"); let n = 0; t.view.webContents.on("did-navigate", () => n++); SEND("rove:reload", false); await ASKED(t); R.answer(R.asks[0].id, true);
    const ms = await UNTIL(() => n > 0 && t.title === "/stuck4", 4000); return CHECK("reloaded: the same", ms >= 0 && !t.crashed, { ms, crashed: !!t.crashed });` },
  { js: `const t = R.newTab(SITE + "/before"); await sleep(600); R.go(SITE + "/stuck5"); await sleep(1900); R.win.emit("app-command", { preventDefault() {} }, "browser-backward"); await ASKED(t); R.answer(R.asks[0].id, true);
    const ms = await UNTIL(() => t.title === "/before", 4000); return CHECK("the mouse's back button: the same", ms >= 0, { ms, title: t.title });` },
  { js: `const t = await STUCK("/stuck6"), pid = t.view.webContents.getOSProcessId(); R.go(SITE + "/no"); await sleep(500); SEND("rove:stop"); SEND("rove:back"); await sleep(3300); const got = { asks: R.asks.length, same: pid === t.view.webContents.getOSProcessId(), crashed: !!t.crashed }; R.closeTab(t);
    return CHECK("asked for, then stopped, and back with nothing behind it: nothing more comes of it", !got.asks && got.same && !got.crashed, got);` },
  { js: `const t = R.newTab(OTHER + "/form"); await sleep(600); const wc = t.view.webContents, pid = wc.getOSProcessId(); wc.executeJavaScript("window.TYPED = 'my words'; const e = Date.now() + 5000; while (Date.now() < e);").catch(() => {}); await sleep(100); SEND("rove:stop"); R.go("mailto:"); R.go(OTHER + "/204");
    const { asked } = await ASKED(t); const gone = await UNTIL(() => !R.asks.length, 5000); const typed = await wc.executeJavaScript("window.TYPED"); SRV.closeAllConnections(); SRV.close();
    return CHECK("a page long at work is only asked about: it answers, the question goes, what was typed is there", asked >= 0 && gone >= 0 && typed === "my words" && pid === wc.getOSProcessId(), { asked, gone, typed });` },
];
