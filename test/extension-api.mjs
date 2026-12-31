// node test/drive.mjs test/extension-api.mjs: what an extension's own pages and worker have of chrome.* and browser.*
// (extension.preload.cjs, extension-api.cjs). Three small extensions put in the Extensions folder, pages on 127.0.0.1:
// "full" asks for a lot, "none" for nothing, "press" for activeTab only. storage.sync is a store of its own, and what
// an older Rove had kept in storage.local for it is there. Each line prints ok or FAIL.
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

const ids = {};
export async function before(home, runOnce) {
  const site = createServer((q, s) => { s.writeHead(200, { "content-type": "text/html", "set-cookie": "login=secret; HttpOnly" }); s.end(`<title>${q.url}</title><p>These are plain English words that are easy to tell for a language guesser.`); });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  site.unref();
  const urls = ["a", "b", "c"].map((p) => `http://127.0.0.1:${site.address().port}/${p}`);
  writeFileSync(join(home, "tabs.json"), JSON.stringify({ windows: [{ urls, titles: urls, pinned: [], group: [], groups: [], active: 1, bounds: null, nav: urls.map((url) => ({ entries: [{ url, title: url }], index: 0 })) }] }));
  const sets = {
    full: { permissions: ["tabs", "storage", "cookies", "contextMenus", "notifications", "webNavigation", "bookmarks", "sidePanel", "privacy", "identity"], host_permissions: ["<all_urls>"], action: { default_popup: "page.html" }, commands: { go: { description: "g" } },
      background: { service_worker: "worker.js" }, content_scripts: [{ matches: ["http://127.0.0.1/*"], js: ["content.js"] }] },
    none: {}, press: { permissions: ["activeTab"], action: {}, background: { service_worker: "pressed.js" } },
  };
  for (const [name, more] of Object.entries(sets)) {
    const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" });
    const id = ids[name] = [...createHash("sha256").update(der).digest("hex").slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
    const at = join(home, "Extensions", id, "1.0_0"); mkdirSync(at, { recursive: true });
    writeFileSync(join(at, "manifest.json"), JSON.stringify({ manifest_version: 3, name, version: "1.0", key: der.toString("base64"), ...more }));
    writeFileSync(join(at, "page.html"), "<!doctype html><title>page</title>");
    // the first start (an older Rove): settings kept where the older one kept them. Its worker says what it has at once
    writeFileSync(join(at, "worker.js"), `chrome.bookmarks.onCreated.addListener(() => {}); chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
      chrome.storage.sync.get(null).then((had) => chrome.storage.session.set({ had, worker: [typeof browser.windows?.getAll, typeof browser.contextMenus?.create, typeof browser.commands?.getAll].join() }));
      chrome.runtime.onInstalled.addListener(() => chrome.storage.local.set({ theme: "dark", both: "old", cache: "x".repeat(20000) }));`);
    writeFileSync(join(at, "content.js"), `chrome.storage.sync.get(null).then((o) => { document.documentElement.dataset.sync = JSON.stringify(o); });`);
    writeFileSync(join(at, "pressed.js"), `chrome.action.onClicked.addListener((tab) => chrome.storage?.session.set({ tab }) ?? (globalThis.tab = tab)); chrome.runtime.onMessage.addListener((m, s, a) => { a(globalThis.tab || null); });`);
  }
  await runOnce(5000);
  rmSync(join(home, "extensions.json")); // as an older Rove, which had none
}

// in a page of the extension `name`: what the expression comes to
const H = `const { BrowserWindow } = process.mainModule.require("electron");
  globalThis.SES = R.active.view.webContents.session; globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  globalThis.IDS = Object.fromEntries(SES.extensions.getAllExtensions().map((e) => [e.name, e.id])); globalThis.PAGES = {};
  for (const n in IDS) { PAGES[n] = new BrowserWindow({ show: false, webPreferences: { session: SES, sandbox: true } }); await PAGES[n].loadURL("chrome-extension://" + IDS[n] + "/page.html"); }
  globalThis.IN = (n, js) => PAGES[n].webContents.executeJavaScript("(async () => { const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); " + js + " })()", true).catch((e) => "ERR " + e.message);
  globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
  globalThis.WC = (i) => R.tabs[i].view.webContents.id;`;
const step = (name, page, js, ok) => ({ js: `const got = await IN(${JSON.stringify(page)}, ${JSON.stringify(js)}); return CHECK(${JSON.stringify(name)}, (${ok})(got), got);` });
export default [
  { wait: 1500, js: H },
  step("storage.sync: what the older Rove kept in local is there as its worker comes up, but the one too big", "full",
    `for (let i = 0; i < 40; i++) { const { had } = await chrome.storage.session.get("had"); if (had) return { had: Object.keys(had).sort(), theme: had.theme }; await sleep(100); }`, `(g) => g?.theme === "dark" && g.had.join() === "both,theme"`),
  step("a worker that listens to what Rove does not have comes up, with browser.* whole", "full", `return (await chrome.storage.session.get("worker")).worker;`, `(g) => g === "function,function,function"`),
  step("storage.sync and storage.local are two stores, and a change says which", "full",
    `const where = new Promise((r) => chrome.storage.onChanged.addListener((c, area) => r(area))); await chrome.storage.sync.set({ both: "new" }); return [(await chrome.storage.local.get("both")).both, (await browser.storage.sync.get("both")).both, await where, chrome.storage.sync.QUOTA_BYTES, Object.keys(await chrome.storage.managed.get(null)).length];`,
    `(g) => JSON.stringify(g) === '["old","new","sync",102400,0]'`),
  { js: `const wc = R.active.view.webContents; wc.reload(); await sleep(900); const got = JSON.parse(await wc.executeJavaScript("document.documentElement.dataset.sync || '{}'")); return CHECK("a page's content script reads the same storage.sync", got.both === "new" && got.theme === "dark", got.both + " " + got.theme);` },
  step("what fails says so: a promise is rejected, a callback has runtime.lastError, and it is gone after", "full",
    `const p = await chrome.tabs.get(99999).then(() => "none", (e) => e.message), c = await new Promise((r) => browser.tabs.get(99999, (t) => r([t === undefined, chrome.runtime.lastError?.message, browser.runtime.lastError?.message]))); return [p, ...c, chrome.runtime.lastError === undefined, await chrome.sidePanel.getOptions({}).catch((e) => e.message)];`,
    `(g) => JSON.stringify(g) === JSON.stringify(["No tab with id: 99999.", true, "No tab with id: 99999.", "No tab with id: 99999.", true, "chrome.sidePanel.getOptions is not available in Rove"])`),
  step("an event: one listener taken off hears no more, one that throws does not stop the next", "full",
    `const heard = [], a = () => heard.push("a"), b = () => { heard.push("b"); throw new Error("mine"); }, c = () => heard.push("c"), e = chrome.tabs.onUpdated; self.onerror = () => true; for (const f of [a, b, c, c]) e.addListener(f); e.removeListener(a);
     const has = [e.hasListener(a), e.hasListener(b), e.hasListeners()], [t] = await chrome.tabs.query({ active: true }); await chrome.tabs.update(t.id, { muted: true }); await sleep(400); await chrome.tabs.update(t.id, { muted: false }); e.removeListener(b); e.removeListener(c); return { has, heard: heard.slice(0, 2).join(), a: heard.includes("a"), left: e.hasListeners() };`,
    `(g) => g.has?.join() === "false,true,true" && g.heard === "b,c" && !g.a && !g.left`),
  step("tabs.query by address (no port in it: every port), by title, by window", "full",
    `const n = async (q) => (await chrome.tabs.query(q)).length; return [await n({ url: "http://127.0.0.1/*" }), await n({ url: ["*://127.0.0.1/a", "https://*/*"] }), await n({ title: "/b*" }), await n({ url: "<all_urls>", currentWindow: true }), await n({ url: "*://*.example.com/*" })];`, `(g) => g.join() === "3,1,1,3,0"`),
  step("tabs: moved, pinned, a second of it, and told of each", "full",
    `const heard = []; chrome.tabs.onMoved.addListener((id, m) => heard.push(m.fromIndex + ">" + m.toIndex)); chrome.tabs.onUpdated.addListener((id, c) => { if ("pinned" in c) heard.push("pinned " + c.pinned); });
     await sleep(100); const all = await chrome.tabs.query({ url: "http://127.0.0.1/*" }), c = all[2]; const moved = (await chrome.tabs.move(c.id, { index: 0 })).index; await chrome.tabs.update(c.id, { pinned: true }); const pinned = (await chrome.tabs.get(c.id)).pinned; await chrome.tabs.update(c.id, { pinned: false }); const twin = await chrome.tabs.duplicate(c.id);
     await sleep(300); const place = (await chrome.tabs.get(twin.id)).index; await chrome.tabs.remove(twin.id); await chrome.tabs.move(c.id, { index: -1 }); await sleep(200); return { moved, pinned, twin: twin.id !== c.id, place, heard: heard.join(" ") };`,
    `(g) => g.moved === 0 && g.pinned && g.twin && g.place === 1 && /^2>0 pinned true pinned false 0>/.test(g.heard)`),
  step("a picture of the tab in front, its language, its window with its tabs", "full",
    `const png = await chrome.tabs.captureVisibleTab(null, { format: "png" }), jpg = await chrome.tabs.captureVisibleTab(); const [t] = await chrome.tabs.query({ active: true }); const w = await chrome.windows.get(t.windowId, { populate: true }), bare = await chrome.windows.getCurrent();
     return [png.slice(0, 15), jpg.slice(0, 16), await chrome.tabs.detectLanguage(t.id), w.tabs.length, w.type, "tabs" in bare];`, `(g) => JSON.stringify(g) === '["data:image/png;","data:image/jpeg;","en",3,"normal",false]'`),
  step("menus: a second of one name, one under none and a change of none are errors", "full",
    `const make = (p) => new Promise((r) => chrome.contextMenus.create(p, () => r(chrome.runtime.lastError?.message || "made"))); return [await make({ id: "m", title: "M", contexts: ["action"] }), await make({ id: "m", title: "M" }), await make({ id: "n", parentId: "x", title: "N" }), await chrome.contextMenus.update("m", { title: "M2" }).then(() => "changed"), await chrome.contextMenus.update("z", {}).catch((e) => e.message), await make({ id: "o", parentId: "m", title: "O" }), await chrome.contextMenus.update("m", { parentId: "o" }).catch((e) => e.message), await chrome.contextMenus.removeAll().then(() => make({ id: "m", title: "M" }))];`,
    `(g) => g[5] === "made" && /under it/.test(g[6]) && g[7] === "made" && g[0] === "made" && /duplicate id m/.test(g[1]) && /with id x/.test(g[2]) && g[3] === "changed" && /with id z/.test(g[4])`),
  step("the button: its number, colours, a drawn icon, off and on; a setting it may not change says so", "full",
    `const a = chrome.action, x = new OffscreenCanvas(16, 16).getContext("2d"); x.fillStyle = "red"; x.fillRect(0, 0, 16, 16); await a.setBadgeText({ text: "3" }); await a.setBadgeBackgroundColor({ color: [255, 0, 0, 255] }); await a.setIcon({ imageData: x.getImageData(0, 0, 16, 16) });
     await a.disable(); const off = await a.isEnabled(); await a.enable(); return [await a.getBadgeText({}), await a.getBadgeBackgroundColor({}), off, await a.isEnabled(), (await a.getPopup({})) === chrome.runtime.getURL("page.html"), (await chrome.privacy.network.webRTCIPHandlingPolicy.get({})).levelOfControl, chrome.identity.getRedirectURL("x")];`,
    `(g) => g[0] === "3" && g[1] === "rgba(255,0,0,1)" && !g[2] && g[3] && g[4] && g[5] === "not_controllable" && /chromiumapp\\.org\\/x$/.test(g[6])`),
  { js: `const r = await process.mainModule.require("electron").session.defaultSession.fetch("crx://extension-icon/" + IDS.full + "/16/2?partition=persist:rove").then(async (r) => Buffer.from(await r.arrayBuffer()));
    const i = process.mainModule.require("electron").nativeImage.createFromBuffer(r), px = [...i.toBitmap().subarray(0, 4)]; return CHECK("the icon drawn is the one shown", px.join() === "0,0,255,255", px);` },
  step("the button off everywhere but on one tab; a tab of its own choosing put to sleep", "full",
    `const [t] = await chrome.tabs.query({ active: true }); await chrome.action.disable(); await chrome.action.enable(t.id); const got = [await chrome.action.isEnabled(), await chrome.action.isEnabled(t.id)]; await chrome.action.enable(); const slept = await chrome.tabs.discard(); return [...got, slept.id !== t.id];`, `(g) => g.join() === "false,true,true"`),
  step("cookies of a site it may read", "full", `const url = (await chrome.tabs.query({ active: true }))[0].url; return [(await chrome.cookies.get({ url, name: "login" }))?.value, (await chrome.cookies.getAll({})).length];`, `(g) => g[0] === "secret" && g[1] >= 1`),
  // ---- who may know what
  step("one that asked for nothing has no cookies, menus or notifications, and sees tabs without an address or a title", "none",
    `const l = await chrome.tabs.query({}); return [typeof chrome.cookies, typeof browser.cookies, typeof chrome.contextMenus, typeof chrome.notifications, l.length, l.some((t) => t.url || t.title || t.favIconUrl), (await chrome.tabs.query({ url: "http://127.0.0.1/*" })).length, await chrome.tabs.captureVisibleTab().catch((e) => e.message)];`,
    `(g) => JSON.stringify(g.slice(0, 7)) === '["undefined","undefined","undefined","undefined",3,false,0]' && /permission is required/.test(g[7])`),
  { js: `const ask = (name, ...args) => R.exts.router.onExtensionMessage({ type: "frame", sender: PAGES.none.webContents }, IDS.none, name, ...args).then(() => "given", (e) => e.message);
    const got = [await ask("cookies.getAll", {}), await ask("notifications.getAll"), await ask("webNavigation.getAllFrames", { tabId: WC(1) })];
    return CHECK("nor when it asks Rove past chrome.*", got.every((m) => /has not asked for/.test(m)), got);` },
  { js: `const site = R.active.view.webContents.getURL(), got = await IN("press", "return [(await chrome.tabs.query({ active: true }))[0].url || null];");
    await R.exts.router.onExtensionMessage({ type: "frame", sender: PAGES.press.webContents }, IDS.press, "browserAction.activate", { eventType: "click", extensionId: IDS.press, tabId: R.active.view.webContents.id }); await sleep(600);
    got.push(await IN("press", "return (await chrome.tabs.query({ active: true }))[0].url;"), await IN("press", "return (await chrome.runtime.sendMessage(1))?.url;"), await IN("press", "return (await chrome.tabs.query({ active: false })).some((t) => t.url);"), String(await IN("press", "return chrome.tabs.captureVisibleTab();")).slice(0, 10));
    await R.active.view.webContents.loadURL(site.replace("127.0.0.1", "localhost")); await sleep(500); got.push(await IN("press", "return (await chrome.tabs.query({ active: true }))[0].url || null;"));
    return CHECK("its button pressed on a tab (activeTab): that tab's address and picture, not the others', and not the next site's", got[0] === null && got[1] === site && got[2] === site && got[3] === false && got[4] === "data:image" && got[5] === null, got);` },
  { js: `const n = R.windows.length, got = await IN("full", "return [await chrome.windows.create({ url: 'https://example.invalid/', incognito: true })];"); const w = R.windows.at(-1); got.push(R.windows.length - n, w.private); if (w.private) w.win.close();
    return CHECK("a window asked for as private is a private one", got[0] === null && got[1] === 1 && got[2] === true, got);` },
  { js: `for (const n in PAGES) PAGES[n].destroy();` },
];
