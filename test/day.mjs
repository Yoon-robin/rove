// node test/drive.mjs test/day.mjs: one day in one go, each thing after the other as it is used — last run's tabs come
// back after a hard end, find goes from tab to tab, a file comes down while the page goes on, reading mode and back,
// two side by side and apart, a tab put to sleep looked at again, everything there at the next start. The single
// features have their own tests; this one is for what they do to each other. A local server. Prints ok or FAIL.
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
const words = (n) => "<p>" + "사과 하나를 깎아서 나눠 먹었다. 창밖으로 비가 오고 있었고, 우리는 오래 이야기했다. ".repeat(n) + "</p>";
let port;
export async function before(home, runOnce) {
  const srv = createServer((q, a) => {
    if (q.url === "/file.bin") { a.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": "attachment; filename=day.bin", "content-length": 300000 }); let n = 0; const t = setInterval(() => { a.write(Buffer.alloc(30000)); if (++n === 10) { clearInterval(t); a.end(); } }, 120); return; }
    a.setHeader("content-type", "text/html; charset=utf-8");
    const n = q.url === "/three" ? 3 : q.url === "/seven" ? 7 : 40;
    a.end(`<title>${q.url}</title><article><h1>${q.url}</h1>${q.url === "/long" ? words(20).repeat(4) : words(n)}<a id=f href=/file.bin>받기</a> <a id=n href=/seven>다음</a><div style="height:3000px"></div></article>`);
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r)); port = srv.address().port; srv.unref();
  const S = `http://127.0.0.1:${port}`;
  writeFileSync(join(home, "settings.json"), JSON.stringify({ welcomed: true, downloadDir: home }));
  writeFileSync(join(home, "tabs.json"), JSON.stringify({ windows: [{ urls: [S + "/three", S + "/seven", S + "/long"], titles: ["/three", "/seven", "/long"], pinned: [true, false, false], group: [null, null, null], groups: [], active: 1 }] }));
  await runOnce(4500); // yesterday: ended as a power cut does
  const kept = JSON.parse(readFileSync(join(home, "tabs.json"), "utf8")).windows[0]; // only Rove writes the lists behind the tabs
  if (!kept.nav?.[1]) console.log("FAIL yesterday's tabs were not written by Rove: " + JSON.stringify(kept));
}
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.UNTIL = async (f, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return Date.now() - t; await sleep(50); } return -1; };
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.TOP = (js) => R.win.webContents.executeJavaScript(js); globalThis.PAGE = (js) => R.active.view.webContents.executeJavaScript(js, true);
globalThis.KEY = async (key, control, shift, alt) => { R.keyAction({ type: "keyDown", key, control: !!control, shift: !!shift, alt: !!alt })?.(); await sleep(250); };
globalThis.TAB = (t) => R.tabs.find((x) => x.url.endsWith(t));
globalThis.COUNT = () => TOP('document.getElementById("findCount").textContent.trim()');
globalThis.FIND = async (w) => { await TOP('(() => { const f = document.getElementById("findText"); f.value = ' + JSON.stringify(w) + '; f.dispatchEvent(new Event("input", { bubbles: true })); })()'); await sleep(500); };`;
export default [
  { js: H + `await UNTIL(() => R.active.title === "/seven" && !R.active.loading, 6000); const got = { tabs: R.tabs.map((t) => t.title), pinned: R.tabs.map((t) => !!t.pinned), front: R.active.title };
    return CHECK("morning after a hard end: the tabs, the pin and the one in front", got.tabs.join() === "/three,/seven,/long" && got.pinned.join() === "true,false,false" && got.front === "/seven", got);` },
  { js: `await KEY("f", true); await FIND("사과"); const seven = await COUNT(); const PRESS = async (shift) => { await TOP('document.getElementById("findText").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, shiftKey: ' + shift + ' }))'); await sleep(300); return COUNT(); }; const on = [await PRESS(false), await PRESS(false), await PRESS(true)]; R.select(TAB("/three")); await sleep(600); const three = await COUNT(); await TOP('document.getElementById("findText").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))'); await sleep(500); const here = await COUNT();
    return CHECK("find, on and back, then another tab: not the other tab's count, and Enter finds here", /\\/7$/.test(seven) && three === "" && /\\/3$/.test(here) && on.join() === "2/7,3/7,2/7", { seven, on, three, here });` },
  { js: `R.select(TAB("/seven")); await KEY("f", true); await FIND("사과"); await PAGE("document.getElementById('f').closest('article').querySelector('a[href=\\"/file.bin\\"]').click()"); await sleep(200); R.go(new URL(TAB("/three").url).origin + "/three#x"); await sleep(1200); const count = await COUNT(), title = R.active.title; R.setFind(false);
    return CHECK("find open and the tab goes to another page: not the old page's count", title === "/three" && count === "", { title, count });` },
  { js: `const d = () => R.downloads.find((x) => /day/.test(x.name || x.path || "")); const ms = await UNTIL(() => d()?.state === "completed", 6000); return CHECK("the file asked for just before leaving the page came down whole", ms >= 0, { ms, state: d()?.state, asks: R.asks.length });` },
  { js: `R.select(TAB("/long")); await UNTIL(() => R.active.readable, 5000); await PAGE("scrollTo(0, 900)"); await sleep(300); R.zoom(1); await R.read(); await UNTIL(() => R.active.reader && !R.active.loading, 4000); const inside = R.active.reader; await R.read(); await UNTIL(() => !R.active.reader && !R.active.loading, 4000); await sleep(400);
    const was = await PAGE("scrollY"); await KEY("f", true); await FIND("사과"); const before = await COUNT(); await R.read(); await UNTIL(() => R.active.reader && !R.active.loading, 4000); const reading = await COUNT(); await R.read(); await UNTIL(() => !R.active.reader && !R.active.loading, 4000); R.setFind(false);
    const got = { inside, before, reading, was, url: R.active.url.slice(-5), zoom: R.snapshot().zoom }; R.zoom(0); return CHECK("reading mode and back: the same place in the page, and no count left from the page before", got.inside && got.url === "/long" && Math.abs(got.was - 900) < 60 && got.before && got.reading === "", got);` },
  { js: `const a = TAB("/long"), b = R.tabs[1]; R.select(a); R.splitWith(b); await sleep(500); const two = !!R.snapshot().split; await KEY("f", true); await FIND("사과"); const c1 = await COUNT(); R.setFind(false); R.select(R.tabs[0]); await sleep(300); const away = !!R.snapshot().split; R.select(b); await sleep(300); const again = !!R.snapshot().split; R.closeTab(a); await sleep(500);
    const got = { two, c1, away, again, left: R.snapshot().split, tabs: R.tabs.length, w: R.active.view.getBounds().width === R.win.getContentSize()[0] }; return CHECK("side by side, away, back, one closed: the other has the whole window", got.two && !got.away && got.again && !got.left && got.tabs === 2 && got.w, got);` },
  { js: `await KEY("t", true, true); await UNTIL(() => R.active.title === "/long", 4000); const back = R.active.title; const t = R.active; R.select(R.tabs[0]); R.sleepTab(t); await sleep(700); const asleep = !!t.asleep; R.select(t); await UNTIL(() => !t.loading && t.title === "/long" && t.view.webContents.getURL().endsWith("/long"), 4000); await KEY("f", true); await FIND("사과"); const count = await COUNT(); await KEY("Escape"); R.setFind(false);
    return CHECK("closed, opened again, slept, looked at: works as a page does", back === "/long" && asleep && /\\/\\s*80/.test(count), { back, asleep, count });` },
  { js: `R.win.emit("session-end"); const k = JSON.parse(process.mainModule.require("node:fs").readFileSync(process.mainModule.require("node:path").join(process.env.ROVE_HOME, "tabs.json"), "utf8")).windows[0];
    return CHECK("the evening: what the next start gets", k.urls.length === R.tabs.length && k.titles[k.active] === R.active.title, { titles: k.titles, active: k.active });` },
];
