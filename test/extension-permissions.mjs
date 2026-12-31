// node test/drive.mjs test/extension-permissions.mjs: scripts an extension puts into the tab the user pressed it on
// (activeTab, extension-scripts.cjs), what it asks for later (chrome.permissions.request), and its pages in a frame of
// a site's page. "hand" may do nothing on any site by its manifest. Two sites: 127.0.0.1 and localhost. Each line
// prints ok or FAIL.
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

const ids = {}; let port = 0;
export async function before(home) {
  const site = createServer((q, s) => {
    s.writeHead(200, { "content-type": "text/html", "content-security-policy": "script-src 'none'" });
    s.end(`<title>Page ${q.url}</title><p id=p>page</p>${q.url === "/top" ? `<iframe src="/in"></iframe><iframe src="http://localhost:${port}/other"></iframe><iframe src="chrome-extension://${ids.hand}/frame.html"></iframe><iframe src="chrome-extension://${ids.hand}/frame.html?2"></iframe>` : ""}`);
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r)); site.unref(); port = site.address().port;
  const urls = ["http://127.0.0.1", "http://127.0.0.1", "http://localhost"].map((h, i) => `${h}:${port}/${"abc"[i]}`);
  writeFileSync(join(home, "tabs.json"), JSON.stringify({ windows: [{ urls, titles: urls, pinned: [], group: [], groups: [], active: 0, bounds: null, nav: urls.map((url) => ({ entries: [{ url, title: url }], index: 0 })) }] }));
  const sets = {
    hand: { permissions: ["activeTab", "scripting", "storage"], optional_permissions: ["bookmarks", "tabs", "cookies", "topSites", "declarativeNetRequest"], optional_host_permissions: ["http://localhost/*", "https://*.example.com/*"], default_locale: "en",
      action: {}, background: { service_worker: "worker.js" }, web_accessible_resources: [{ resources: ["frame.html"], matches: ["<all_urls>"] }] },
    old: { manifest_version: 2, permissions: ["activeTab"], optional_permissions: ["http://localhost/*"], browser_action: {} },
    bare: { permissions: ["scripting"] },
  };
  for (const [name, more] of Object.entries(sets)) {
    const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" });
    const id = ids[name] = [...createHash("sha256").update(der).digest("hex").slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
    const at = join(home, "Extensions", id, "1.0_0"); mkdirSync(more.default_locale ? join(at, "_locales", "en") : at, { recursive: true });
    const put = (f, text) => writeFileSync(join(at, f), text);
    put("manifest.json", JSON.stringify({ manifest_version: 3, name, version: "1.0", key: der.toString("base64"), ...more }));
    if (more.default_locale) put("_locales/en/messages.json", JSON.stringify({ hi: { message: "Hi $WHO$, $1!", placeholders: { who: { content: "$2" } } } }));
    put("page.html", "<!doctype html><title>page</title><script src=page.js></script>"); put("page.js", "");
    put("frame.html", "<!doctype html><title>frame</title><script src=frame.js></script>");
    put("frame.js", `chrome.tabs.getCurrent().then((t) => { globalThis.mine = t?.id; }, () => {}); globalThis.seen = []; chrome.tabs.onUpdated?.addListener((id, c) => seen.push(id)); chrome.runtime.onMessage.addListener(() => {});`);
    put("worker.js", `chrome.runtime.onMessage.addListener((m, from, answer) => { if (m.sum) { setTimeout(() => answer({ sum: m.sum[0] + m.sum[1], from: [from.id, from.tab?.id, from.url, from.frameId] }), 50); return true; } });`);
    put("in.js", `document.getElementById("p").dataset.file = "in"; chrome.runtime.onMessage.addListener((m, from, answer) => { if (m === "hello") answer("page says hi to " + from.id); }); "last"`);
  }
}

const H = () => `globalThis.BrowserWindow = process.mainModule.require("electron").BrowserWindow; globalThis.fs = process.mainModule.require("node:fs"); globalThis.path = process.mainModule.require("node:path"); globalThis.PORT = ${port};
  globalThis.SES = R.active.view.webContents.session; globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  globalThis.IDS = Object.fromEntries(SES.extensions.getAllExtensions().map((e) => [e.name, e.id])); globalThis.PAGES = {};
  globalThis.PAGE = async (n) => { PAGES[n] = new BrowserWindow({ show: false, webPreferences: { session: SES, sandbox: true } }); await PAGES[n].loadURL("chrome-extension://" + IDS[n] + "/page.html"); };
  for (const n in IDS) await PAGE(n);
  // gesture: as if just pressed
  globalThis.IN = (n, js, gesture = true) => PAGES[n].webContents.executeJavaScript("(async () => { const no = (f) => Promise.race([Promise.resolve().then(f), new Promise((r) => setTimeout(() => r('HANG'), 4000))]).catch((e) => 'ERR ' + e.message), title = (tabId, more) => no(() => chrome.scripting.executeScript({ target: { tabId }, func: () => document.title, ...more }).then((r) => r[0].result)); " + js + " })()", gesture).catch((e) => "ERR " + e.message);
  globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
  globalThis.WC = (i) => R.tabs[i].view.webContents; globalThis.T = (i) => WC(i).id;
  globalThis.READY = async (i) => { R.select(R.tabs[i]); for (let n = 0; n < 60 && (WC(i).isLoading() || !/^http/.test(WC(i).getURL())); n++) await sleep(50); await sleep(150); };
  globalThis.PRESS = async (n, i) => { await R.exts.router.onExtensionMessage({ type: "frame", sender: PAGES[n].webContents }, IDS[n], "browserAction.activate", { eventType: "click", extensionId: IDS[n], tabId: T(i) }); };
  globalThis.ASKED = async () => { for (let i = 0; i < 40 && !R.asks.length; i++) await sleep(50); return R.asks[0]; };
  globalThis.BAR = () => R.win.webContents.executeJavaScript("(async () => { await new Promise((r) => setTimeout(r, 200)); return [askWho.textContent, askWhat.textContent, askNo.textContent, askYes.textContent]; })()");
  globalThis.SAME = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  await READY(1); await READY(2); await READY(0);`;
const REFUSED = /^ERR Cannot access/;
const go = (url, i) => `WC(${i}).loadURL("${url}".replace("PORT", PORT)); await sleep(100); await READY(${i});`;
export default [
  { wait: 1500, get js() { return H(); } },
  // ---- the pressed tab
  { js: `const before = await IN("hand", "return await title(" + T(0) + ")"); await PRESS("hand", 0);
    const got = [before, await IN("hand", "return [await title(" + T(0) + "), await title(" + T(1) + "), await title(" + T(2) + ")]"), await IN("bare", "return await title(" + T(0) + ")")];
    return CHECK("a script goes into the tab it was pressed on, not before, not into another tab, not another's extension", ${REFUSED}.test(got[0]) && got[1][0] === "Page /a" && ${REFUSED}.test(got[1][1]) && ${REFUSED}.test(got[1][2]) && ${REFUSED}.test(got[2]), got);` },
  { js: `const t = T(0), got = await IN("hand", "return [await no(() => chrome.scripting.executeScript({ target: { tabId: " + t + " }, files: ['in.js'] })), await title(" + t + ", { func: (a, b) => [a.x, b, typeof chrome.runtime.sendMessage, chrome.runtime.id, chrome.runtime.getURL('in.js'), chrome.i18n.getMessage('hi', ['one', 'two']), chrome.runtime.getManifest().name], args: [{ x: 1 }, 'two'] }), await title(" + t + ", { world: 'MAIN', func: () => [typeof chrome === 'undefined' || !chrome.runtime?.id, document.getElementById('p').dataset.file] }), await no(() => chrome.scripting.executeScript({ target: { tabId: " + t + " }, func: async () => { throw new TypeError('its own'); } })), await no(() => chrome.scripting.executeScript({ target: { tabId: " + t + " }, files: ['../page.js'] })), await no(() => chrome.scripting.executeScript({ target: { tabId: " + t + " }, files: ['none.js'] }))]");
    return CHECK("a file and a function with its arguments, in a world with chrome.runtime and its words; world MAIN; what fails says so", got[0][0].result === "last" && got[0][0].frameId === 0 && SAME(got[1], [1, "two", "function", IDS.hand, "chrome-extension://" + IDS.hand + "/in.js", "Hi two, one!", "hand"]) && SAME(got[2], [true, "in"]) && /its own/.test(got[3]) && /^ERR/.test(got[4]) && /^ERR/.test(got[5]), got);` },
  { js: `const t = T(0), got = await IN("hand", "return [await title(" + t + ", { func: async () => { const r = await chrome.runtime.sendMessage({ sum: [2, 3] }), back = await new Promise((ok) => chrome.runtime.sendMessage({ sum: [1, 1] }, ok)); await chrome.storage.local.set({ from: 'page' }); return [r, back.sum, (await chrome.storage.local.get('from')).from]; } }), await no(() => chrome.tabs.sendMessage(" + t + ", 'hello')), await no(() => chrome.tabs.sendMessage(" + T(1) + ", 'hello')), (await chrome.storage.local.get('from')).from]");
    return CHECK("what it put there talks with its worker, both ways, and has its storage", SAME(got[0], [{ sum: 5, from: [IDS.hand, t, WC(0).getURL(), 0] }, 2, "page"]) && got[1] === "page says hi to " + IDS.hand && /Receiving end/.test(got[2]) && got[3] === "page", got);` },
  { js: `const t = T(0), look = () => WC(0).executeJavaScript("getComputedStyle(document.getElementById('p')).color"), css = "{ target: { tabId: " + t + " }, css: '#p { color: rgb(1, 2, 3) }' }", other = "{ target: { tabId: " + T(1) + " }, css: 'p { color: red }' }";
    const a = await look(), said = await IN("hand", "return [await no(() => chrome.scripting.insertCSS(" + css + ")), await no(() => chrome.scripting.insertCSS(" + other + "))]"), b = await look(); await IN("hand", "await chrome.scripting.removeCSS(" + css + ")"); const got = [a, b, await look(), said[1]];
    return CHECK("a style put in and taken out, not in another tab", a !== b && b === "rgb(1, 2, 3)" && got[2] === a && ${REFUSED}.test(got[3]), got);` },
  { js: `${go("http://127.0.0.1:PORT/a2", 0)} const same = await IN("hand", "return await title(" + T(0) + ")"); ${go("http://localhost:PORT/far", 0)} const far = await IN("hand", "return await title(" + T(0) + ")"); ${go("http://127.0.0.1:PORT/back", 0)} const back = await IN("hand", "return await title(" + T(0) + ")");
    return CHECK("it holds on that site, and is over once the tab has gone to another, there and back", same === "Page /a2" && ${REFUSED}.test(far) && ${REFUSED}.test(back), [same, far, back]);` },
  { js: `await PRESS("old", 0); const run = "new Promise((ok) => chrome.tabs.executeScript(TAB, { code: 'document.title' }, (r) => ok(chrome.runtime.lastError?.message || r)))", got = await IN("old", "return [await " + run.replace("TAB", T(0)) + ", await " + run.replace("TAB", T(1)) + "]");
    return CHECK("MV2's tabs.executeScript: the pressed tab only", SAME(got[0], ["Page /back"]) && /Cannot access/.test(got[1]), got);` },
  // ---- what it asks for later
  { js: `const got = await IN("hand", "return [await no(() => chrome.permissions.request({ permissions: ['history'] })), await no(() => chrome.permissions.request({ origins: ['http://127.0.0.1/*'] })), await no(() => chrome.permissions.request({ origins: ['<all_urls>'] })), await no(() => chrome.permissions.request({ permissions: ['declarativeNetRequest'] })), await no(() => chrome.permissions.request({ permissions: ['storage'] })), await no(() => chrome.permissions.contains({ permissions: ['bookmarks'] })), await no(() => chrome.permissions.contains({ origins: ['http://localhost/*'] })), typeof chrome.bookmarks.getTree]"), idle = await IN("hand", "await new Promise((r) => setTimeout(r, 5500)); return await no(() => chrome.permissions.request({ permissions: ['tabs'] }))", false);
    return CHECK("not asked for in the manifest, or not after a press: refused; what Rove has not: no; what it has: yes; the user is not asked", /^ERR/.test(got[0]) && /^ERR/.test(got[1]) && /^ERR/.test(got[2]) && got[3] === false && got[4] === true && got[5] === false && got[6] === false && /gesture/.test(idle) && !R.asks.length, [got, idle]);` },
  { js: `const going = IN("hand", "globalThis.told = []; chrome.permissions.onAdded.addListener((p) => told.push(['added', p])); chrome.permissions.onRemoved.addListener((p) => told.push(['removed', p])); return await no(() => chrome.permissions.request({ permissions: ['bookmarks', 'tabs'], origins: ['http://localhost/*'] }))"), a = await ASKED(), bar = await BAR(); R.answer(a.id, false);
    const got = [bar, await going, await IN("hand", "return [await chrome.permissions.contains({ origins: ['http://localhost/*'] }), told.length]")];
    return CHECK("asked, with what it is for; refused: false, and nothing is given", bar[0] === "hand" && /localhost/.test(bar[1]) && /즐겨찾기/.test(bar[1]) && /탭/.test(bar[1]) && bar[2] === "차단" && got[1] === false && SAME(got[2], [false, 0]), got);` },
  { js: `const going = IN("hand", "return await no(() => chrome.permissions.request({ permissions: ['bookmarks', 'tabs'], origins: ['http://localhost/*'] }))"), a = await ASKED(); R.answer(a.id, true);
    const got = [await going, await IN("hand", "return [await chrome.permissions.contains({ permissions: ['tabs'], origins: ['http://localhost/c*'] }), (await chrome.bookmarks.getTree()).length, (await chrome.tabs.get(" + T(1) + ")).title, await title(" + T(2) + "), await title(" + T(1) + "), await chrome.permissions.getAll(), told]"), R.asks.length];
    return CHECK("allowed: its bookmarks without a second question, every tab's title, a script into that site alone, and it is told", got[0] === true && got[1][0] && got[1][1] === 1 && got[1][2] === "Page /b" && got[1][3] === "Page /c" && ${REFUSED}.test(got[1][4]) && got[1][5].permissions.includes("bookmarks") && got[1][5].origins.includes("http://localhost/*") && SAME(got[1][6], [["added", { permissions: ["bookmarks", "tabs"], origins: ["http://localhost/*"] }]]) && got[2] === 0, got);` },
  { js: `const id = IDS.hand; await R.exts.setOn(id, false); await R.exts.setOn(id, true); PAGES.hand.destroy(); await PAGE("hand");
    const kept = await IN("hand", "return [await chrome.permissions.contains({ permissions: ['tabs'], origins: ['http://localhost/*'] }), await title(" + T(2) + "), await no(() => chrome.permissions.request({ permissions: ['tabs'] }))]"); await sleep(1000); const file = JSON.parse(fs.readFileSync(path.join(process.env.ROVE_HOME, "extensions.json"), "utf8")).given?.[id];
    return CHECK("kept while it is off, and on again: not asked again", SAME(kept, [true, "Page /c", true]) && SAME(file, { permissions: ["bookmarks", "tabs"], origins: ["http://localhost/*"] }) && !R.asks.length, [kept, file]);` },
  { js: `const got = await IN("hand", "return [await no(() => chrome.permissions.remove({ permissions: ['storage'] })), await no(() => chrome.permissions.remove({ permissions: ['tabs', 'bookmarks'], origins: ['http://localhost/*'] })), await chrome.permissions.contains({ permissions: ['tabs'] }), await title(" + T(2) + "), await no(() => chrome.bookmarks.getTree())]");
    return CHECK("given back: gone at once; what the manifest has cannot be", /^ERR/.test(got[0]) && got[1] === true && got[2] === false && ${REFUSED}.test(got[3]) && /^ERR/.test(got[4]), got);` },
  { js: `const going = IN("hand", "return await no(() => chrome.permissions.request({ permissions: ['tabs'] }))"); await ASKED(); const n = R.asks.length; await R.exts.setOn(IDS.hand, false); await sleep(200); const left = R.asks.length; await R.exts.setOn(IDS.hand, true); PAGES.hand.destroy(); await PAGE("hand");
    return CHECK("turned off while it is asked about: the question goes with it", n === 1 && left === 0, [n, left]);` },
  // ---- its page in a site's page
  { js: `R.newTab("http://127.0.0.1:" + PORT + "/top"); const i = R.tabs.indexOf(R.active); await READY(i); await sleep(600); const wc = WC(i), frames = wc.mainFrame.framesInSubtree.filter((f) => f.url.startsWith("chrome-extension:"));
    const has = await Promise.all(frames.map((f) => f.executeJavaScript("(async () => [typeof chrome.storage.local.get, typeof chrome.windows?.getAll, typeof chrome.action?.setBadgeText, mine, (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id])()").catch((e) => e.message)));
    WC(1).reload(); await sleep(700); const heard = await Promise.all(frames.map((f) => f.executeJavaScript("seen.length > 0"))), sites = await Promise.all(wc.mainFrame.framesInSubtree.filter((f) => /^http/.test(f.url)).map((f) => f.executeJavaScript("typeof chrome === 'undefined' || !chrome.tabs")));
    await PRESS("hand", i); const all = await IN("hand", "return (await no(() => chrome.scripting.executeScript({ target: { tabId: " + wc.id + ", allFrames: true }, func: () => document.title }))).map?.((r) => r.result)");
    return CHECK("an extension's page in a frame has chrome.* whole and hears its events; the site's own frames have none; a script for all frames goes into that site's", frames.length === 2 && has.every((h) => SAME(h, ["function", "function", "function", wc.id, wc.id])) && heard.every(Boolean) && sites.length === 3 && sites.every(Boolean) && SAME(all, ["Page /top", "Page /in"]), [has, heard, sites, all]);` },
  { js: `const wc = R.active.view.webContents, at = (path) => { const f = wc.mainFrame.framesInSubtree.find((x) => x.url.endsWith(path)); return f.frameTreeNodeId; }, frame = async (id) => await IN("hand", "return await title(" + wc.id + ", { target: { tabId: " + wc.id + ", frameIds: [" + id + "] } })");
    const got = [await frame(at("/in")), await frame(at("/other"))]; const going = IN("hand", "return await no(() => chrome.permissions.request({ origins: ['http://localhost/*'] }))"), a = await ASKED(); R.answer(a.id, true); await going; got.push(await frame(at("/other")));
    await wc.loadURL("http://127.0.0.1:" + PORT + "/b"); R.newTab("http://127.0.0.1:" + PORT + "/top"); await READY(R.tabs.indexOf(R.active)); const un = R.active.view.webContents; got.push(await IN("hand", "return [await title(" + un.id + "), await title(" + un.id + ", { target: { tabId: " + un.id + ", frameIds: [" + un.mainFrame.framesInSubtree.find((x) => x.url.endsWith("/other")).frameTreeNodeId + "] } }), (await no(() => chrome.scripting.executeScript({ target: { tabId: " + un.id + ", allFrames: true }, func: () => document.title }))).map?.((r) => r.result)]")); await IN("hand", "return chrome.permissions.remove({ origins: ['http://localhost/*'] })");
    return CHECK("a frame of another site in the pressed page is not that page; one of a site allowed is, in a page that is not", got[0] === "Page /in" && ${REFUSED}.test(got[1]) && got[2] === "Page /other" && ${REFUSED}.test(got[3][0]) && got[3][1] === "Page /other" && SAME(got[3][2], ["Page /other"]), got);` },
  { js: `const t = T(0); await PRESS("hand", 0); const look = () => WC(0).executeJavaScript("getComputedStyle(document.getElementById('p')).color"), css = (origin) => "chrome.scripting.XXXCSS({ target: { tabId: " + t + " }, css: '#p { color: rgb(1, 2, 3) }', origin: '" + origin + "' })";
    await IN("hand", "await " + css("AUTHOR").replace("XXX", "insert") + "; await " + css("USER").replace("XXX", "insert") + "; await " + css("USER").replace("XXX", "remove")); const kept = await look(); await IN("hand", "await " + css("AUTHOR").replace("XXX", "remove"));
    return CHECK("a style of the page's kind and one of the user's are two", kept === "rgb(1, 2, 3)" && await look() !== kept, kept);` },
  { js: `R.newTab("http://127.0.0.1:" + PORT + "/top"); await READY(R.tabs.indexOf(R.active)); const wc = R.active.view.webContents, i = R.tabs.indexOf(R.active); await PRESS("hand", i);
    await IN("hand", "await chrome.scripting.executeScript({ target: { tabId: " + wc.id + ", frameIds: [" + wc.mainFrame.framesInSubtree.find((x) => x.url.endsWith("/in")).frameTreeNodeId + "] }, func: () => { chrome.runtime.onMessage.addListener(() => { document.title = 'asked'; return true; }); } })");
    const going = IN("hand", "return await no(() => chrome.tabs.sendMessage(" + wc.id + ", 'x').then((r) => 'answered ' + r))"); await sleep(400); await wc.executeJavaScript("document.querySelectorAll('iframe').forEach((f) => f.remove())"); const got = await going; return CHECK("a frame that said it would answer and was taken out: there is none", got === "answered undefined", got);` },
  { js: `const t = T(0); const pop = new BrowserWindow({ show: false, webPreferences: { session: SES, sandbox: true } }); await pop.loadURL("chrome-extension://" + IDS.hand + "/page.html"); await pop.webContents.executeJavaScript("chrome.runtime.onMessage.addListener(() => { globalThis.asked = true; return true; }); 0");
    const going = IN("hand", "return await title(" + t + ", { func: () => chrome.runtime.sendMessage('who').then((r) => 'answered ' + r) })"); await sleep(400); const open = await Promise.race([going, sleep(50).then(() => "open")]), heard = await pop.webContents.executeJavaScript("!!globalThis.asked"); pop.destroy();
    const got = [heard, open, await going]; return CHECK("a popup that said it would answer and shut: the script is told there is none", got[0] && got[1] === "open" && got[2] === "answered undefined", got);` },
  { js: `const going = IN("hand", "return await Promise.all([1, 2].map(() => no(() => chrome.permissions.request({ permissions: ['tabs'] }))))"); await ASKED(); const n = R.asks.length; R.answer(R.asks[0].id, true); const both = await going; await IN("hand", "return chrome.permissions.remove({ permissions: ['tabs'] })");
    IN("hand", "chrome.permissions.request({ permissions: ['tabs'] }); chrome.permissions.request({ permissions: ['cookies', 'tabs'] })"); await ASKED(); await R.exts.setOn(IDS.hand, false); await sleep(300); const left = R.asks.length; await R.exts.setOn(IDS.hand, true); PAGES.hand.destroy(); await PAGE("hand");
    return CHECK("two at once: one question, one answer; turned off, neither is asked", n === 1 && SAME(both, [true, true]) && left === 0, [n, both, left]);` },
  { js: `R.newTab("http://127.0.0.1:" + PORT + "/top"); await READY(R.tabs.indexOf(R.active)); await sleep(500); const wc = R.active.view.webContents; await wc.executeJavaScript("document.querySelectorAll('iframe').forEach((f) => f.remove())"); await sleep(200); WC(1).reload(); await sleep(500); const n = (R.exts.router.listeners.get("tabs.onUpdated") || []).filter((l) => l.extensionId === IDS.hand).length;
    return CHECK("a frame that is gone listens no more", n === 0, n);` },
  { js: `const wc = WC(0), event = { type: "frame", sender: wc, senderFrame: wc.mainFrame }, no = (f) => Promise.resolve().then(f).then(() => "none", (e) => e.message), say = process.mainModule.require("electron").ipcMain._invokeHandlers.get("rove-say");
    await WC(0).loadURL("http://127.0.0.1:" + PORT + "/a"); await PRESS("hand", 0); event.senderFrame = wc.mainFrame; const before = await no(() => say(event, IDS.hand, "storage", "local", "get", [null])); await IN("hand", "return await title(" + wc.id + ")");
    const got = [await no(() => R.exts.router.onExtensionMessage(event, IDS.hand, "tabs.query", {})), before, await no(() => say(event, IDS.hand, "storage", "local", "get", [null])), await no(() => say(event, IDS.old, "storage", "local", "get", [null])), await no(() => say(event, IDS.hand, "tabs.query"))];
    return CHECK("a page's word counts for an extension only once its script is there, and for no more than that script may", got[0] !== "none" && got[1] !== "none" && got[2] === "none" && got[3] !== "none" && got[4] !== "none", got);` },
  { js: `const prefs = () => R.active.view.webContents.getLastWebPreferences().nodeIntegrationInSubFrames, on = !!prefs(); await R.exts.setOn(IDS.hand, false); R.newTab("http://127.0.0.1:" + PORT + "/b"); await sleep(500); const off = !!prefs(); return CHECK("a frame costs nothing when no extension has a page for one", on && !off, [on, off]);` },
];
