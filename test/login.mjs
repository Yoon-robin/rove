// node test/drive.mjs test/login.mjs: signing in the ways sites do it. A tab or a window a page opens is that page's:
// it has the handle, the two talk, what a form sent arrives, and it goes when it is done. Two sites of its own
// (127.0.0.1 a shop, localhost whoever signs you in), no network. Prints ok or FAIL.
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
// (window.: in an onclick a bare open(), close() or URL is the document's)
const PAGES = {
  "/shop": `<button id=tab onclick="w = window.open(ID + '/login')">in a tab</button>
    <button id=late onclick="w = window.open('', '_blank'); setTimeout(() => { if (w) w.location = ID + '/login'; }, 300)">empty first</button>
    <button id=named onclick="w = window.open(ID + '/login?' + ++n, 'login')">by name</button>
    <button id=write onclick="w = window.open(''); w && (w.document.write('<title>receipt</title><p>paid'), w.document.close())">written</button>
    <button id=blob onclick="w = window.open(window.URL.createObjectURL(new Blob(['<title>paper</title><p>from the shop'], { type: 'text/html' })))">blob</button>
    <button id=small onclick="w = window.open(ID + '/login', 'login', 'width=420,height=500')">small window</button>
    <button id=check onclick="w = window.open('', 'check', 'width=420,height=500'); f.target = 'check'; f.submit()">form to a small window</button>
    <button id=paper onclick="f.target = '_blank'; f.submit()">form to a tab</button>
    <button id=trick onclick="w = window.open(ID + '/slow', '', this.dataset.size || ''); w.document.body.innerHTML = 'your password'; w.document.title = 'mine'">written while on its way</button>
    <button id=file onclick="w = window.open('/file')">a file</button>
    <button id=smallfile onclick="w = window.open('/file', '', 'width=420,height=500')">a file, small window</button>
    <a id=link href="/said" target=_blank>link</a> <a id=kin href="/said" target=_blank rel=opener>link with its opener</a> <a id=plain href="/said">plain</a>
    <form name=f method=post action="/said"><input name=who value="robin"></form>
    <script>w = null; n = 0; got = []; onmessage = (e) => got.push(e.data);</script>`,
  "/login": `<button id=in onclick="opener && opener.postMessage('in', '*'); window.close()">sign in</button>`,
  "/go": `<a id=away href="#" onclick="location = ID + '/auth?back=' + encodeURIComponent(location.origin + '/back')">sign in here</a>`,
};
const s = createServer((q, r) => {
  const path = q.url.split("?")[0], id = "http://localhost:" + s.address().port;
  let body = "";
  q.on("data", (d) => { body += d; }).on("end", () => {
    if (path === "/slow") return setTimeout(() => { r.writeHead(200, { "content-type": "text/html" }); r.end("<title>slow</title>slow"); }, 1500);
    if (path === "/file") { r.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": "attachment; filename=receipt.bin" }); return r.end("x".repeat(2000)); }
    if (path === "/auth") { r.writeHead(302, { location: new URLSearchParams(q.url.split("?")[1]).get("back") + "?code=7", "set-cookie": "who=robin; Path=/" }); return r.end(); }
    if (path === "/back") { r.writeHead(302, { location: "/said", "set-cookie": "in=" + q.url.split("code=")[1] + "; Path=/; HttpOnly; SameSite=Lax" }); return r.end(); }
    r.writeHead(200, { "content-type": "text/html" });
    const said = JSON.stringify({ how: q.method, body, from: q.headers.referer || "", cookie: q.headers.cookie || "" });
    r.end(`<!doctype html><title>${path}</title><script>ID = "${id}"; said = ${said}</script>${PAGES[path] || "<p>hi"}`);
  });
});
await new Promise((r) => s.listen(0, "127.0.0.1", r)); s.unref();
const U = "http://127.0.0.1:" + s.address().port;
export function before(home) { writeFileSync(join(home, "settings.json"), JSON.stringify({ welcomed: true })); }
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { BrowserWindow } = process.mainModule.require("electron");
globalThis.UNTIL = async (f, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await f()) return true; } catch {} await sleep(30); } return false; };
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.PAGE = (js, wc = R.active.view.webContents) => wc.executeJavaScript(js);
globalThis.POPS = () => BrowserWindow.getAllWindows().filter((w) => !R.windows.some((x) => x.win === w));
// (a press before the page's first frame is thrown away by Chromium: drawn first)
globalThis.CLICK = async (sel, wc = R.active.view.webContents, modifiers = []) => { await UNTIL(() => wc.executeJavaScript("document.readyState === 'complete' && !!document.querySelector('" + sel + "')")); const p = await wc.executeJavaScript("(async () => { await Promise.race([new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f))), new Promise((f) => setTimeout(f, 500))]); const r = document.querySelector('" + sel + "').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()");
  for (const type of ["mouseMove", "mouseDown", "mouseUp"]) wc.sendInputEvent({ type, ...p, button: "left", clickCount: 1, modifiers }); };
