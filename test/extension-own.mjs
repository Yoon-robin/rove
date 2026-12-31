// node test/drive.mjs test/extension-own.mjs: an extension with Rove's own bookmarks, visits, downloads, closed tabs and
// tab groups (extension-own.cjs). "full" and "no" ask for them all and were here before (the Extensions folder): the user
// is asked at the first call. "none" asks for nothing. Pages and files on 127.0.0.1. Each line prints ok or FAIL. (A page's clock can be a millisecond off the app's.)
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

let at = "";
export async function before(home) {
  const site = createServer((q, s) => {
    if (q.url === "/slow.bin") { s.writeHead(200, { "content-length": 5e6 }); s.write(Buffer.alloc(1e5)); return; }
    if (q.url === "/late") { setTimeout(() => { s.writeHead(200, { "content-type": "text/plain" }); s.end("late"); }, 900); return; }
    if (q.url.startsWith("/f/")) { s.writeHead(200, { "content-type": "text/plain" }); s.end(`${q.url} ${q.headers["x-own"] || ""}`); return; }
    s.writeHead(200, { "content-type": "text/html" }); s.end(`<title>Page ${q.url}</title><p>page`);
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  site.unref();
  at = `http://127.0.0.1:${site.address().port}`;
  const urls = ["a", "b", "c", "d"].map((p) => `${at}/${p}`);
  writeFileSync(join(home, "tabs.json"), JSON.stringify({ windows: [{ urls, titles: urls, pinned: [], group: [], groups: [], active: 0, bounds: null, nav: urls.map((url) => ({ entries: [{ url, title: url }], index: 0 })) }] }));
  writeFileSync(join(home, "bookmarks.json"), JSON.stringify([{ url: "https://one.example/", title: "One", at: 1000 }, { url: "https://two.example/", title: "Two", at: 2000 }]));
  const own = ["tabs", "storage", "bookmarks", "history", "topSites", "downloads", "sessions", "tabGroups", "search"];
  for (const [name, permissions] of Object.entries({ full: own, no: own, none: [] })) {
    const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" });
    const id = [...createHash("sha256").update(der).digest("hex").slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
    const dir = join(home, "Extensions", id, "1.0_0"); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({ manifest_version: 3, name, version: "1.0", key: der.toString("base64"), permissions }));
    writeFileSync(join(dir, "page.html"), "<!doctype html><title>page</title><script src=page.js></script>");
    // what it hears, in one list; heard(name, n): the last n of those once there are so many
    writeFileSync(join(dir, "page.js"), `globalThis.all = []; const listen = () => { const on = (ns, ...names) => { for (const n of names) chrome[ns]?.[n].addListener((...a) => all.push([ns + "." + n, ...a])); };
      on("bookmarks", "onCreated", "onChanged", "onRemoved"); on("history", "onVisited", "onVisitRemoved"); on("downloads", "onCreated", "onChanged", "onErased"); on("sessions", "onChanged"); on("tabGroups", "onCreated", "onUpdated", "onRemoved", "onMoved"); on("tabs", "onUpdated", "onMoved"); };
      globalThis.heard = async (name, n = 1) => { for (let i = 0; i < 40; i++) { const got = all.filter((x) => x[0] === name); if (got.length >= n) return got.slice(-n).map((x) => x.slice(1)); await new Promise((r) => setTimeout(r, 50)); } return all.filter((x) => x[0] === name).map((x) => x.slice(1)); };`);
  }
}

const H = () => `const need = (m) => process.mainModule.require(m); const { BrowserWindow } = need("electron"); globalThis.fs = need("node:fs"); globalThis.path = need("node:path"); globalThis.AT = ${JSON.stringify(at)};
  globalThis.SES = R.active.view.webContents.session; globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms)); globalThis.DOWN = path.join(process.env.ROVE_HOME, "downloads");
  globalThis.IDS = Object.fromEntries(SES.extensions.getAllExtensions().map((e) => [e.name, e.id])); globalThis.PAGES = {};
  for (const n in IDS) { PAGES[n] = new BrowserWindow({ show: false, webPreferences: { session: SES, sandbox: true } }); await PAGES[n].loadURL("chrome-extension://" + IDS[n] + "/page.html"); }
  globalThis.IN = (n, js) => PAGES[n].webContents.executeJavaScript("(async () => { const at = " + JSON.stringify(AT) + ", sleep = (ms) => new Promise((r) => setTimeout(r, ms)), no = (p) => Promise.resolve(p).then(() => 'none', (e) => e.message); " + js + " })()", true).catch((e) => "ERR " + e.message);
  globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
  globalThis.ASKED = async () => { for (let i = 0; i < 40 && !R.asks.length; i++) await sleep(50); return R.asks[0]; };
  globalThis.WC = (i) => R.tabs[i].view.webContents.id;`;
const step = (name, page, js, ok) => ({ js: `const got = await IN(${JSON.stringify(page)}, ${JSON.stringify(js)}); return CHECK(${JSON.stringify(name)}, (${ok})(got), got);` });
export default [
  { wait: 1500, get js() { return H(); } },
  { js: `const going = IN("full", "return (await chrome.bookmarks.getTree())[0].children.map((f) => [f.id, f.children.map((b) => b.title)]);"), a = await ASKED();
    const bar = await R.win.webContents.executeJavaScript("(async () => { await new Promise((r) => setTimeout(r, 200)); return [askWho.textContent, askWhat.textContent, askNo.textContent, askYes.textContent]; })()");
    R.answer(a.id, true); const got = [bar, await going, R.asks.length]; await IN("full", "listen()");
    return CHECK("one that was here before is asked about at its first call, once for all it wants", JSON.stringify(got) === JSON.stringify([["full", "방문 기록·자주 가는 사이트·즐겨찾기·내려받기를 보고 바꿀 수 있음 · 확장 프로그램", "차단", "허용"], [["1", ["One", "Two"]], ["2", []]], 0]), got);` },
  { js: `await IN("no", "listen()"); const a = await ASKED(); R.answer(a.id, false);
    const got = [await IN("no", "return [await no(chrome.history.search({ text: '' })), await no(chrome.bookmarks.getTree())];"), R.asks.length]; return CHECK("one that only listens is asked about too; refused: each call, and not asked again", got[0].every((m) => /the user has not allowed it/.test(m)) && got[1] === 0, got);` },
  step("one that asked for none of it has none of it", "none", `return ["bookmarks", "history", "downloads", "sessions", "tabGroups", "search", "topSites"].map((n) => typeof chrome[n]).join();`, `(g) => g === Array(7).fill("undefined").join()`),
  // ---- bookmarks
  step("bookmarks: made, found, changed, taken off, each told", "full",
    `const b = await chrome.bookmarks.create({ title: " Three ", url: "https://three.example/x" }), again = await chrome.bookmarks.create({ parentId: "1", title: "3", url: "https://three.example/x" });
     const found = await chrome.bookmarks.search("example/X three"), by = await chrome.bookmarks.search({ url: "https://one.example" }), moved = await chrome.bookmarks.update(b.id, { url: "https://four.example/" });
     const recent = (await chrome.bookmarks.getRecent(1))[0].title; await chrome.bookmarks.remove(moved.id);
     return [b.title, again.id === b.id, found.length, by[0]?.title, moved.url, moved.index, recent, (await chrome.bookmarks.getChildren("1")).length, moved.id === b.id && all.filter((x) => x[0] === "bookmarks.onCreated").length === 1, Object.values((await heard("bookmarks.onChanged")).at(-1)[1]), (await heard("bookmarks.onRemoved")).length];`,
    `(g) => JSON.stringify(g) === JSON.stringify(["Three", true, 1, "One", "https://four.example/", 2, "Three", 2, true, ["Three", "https://four.example/"], 1])`),
  { js: `await IN("full", "all.length = 0"); R.star(); await sleep(200); R.star(); const got = await IN("full", "return [(await heard('bookmarks.onCreated'))[0]?.[1].url, (await heard('bookmarks.onRemoved')).length];");
    return CHECK("the user's own star is told too", got[0] === AT + "/a" && got[1] === 1, got);` },
  step("bookmarks: an address changed twice and put back: each its own id", "full", `const a = (await chrome.bookmarks.create({ url: "https://a.example/" })).id; await chrome.bookmarks.update(a, { url: "https://b.example/" }); const a2 = (await chrome.bookmarks.create({ url: "https://a.example/" })).id;
     await chrome.bookmarks.update(a2, { url: "https://c.example/" }); const a3 = (await chrome.bookmarks.create({ url: "https://a.example/" })).id; const is = async (id) => (await chrome.bookmarks.get(id))[0].url, got = [new Set([a, a2, a3]).size, await is(a), await is(a2), await is(a3)]; for (const id of [a, a2, a3]) await chrome.bookmarks.remove(id); return got;`,
    `(g) => JSON.stringify(g) === JSON.stringify([3, "https://b.example/", "https://c.example/", "https://a.example/"])`),
  step("bookmarks: what Rove has not is refused", "full", `const [b] = await chrome.bookmarks.getChildren("1"); return [await no(chrome.bookmarks.create({ title: "folder" })), await no(chrome.bookmarks.create({ url: "javascript:1" })), await no(chrome.bookmarks.move(b.id, { index: 0 })), await no(chrome.bookmarks.remove("1")), await no(chrome.bookmarks.get("77")), await no(chrome.bookmarks.update(b.id, { url: "https://two.example/" }))];`,
    `(g) => g.every((m) => m !== "none")`),
  // ---- history
  step("history: found by words and time, a page's visits, one put in, one deleted, each told", "full",
    `await chrome.history.addUrl({ url: "https://seen.example/deep" }); const got = await chrome.history.search({ text: "SEEN example" }), visits = await chrome.history.getVisits({ url: "https://seen.example/deep" }), old = await chrome.history.search({ text: "", endTime: Date.now() - 36e5 });
     const told = (await heard("history.onVisited"))[0]?.[0].url; await chrome.history.deleteUrl({ url: "https://seen.example/deep" }); const gone = (await heard("history.onVisitRemoved"))[0]?.[0];
     return [got.map((x) => [x.url, x.visitCount]), visits.length, old.length, told, gone, (await chrome.history.search({ text: "seen" })).length, (await chrome.history.search({ text: "Page /a" })).length];`,
    `(g) => JSON.stringify(g) === JSON.stringify([[["https://seen.example/deep", 1]], 1, 0, "https://seen.example/deep", { allHistory: false, urls: ["https://seen.example/deep"] }, 0, 1])`),
  { js: `R.history.unshift({ url: AT + "/a", title: "Page /a", at: Date.now() - 3 * 864e5 }); const got = await IN("full", "const d = Date.now() - 3 * 864e5; const was = await chrome.history.search({ text: '', startTime: d - 6e4, endTime: d + 6e4 }); return [was.length, was[0]?.url === at + '/a', was[0]?.visitCount > 1];");
    return CHECK("history: a page seen then and again since is found by either time", got.join() === "1,true,true", got);` },
  step("history: a stretch of time deleted; the most visited", "full", `const top = (await chrome.topSites.get())[0]?.url; const now = Date.now() - 5; await chrome.history.addUrl({ url: "https://late.example/" }); await chrome.history.deleteRange({ startTime: now, endTime: Date.now() + 5 }); return [top, (await chrome.history.search({ text: "late" })).length, (await chrome.history.search({ text: "Page" })).length > 0];`,
    `(g) => /^http:..127/.test(g[0]) && g[1] === 0 && g[2]`),
  // ---- downloads
  { js: `await IN("full", "all.length = 0"); const got = await IN("full", ${JSON.stringify(`const id = await chrome.downloads.download({ url: at + "/f/one.txt", filename: "sub/deep/my:name.txt", headers: [{ name: "x-own", value: "yes" }] });
      const blob = await chrome.downloads.download({ url: URL.createObjectURL(new Blob(["from a blob"])), filename: "blob.txt" }), data = await chrome.downloads.download({ url: "data:text/plain,from%20data", filename: "data.txt" });
      for (let i = 0; i < 40 && (await chrome.downloads.search({ state: "complete" })).length < 3; i++) await sleep(50);
      const [d] = await chrome.downloads.search({ id }); return [d.state, d.exists, d.byExtensionName, d.url === at + "/f/one.txt", (await heard("downloads.onCreated", 3)).length, all.filter((x) => x[0] === "downloads.onChanged" && x[1].id === id && x[1].state?.current === "complete").length, (await chrome.downloads.search({ query: ["blob"], orderBy: ["-startTime"] })).length];`)});
    const read = (f) => { try { return fs.readFileSync(path.join(DOWN, f), "utf8"); } catch (e) { return e.code; } }; got.push(read("sub/deep/my_name.txt"), read("blob.txt"), read("data.txt"));
    return CHECK("downloads: from a site into a folder of its own, from a blob, from data:, each told as it starts and as it is done", JSON.stringify(got) === JSON.stringify(["complete", true, "full", true, 3, 1, 1, "/f/one.txt yes", "from a blob", "from data"]), got);` },
  step("downloads: a name out of the folder, another program's address, POST: refused", "full", `return [await no(chrome.downloads.download({ url: at + "/f/x", filename: "../x.txt" })), await no(chrome.downloads.download({ url: at + "/f/x", filename: "C:\\\\x.txt" })), await no(chrome.downloads.download({ url: at + "/f/x", filename: "/x.txt" })), await no(chrome.downloads.download({ url: at + "/f/x", filename: "a/ ../x" })), await no(chrome.downloads.download({ url: "file:///C:/Windows/win.ini" })), await no(chrome.downloads.download({ url: "javascript:1" })), await no(chrome.downloads.download({ url: at + "/f/x", method: "POST" }))];`,
    `(g) => g.every((m) => m !== "none")`),
  { js: `fs.writeFileSync(path.join(DOWN, "same.txt"), "old"); const ids = await IN("full", "const a = await chrome.downloads.download({ url: at + '/f/new', filename: 'same.txt' }), b = await chrome.downloads.download({ url: at + '/f/over', filename: 'same.txt', conflictAction: 'overwrite' }); await sleep(600); return [a, b];");
    const got = [fs.readFileSync(path.join(DOWN, "same.txt"), "utf8").trim(), fs.readFileSync(path.join(DOWN, "same (1).txt"), "utf8").trim(), fs.readdirSync(DOWN).filter((f) => /rovepart|crdownload/.test(f)).length];
    return CHECK("downloads: a name that is taken gets a number, or takes its place when that was asked for", JSON.stringify(got) === JSON.stringify(["/f/over", "/f/new", 0]), got);` },
  { js: `fs.writeFileSync(path.join(DOWN, "reports"), "a file"); const got = await IN("full", "const two = await Promise.all(['first', 'second', 'third'].map((x) => chrome.downloads.download({ url: at + '/f/twice', filename: x + '.txt', headers: [{ name: 'x-own', value: x }] }))); await sleep(500); return [await no(chrome.downloads.download({ url: at + '/f/x', filename: 'reports/a.txt' })), ...(await Promise.all(two.map((id) => chrome.downloads.search({ id })))).map(([d]) => d.filename.match(/[a-z]+.txt$/)[0])];");
    const read = (f) => { try { return fs.readFileSync(path.join(DOWN, f), "utf8"); } catch (e) { return e.code; } }; got.push(...["first", "second", "third"].map((x) => read(x + ".txt")));
    return CHECK("downloads: one address thrice at once, each its own name and headers; a folder that cannot be made is refused at once", JSON.stringify(got) === JSON.stringify(["Invalid filename", "first.txt", "second.txt", "third.txt", "/f/twice first", "/f/twice second", "/f/twice third"]), got);` },
  { js: `const real = setTimeout, n = R.downloads.length; globalThis.setTimeout = (f, ms, ...a) => real(f, ms === 120e3 ? 300 : ms, ...a); const said = await IN("full", "return await no(chrome.downloads.download({ url: at + '/late', filename: 'late.txt' }));"); globalThis.setTimeout = real; await sleep(1200);
    const got = [said, R.downloads.length - n, fs.existsSync(path.join(DOWN, "late.txt"))]; return CHECK("downloads: one that starts after it was given up is not taken", JSON.stringify(got) === JSON.stringify(["The download did not start", 0, false]), got);` },
  { js: `const got = []; for (const name of ["tool.exe. ", "sub/run.BAT"]) { const [d] = await IN("full", "const id = await chrome.downloads.download({ url: at + '/f/p', filename: " + JSON.stringify(name) + " }); await sleep(300); return await chrome.downloads.search({ id });"); const a = R.asks[0]; got.push([a?.kind, a?.name, d.danger, d.state, fs.existsSync(d.filename)]); if (a) R.answer(a.id, false); await sleep(200); }
    return CHECK("downloads: a program asks the user first, whatever its name was made to look like", JSON.stringify(got) === JSON.stringify([["download", "tool.exe", "file", "in_progress", false], ["download", "run.BAT", "file", "in_progress", false]]), got);` },
  step("downloads: paused, gone on, cancelled, off the list; a file deleted", "full",
    `const id = await chrome.downloads.download({ url: at + "/slow.bin" }), is = async () => { const [d] = await chrome.downloads.search({ id }); return d && [d.state, d.paused, d.error || ""].join(" "); }; await sleep(200);
     const got = []; await chrome.downloads.pause(id); got.push(await is()); await chrome.downloads.resume(id); got.push(await is()); await chrome.downloads.cancel(id); await sleep(200); got.push(await is(), await no(chrome.downloads.pause(id)));
     got.push((await chrome.downloads.erase({ id })).length, await is() || "gone"); const [f] = await chrome.downloads.search({ filenameRegex: "blob\\\\.txt$" }); await chrome.downloads.removeFile(f.id); got.push((await chrome.downloads.search({ id: f.id }))[0].exists, await no(chrome.downloads.removeFile(f.id)), (await heard("downloads.onErased")).length > 0); return got;`,
    `(g) => JSON.stringify(g) === JSON.stringify(["in_progress true ", "in_progress false ", "interrupted false USER_CANCELED", "Download must be in progress", 1, "gone", false, "Download file already deleted", true])`),
  { js: `const [d] = await IN("full", "return await chrome.downloads.search({ filenameRegex: 'data.txt$' });"); fs.writeFileSync(d.filename, "mine now"); const got = [await IN("full", "return await no(chrome.downloads.removeFile(" + d.id + "));"), fs.readFileSync(d.filename, "utf8")]; return CHECK("downloads: another file put in its place is not deleted", got[0] !== "none" && got[1] === "mine now", got);` },
  { js: `const priv = await IN("full", "return (await chrome.downloads.search({})).some((d) => d.incognito);"); R.downloads.push({ id: 99991, name: "secret", path: "C:/secret.txt", url: "https://secret.example/", state: "completed", received: 1, total: 1, at: Date.now(), private: true });
    const got = await IN("full", "return (await chrome.downloads.search({ query: ['secret'] })).length;"); R.downloads.pop(); return CHECK("a private window's download is not there", got === 0 && priv === false, got);` },
  // ---- closed tabs
  { js: `await IN("full", "all.length = 0"); const c = R.tabs[2]; R.closeTab(c); await sleep(200);
    const got = await IN("full", "const list = await chrome.sessions.getRecentlyClosed({ maxResults: 5 }), t = list[0]?.tab, told = (await heard('sessions.onChanged')).length; const back = await chrome.sessions.restore(t.sessionId); return [t.url, t.index, told > 0, back.tab.url, back.tab.index, await no(chrome.sessions.restore('nope'))];");
    return CHECK("sessions: a closed tab, by its own number, back where it was", got[0] === AT + "/c" && got[1] === 2 && got[2] && got[4] === 2 && /Invalid session id/.test(got[5]) && R.tabs.length === 4, got);` },
  { js: `const got = await IN("none", "return typeof chrome.sessions;"); const seen = await IN("no", "const [x] = await chrome.sessions.getRecentlyClosed(); return x ? 'one' : 'none';"); return CHECK("sessions: the restored one is off the list", got === "undefined" && seen === "none", seen);` },
  // ---- groups
  { js: `await IN("full", "all.length = 0"); const got = await IN("full", "const g = await chrome.tabs.group({ tabIds: [" + WC(1) + ", " + WC(3) + "] }); const made = await chrome.tabGroups.get(g), up = await chrome.tabGroups.update(g, { title: 'Work', color: 'red' }); const t = await chrome.tabs.get(" + WC(1) + "); return { g, made: made.collapsed, up: [up.title, up.color], tab: t.groupId === g, q: (await chrome.tabs.query({ groupId: g })).map((x) => x.index), by: (await chrome.tabGroups.query({ color: 'pink', title: 'Work' })).length, told: [(await heard('tabGroups.onCreated')).length, (await heard('tabGroups.onUpdated')).at(-1)?.[0].title, (await heard('tabs.onUpdated')).some((x) => x[1].groupId === g), (await heard('tabs.onMoved')).length > 0] };");
    globalThis.G = got.g; const g = R.groups[0]; return CHECK("groups: two tabs into a new one, named and coloured, each told; Rove's own strip has it", got.tab && got.up.join() === "Work,orange" && got.q.join() === "1,2" && got.by === 1 && got.told.join() === "1,Work,true,true" && g.name === "Work" && g.color === "apricot" && R.tabs.filter((t) => t.group === g.id).length === 2, got);` },
  { js: `const got = await IN("full", "await chrome.tabGroups.move(" + G + ", { index: 0 }); const first = (await chrome.tabs.query({ groupId: " + G + " })).map((t) => t.index); await chrome.tabGroups.update(" + G + ", { collapsed: true }); const c = (await chrome.tabGroups.get(" + G + ")).collapsed; await chrome.tabs.group({ groupId: " + G + ", tabIds: " + WC(3) + " }); const three = (await chrome.tabs.query({ groupId: " + G + " })).length; await chrome.tabs.ungroup((await chrome.tabs.query({ groupId: " + G + " })).map((t) => t.id)); return [first, c, three, (await chrome.tabGroups.query({})).length, (await heard('tabGroups.onRemoved')).length, (await heard('tabGroups.onMoved')).length, await no(chrome.tabGroups.get(" + G + "))];");
    return CHECK("groups: moved, folded, one more in, all out: it is gone", JSON.stringify(got.slice(0, 5)) === "[[0,1],true,3,0,1]" && got[5] === 1 && /No group/.test(got[6]) && !R.groups.length && R.tabs.length === 4, got);` },
  { js: `const got = await IN("full", "const w = await chrome.windows.create({ url: at + '/w' }); await sleep(500); const t = w.tabs?.[0] || (await chrome.tabs.query({ windowId: w.id }))[0]; const g = await chrome.tabs.group({ tabIds: [" + WC(3) + "], createProperties: { windowId: w.id } }); const x = await chrome.tabGroups.get(g); const n = (await chrome.tabs.query({ windowId: w.id })).length; await chrome.windows.remove(w.id); return [x.windowId === w.id, n];"); await sleep(400);
    return CHECK("groups: in another window: the tab goes there", got[0] === true && got[1] === 2, got);` },
  { js: `R.createWindow({ urls: [AT + "/x", AT + "/y"] }); await sleep(600); R.windows.at(-1).win.close(); await sleep(300); const n = R.tabs.length;
    const got = await IN("full", "const [x] = await chrome.sessions.getRecentlyClosed(), t = x.window.tabs, back = await chrome.sessions.restore(t[1].sessionId); await sleep(300); const left = (await chrome.sessions.getRecentlyClosed())[0]; return [t.map((y) => y.url), !!back.tab, left.window.tabs.map((y) => y.url), left.window.tabs[0].sessionId === t[0].sessionId, await no(chrome.sessions.restore(t[1].sessionId))];");
    return CHECK("sessions: one tab of a closed window alone", JSON.stringify(got) === JSON.stringify([[AT + "/x", AT + "/y"], true, [AT + "/x"], true, 'Invalid session id: "' + got[4].split('"')[1] + '".']) && R.tabs.length === n + 1 && R.active.url === AT + "/y" && R.windows.length === 1, [got, R.active.url]);` },
  { js: `const n = R.tabs.length; await IN("full", "await chrome.search.query({ text: 'rove & robin', disposition: 'NEW_TAB' });"); await sleep(200); const u = R.active.failed || R.active.url; return CHECK("search: with the user's own engine, in a new tab", R.tabs.length === n + 1 && /rove%20%26%20robin/.test(u), u);` },
  // ---- the one refused
  { js: `globalThis.AGAIN = async () => { await R.exts.setOn(IDS.no, false); const n = R.asks.length; await R.exts.setOn(IDS.no, true); await PAGES.no.loadURL("chrome-extension://" + IDS.no + "/page.html"); return n; };
    const got = [await IN("no", "return all.filter((x) => /^(bookmarks|history|downloads)/.test(x[0])).length;")]; await AGAIN(); IN("no", "return chrome.bookmarks.getTree();"); got.push((await ASKED())?.name);
    const shown = () => R.win.webContents.executeJavaScript("(async () => { await new Promise((r) => setTimeout(r, 300)); return !ask.hidden && askWho.textContent; })()");
    await R.active.view.webContents.loadURL(AT + "/other").catch(() => {}); got.push(await shown()); await R.active.view.webContents.loadURL("data:text/html,x").catch(() => {}); got.push(await shown()); R.closeTab(R.active); got.push(await shown(), await AGAIN());
    return CHECK("the one refused heard nothing; off and on again, it is asked about anew, till it is answered, whatever the tab does; off meanwhile, the question goes", JSON.stringify(got) === JSON.stringify([0, "no", "no", "no", "no", 0]), got);` },
  { js: `const going = IN("no", "return (await chrome.bookmarks.getTree()).length;"), a = await ASKED(); await R.createWindow({ priv: true }); await sleep(300); const priv = R.windows.find((w) => w.private), there = priv && await priv.win.webContents.executeJavaScript("ask.hidden"); if (priv) priv.win.close(); await sleep(300);
    R.answer(a.id, true); const got = [there, await going]; return CHECK("not asked in a private window; answered, the call goes on", JSON.stringify(got) === "[true,1]", got);` },
  { js: `await sleep(1000); const k = JSON.parse(fs.readFileSync(path.join(process.env.ROVE_HOME, "extensions.json"), "utf8")).may; return CHECK("what was answered is kept", Object.values(k).length === 2 && Object.values(k).every((m) => ["history", "topSites", "bookmarks", "downloads"].every((n) => m[n] === true)), k);` },
];
