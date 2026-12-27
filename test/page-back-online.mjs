// node test/drive.mjs test/page-back-online.mjs: a page that could not be reached (the PC woke before its Wi-Fi, a
// server restarting) comes by itself once it can be, as in Chrome — it stayed on the error page till 다시 시도. One not
// looked at waits till it is; a wrong address or a bad certificate is not asked for again. A local server, no network.
// Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const http = process.mainModule.require("node:http"); globalThis.HITS = [];
globalThis.UP = (port = 0) => new Promise((r) => { const s = http.createServer((q, a) => { HITS.push(q.method + " " + q.url); if (q.url === "/half" && q.method === "GET") return q.socket.destroy(); a.setHeader("content-type", "text/html"); a.end("<title>here " + q.url + "</title>"); }); s.listen(port, "127.0.0.1", () => r(s)); });
globalThis.UNTIL = async (f, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return Date.now() - t; await sleep(50); } return -1; };
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.SRV = await UP(); globalThis.SITE = "http://127.0.0.1:" + SRV.address().port; const { net } = process.mainModule.require("electron"), was = net.isOnline.bind(net);
// no internet: the machine says so and every request is refused; the page's own address answers again after
globalThis.CUT = async () => { net.isOnline = () => false; const port = SRV.address().port; await new Promise((r) => { SRV.close(r); SRV.closeAllConnections(); }); return port; };
globalThis.MEND = async (port) => { globalThis.SRV = await UP(port); net.isOnline = was; };`;
export default [
  { js: H + `const port = await CUT(); R.go(SITE + "/morning"); const off = await UNTIL(() => R.active.failed, 4000);
    await sleep(2500); await MEND(port); const back = await UNTIL(() => R.active.title === "here /morning", 9000);
    return CHECK("no internet, then there is: the page comes by itself", off >= 0 && back >= 0, { off, back, failed: R.active.failed });` },
  { js: `const port = SRV.address().port; await new Promise((r) => { SRV.close(r); SRV.closeAllConnections(); }); R.go(SITE + "/restarting"); const off = await UNTIL(() => R.active.failed, 4000);
    globalThis.SRV = await UP(port); const E = process.mainModule.require("electron").webContents, page = R.active.view.webContents, top = R.win.webContents, asked = E.getFocusedWebContents; let given = 0;
    // a hidden window has no focus: told it is the address bar's, and that the page took it on opening
    E.getFocusedWebContents = () => top; page.isFocused = () => true; const f = top.focus.bind(top); top.focus = () => { given++; f(); }; const back = await UNTIL(() => R.active.title === "here /restarting", 9000); await sleep(300); E.getFocusedWebContents = asked; delete page.isFocused; delete top.focus; const typing = given === 1;
    return CHECK("a server down, then up: the same, and the keyboard stays in the address bar", off >= 0 && back >= 0 && typing, { off, back, typing });` },
  { js: `const behind = R.active; const port = await CUT(); R.go(SITE + "/behind"); await UNTIL(() => behind.failed, 4000); R.newTab("rove://ui/newtab.html"); await sleep(300); await MEND(port); HITS.length = 0; await sleep(3000);
    const early = HITS.some((x) => x.endsWith("/behind")); R.select(behind); const back = await UNTIL(() => behind.title === "here /behind", 9000);
    return CHECK("one behind: asked for when it is looked at", !early && back >= 0, { early, back });` },
  { js: `HITS.length = 0; R.go(SITE + "/half"); await sleep(6500); const n = HITS.filter((x) => x === "HEAD /half").length; // (a GET cut off is asked again by Chromium itself)
    return CHECK("a server that answers only the first question: the waits still grow", n >= 2 && n <= 3, { n });` },
  { js: `R.go(SITE + "/form"); await UNTIL(() => R.active.title === "here /form", 3000); const port = SRV.address().port; await new Promise((r) => { SRV.close(r); SRV.closeAllConnections(); });
    await R.active.view.webContents.executeJavaScript("(() => { const f = document.createElement('form'); f.method = 'post'; f.action = '/order'; document.body.append(f); f.submit(); })()", true); const off = await UNTIL(() => R.active.failed, 4000); globalThis.SRV = await UP(port); HITS.length = 0; await sleep(4500);
    return CHECK("a form that could not be sent: not asked for by itself", off >= 0 && !HITS.length && !!R.active.failed, { off, hits: HITS });` },
  { js: `let asked = 0; const ses = R.active.view.webContents.session, was = ses.fetch; ses.fetch = (...a) => { asked++; return was.apply(ses, a); }; R.go("https://no-such-host.invalid/"); await UNTIL(() => R.active.failed, 5000); let loads = 0; const f = () => loads++; R.active.view.webContents.on("did-start-loading", f); await sleep(4500); R.active.view.webContents.off("did-start-loading", f);
    SRV.closeAllConnections(); SRV.close(); delete ses.fetch; return CHECK("a name that does not exist: not asked for over and over", loads <= 2 && asked >= 1 && asked <= 2, { loads, asked });` },
];
