// node test/drive.mjs test/extension-popup-links.mjs: a link to a new tab (target=_blank) clicked in an
// extension's pop out window (chrome.windows.create type popup — a password manager's, a wallet's) opens as
// a tab in the normal Rove window last in front, as in Chrome and Brave — not another bare Rove window.
// A page served here and a hidden pop out: no network.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
Object.assign(globalThis, process.mainModule.require("electron"));
const http = process.mainModule.require("node:http");
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.UNTIL = async (f, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return Date.now() - t; await sleep(50); } return -1; };
const srv = http.createServer((q, s) => { s.setHeader("content-type", "text/html"); s.end("<!doctype html><title>t</title><p>" + q.url); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
globalThis.BASE = "http://127.0.0.1:" + srv.address().port;
// the pop out with a link filling it, clicked with a real (sent) mouse press
globalThis.CLICK_IN_POPUP = async (target) => {
  const page = "<!doctype html><a id=a target=" + target + " href='" + BASE + "/opened-" + target + "' style='position:fixed;inset:0'>link</a>";
  const bw = R.extPopup(R.active.view.webContents.session, "data:text/html," + encodeURIComponent(page), { width: 300, height: 300 });
  await UNTIL(() => !bw.webContents.isLoading() && bw.webContents.getURL().startsWith("data:"));
  await sleep(300);
  for (const type of ["mouseDown", "mouseUp"]) bw.webContents.sendInputEvent({ type, x: 50, y: 50, button: "left", clickCount: 1 });
  return bw;
};
globalThis.HAS = (w, part) => w.tabs.some((t) => (t.view.webContents.getURL() || t.url || "").includes(part));`;
export default [
  { js: H + `const before = R.windows.filter((w) => !w.gone).length, first = R.cur;
    const bw = await CLICK_IN_POPUP("_blank");
    const ms = await UNTIL(() => R.windows.some((w) => !w.gone && HAS(w, "/opened-_blank")));
    const got = { ms, windows: R.windows.filter((w) => !w.gone).length - before, inFirst: HAS(first, "/opened-_blank"), popupStays: !bw.isDestroyed() };
    bw.close();
    return CHECK("target=_blank in an extension pop out: a tab in the Rove window, no new window", ms >= 0 && got.windows === 0 && got.inFirst && got.popupStays, got);` },
];