globalThis.AT = (path) => UNTIL(() => R.active.title === path && !R.active.loading);
// back to one tab on the shop
globalThis.SHOP = async () => { for (const w of POPS()) w.destroy(); while (R.tabs.length > 1) R.closeTab(R.tabs.at(-1)); R.go("${U}/shop?" + Math.random()); await UNTIL(() => PAGE("got.length === 0 && !!document.forms.f")); await sleep(120); globalThis.shop = R.active; };
globalThis.NEXT = async (press) => { const n = R.windows.length; await press(); await UNTIL(() => R.windows.length === n + 1 && R.windows.at(-1).tabs.length); return R.windows.length === n + 1 ? R.windows.at(-1).tabs[0].view.webContents : null; };
globalThis.ALONE = () => { for (const w of R.windows.slice(1)) { w.sure = true; w.win.close(); } R.use(R.windows[0]); };
globalThis.TOLD = () => PAGE("({ got, handle: !!w, closed: w ? w.closed : null })", shop.view.webContents);`;
const scene = (name, js) => ({ js: `await SHOP(); const [ok, got] = await (async () => { ${js} })(); return CHECK(${JSON.stringify(name)}, ok, got);` });
export default [
  { js: H + `R.win.setContentSize(1280, 800); return "";` },
  scene("a login opened in a tab: it knows who opened it, says so, and goes", `await CLICK("#tab"); const at = await AT("/login"), knows = await PAGE("!!opener"), told = await TOLD(); await CLICK("#in"); const back = await UNTIL(() => R.active === shop && R.tabs.length === 1); await sleep(100); const end = await TOLD();
    return [at && knows && told.handle && back && end.got.join() === "in" && end.closed, { at, knows, told, back, end }];`),
  scene("an empty tab first, its address after", `await CLICK("#late"); const n = await UNTIL(() => R.tabs.length === 2), at = await AT("/login"); return [n && at, { n, at, url: R.active.url }];`),
  scene("opened twice by one name: the same tab", `await CLICK("#named"); await AT("/login"); R.select(shop); await sleep(200); await CLICK("#named"); await sleep(600); const url = R.tabs[1]?.view.webContents.getURL(); return [R.tabs.length === 2 && url.endsWith("?2") && R.active === R.tabs[1], { tabs: R.tabs.length, url, front: R.active.title }];`),
  scene("a page written into a new tab", `await CLICK("#write"); const n = await UNTIL(() => R.tabs.length === 2 && R.active !== shop); await sleep(300); const text = await PAGE("document.body.innerText"); return [n && text === "paid" && R.active.title === "receipt", { n, text, title: R.active.title }];`),
  scene("a page made by the page (blob:)", `await CLICK("#blob"); const n = await UNTIL(() => R.tabs.length === 2 && R.active !== shop); await sleep(400); const text = n && await PAGE("document.body.innerText"); return [n && text === "from the shop", { n, text, title: R.active.title }];`),
  scene("a form sent to a new tab: what was filled in arrives", `await CLICK("#paper"); await AT("/said"); const said = await PAGE("said"); return [said?.how === "POST" && said.body === "who=robin" && R.tabs.length === 2, said];`),
  scene("a form sent to a small window: it arrives there", `await CLICK("#check"); await UNTIL(async () => POPS().length === 1 && await PAGE("!!window.said", POPS()[0].webContents)); const p = POPS()[0], said = p && await PAGE("window.said", p.webContents); return [said?.how === "POST" && said.body === "who=robin" && POPS().length === 1 && R.tabs.length === 1, { said, windows: POPS().length }];`),
  scene("a login in a small window: it says so and goes", `await CLICK("#small"); await UNTIL(async () => POPS().length === 1 && await PAGE("!!document.querySelector('#in')", POPS()[0].webContents)); await sleep(200); const p = POPS()[0]; await CLICK("#in", p.webContents); const gone = await UNTIL(() => POPS().length === 0); await sleep(100); const end = await TOLD(); return [gone && end.got.join() === "in" && end.closed, { gone, end }];`),
  scene("a link to a new tab: where it came from is said, the page behind is not handed over", `await CLICK("#link"); await AT("/said"); const said = await PAGE("said"), opener = await PAGE("!!opener"); await SHOP(); await CLICK("#kin"); await AT("/said"); const kin = await PAGE("!!opener"); return [said.from.includes("/shop") && !opener && kin, { from: said.from, opener, kin }];`),
  scene("a link opened behind (Ctrl): the same, and it stays behind", `await CLICK("#link", undefined, ["control"]); await UNTIL(() => R.tabs.length === 2 && !R.tabs[1].loading); await sleep(200); const said = await PAGE("said", R.tabs[1].view.webContents); return [R.active === shop && said.from.includes("/shop"), { front: R.active.title, from: said.from }];`),
  scene("sent away to sign in and back again: signed in", `R.go("${U}/go"); await AT("/go"); await CLICK("#away"); const at = await AT("/said"), said = await PAGE("said"); return [at && said.cookie.includes("in=7"), { at, said, url: R.active.url }];`),
  scene("a tab opened for a file only: the file comes, no empty tab or window is left", `await CLICK("#file"); await sleep(1200); const tabs = R.tabs.map((t) => t.url), front = R.active === shop; await SHOP(); await CLICK("#smallfile"); await sleep(1200); const windows = POPS().length; return [tabs.length === 1 && front && windows === 0 && R.downloads?.length !== 0, { tabs, front, windows, files: R.downloads?.length }];`),
  scene("written into while its address is on the way: the address is not shown for it", `await CLICK("#trick"); await UNTIL(() => R.tabs.length === 2); await sleep(500); const t = R.active, soon = [t.url, await R.win.webContents.executeJavaScript("document.querySelector('.address input').value")]; const then = await UNTIL(() => t.url.endsWith("/slow")); await SHOP(); await PAGE("trick.dataset.size = 'width=420,height=500'"); await CLICK("#trick"); await UNTIL(() => POPS().length === 1); await sleep(500); const title = POPS()[0].getTitle(); await UNTIL(() => /slow$/.test(POPS()[0].getTitle())); const last = POPS()[0].getTitle(); return [!soon.join().includes("localhost") && then && !title.includes("localhost") && last.startsWith("localhost"), { soon, then, title, last }];`),
  scene("a tab waiting for the login it opened is not sent to sleep; done, it is", `await CLICK("#tab"); await AT("/login"); const slept = R.sleepTab(shop); await CLICK("#in"); await UNTIL(() => R.active === shop && R.tabs.length === 1); R.newTab("${U}/x"); await AT("/x"); const after = await UNTIL(() => R.sleepTab(shop)); await UNTIL(() => !shop.closing); return [!slept && after, { slept, after }];`),
  scene("the window closed: the small windows its tabs opened go with it", `const w = R.createWindow({ urls: ["${U}/shop"] }); await sleep(1000); R.use(w); globalThis.shop = R.active; await CLICK("#small"); const n = await UNTIL(() => POPS().length === 1); await sleep(200); w.win.close(); const gone = await UNTIL(() => POPS().length === 0); await sleep(200); R.use(R.windows[0]); return [n && gone && R.windows.length === 1, { n, gone, windows: R.windows.length }];`),
  scene("a small window's named tab called again comes to the front; the site its tab went on to does not answer for it", `await CLICK("#small"); await UNTIL(async () => POPS().length === 1 && await PAGE("!!document.querySelector('#in')", POPS()[0].webContents)); await sleep(200); const p = POPS()[0].webContents; await PAGE("document.body.innerHTML = '<button id=again>again</button>'; again.onclick = () => window.open('/said', 'third'); 1", p); await sleep(100);
    await CLICK("#again", p); await UNTIL(() => R.tabs.length === 2); await sleep(300); R.select(shop); await CLICK("#again", p); const front = await UNTIL(() => R.active === R.tabs[1], 1500), n = R.tabs.length; R.select(shop); await sleep(100);
    R.go("${U.replace("127.0.0.1", "localhost")}/other"); await AT("/other"); R.grants["${U.replace("127.0.0.1", "localhost")}"] = { popups: true }; await sleep(5000); /* the press is over */ await PAGE("window.open('/said', 'fourth'), 1", p); await sleep(500); const held = R.tabs.length === n && !R.asks.length; delete R.grants["${U.replace("127.0.0.1", "localhost")}"]; return [front && n === 2 && held, { front, n, tabs: R.tabs.length, asks: R.asks.length }];`),
  // with Shift: a new Rove window (NEXT: its first tab's page), and still the page's own
  scene("Shift+click on a form: a new window, and what was filled in arrives", `const page = await NEXT(() => CLICK("#paper", undefined, ["shift"])); await UNTIL(() => PAGE("!!window.said", page)); const said = page && await PAGE("window.said", page), n = R.windows.length; ALONE(); return [n === 2 && said?.how === "POST" && said.body === "who=robin", { n, said }];`),
  scene("a login opened with Shift: it knows who opened it, says so, and its window goes", `const page = await NEXT(() => CLICK("#tab", undefined, ["shift"])); await UNTIL(() => PAGE("!!document.querySelector('#in')", page)); const knows = page && await PAGE("!!opener", page); await sleep(200); await CLICK("#in", page); const gone = await UNTIL(() => R.windows.length === 1); await sleep(100); R.use(R.windows[0]); const end = await TOLD(); ALONE(); return [knows && gone && end.got.join() === "in" && end.closed, { knows, gone, end }];`),
  scene("a page made by the page, with Shift", `const page = await NEXT(() => CLICK("#blob", undefined, ["shift"])); await sleep(400); const text = page && await PAGE("document.body.innerText", page); ALONE(); return [text === "from the shop", { text }];`),
  scene("a link Shift+clicked: where it came from is said, the shop is not handed over", `const page = await NEXT(() => CLICK("#link", undefined, ["shift"])); await UNTIL(() => PAGE("!!window.said", page)); const said = page && await PAGE("said", page), opener = page && await PAGE("!!opener", page), url = R.windows[1]?.tabs[0]?.url; ALONE(); return [said?.from.includes("/shop") && !opener && url === "${U}/said", { from: said?.from, opener, url }];`),
  scene("the same from a small window, private too", `const p = R.createWindow({ priv: true, urls: ["${U}/shop"] }); await sleep(1000); R.use(p); globalThis.shop = R.active; await CLICK("#small"); await UNTIL(async () => POPS().length === 1 && await PAGE("!!document.querySelector('#in')", POPS()[0].webContents)); await sleep(200); const small = POPS()[0].webContents;
    await PAGE("document.body.innerHTML = '<form name=f method=post action=/said target=_blank><input name=who value=robin><button id=send>send</button></form>', 1", small); const page = await NEXT(() => CLICK("#send", small, ["shift"])); await UNTIL(() => PAGE("!!window.said", page)); const said = page && await PAGE("window.said", page), w = R.windows.at(-1), priv = w !== p && w.private && page?.session === p.ses; ALONE(); return [said?.how === "POST" && said.body === "who=robin" && priv, { said, priv }];`),
  scene("the shop closes the tab it opened", `await CLICK("#tab"); await AT("/login"); R.select(shop); await sleep(200); await PAGE("w && w.close(), 1"); const gone = await UNTIL(() => R.tabs.length === 1); return [gone && R.active === shop, { gone }];`),
  scene("the shop's tab closed: the login goes on", `await CLICK("#tab"); await AT("/login"); const l = R.active; R.closeTab(shop); await sleep(500); const alive = R.tabs.length === 1 && R.active === l && await PAGE("document.title"); await SHOP(); await CLICK("#small"); await UNTIL(() => POPS().length === 1); await sleep(300); R.newTab("${U}/x"); R.closeTab(shop); await sleep(600); const windows = POPS().length, p = POPS()[0]; let more = 0, titled = "";
    if (p) { await PAGE("document.body.innerHTML = '<button id=again>again</button>'; again.onclick = () => window.open('/said', '', 'width=300,height=300'); 1", p.webContents); await sleep(200); await CLICK("#again", p.webContents); await UNTIL(() => POPS().length === 2); await sleep(500); more = POPS().length; titled = POPS().find((w) => w !== p)?.getTitle(); }
    return [alive === "/login" && windows === 1 && more === 2 && titled.endsWith("· /said"), { alive, windows, more, titled }];`),
  scene("a private window's: the same, and it stays private", `const p = R.createWindow({ priv: true, urls: ["${U}/shop"] }); await sleep(1000); R.use(p); globalThis.shop = R.active; await CLICK("#tab"); const at = await AT("/login"); R.use(p); const knows = await PAGE("!!opener"), same = R.active.view.webContents.session === shop.view.webContents.session; await CLICK("#in"); const back = await UNTIL(() => { R.use(p); return R.tabs.length === 1; }); const told = await TOLD(); for (const w of POPS()) w.destroy(); p.win.destroy(); await sleep(300); R.use(R.windows[0]); return [at && knows && same && back && told.got.join() === "in", { at, knows, same, back, told }];`),
];
