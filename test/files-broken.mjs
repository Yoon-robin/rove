// node test/drive.mjs test/files-broken.mjs: what a power cut, a virus checker holding a file or a full disk does
// to Rove's own files must not cost the history and the bookmarks. A file that cannot be read was taken as an empty
// one and written over at the next page; a write that failed was not tried again; a page changing its title all the
// time put every write off till Rove ended (a hard end then lost the tabs). No network. Each line prints ok or FAIL.
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const visit = (i) => ({ url: `https://made-up.example/${i}`, title: `쪽 ${i}`, at: Date.now() - (9 - i) * 6e4 });
export async function before(home, runOnce) {
  writeFileSync(join(home, "history.json"), JSON.stringify([1, 2, 3, 4].map(visit)));
  writeFileSync(join(home, "bookmarks.json"), JSON.stringify([visit(1), visit(2)]));
  writeFileSync(join(home, "settings.json"), JSON.stringify({ welcomed: true, vertical: true }));
  writeFileSync(join(home, "tabs.json"), JSON.stringify({ windows: [{ urls: ["http://127.0.0.1:9/yesterday"], active: 0 }] }));
  await runOnce(5000); // ends as a power cut does: killed
  writeFileSync(join(home, "history.json"), Buffer.alloc(300)); // what NTFS leaves of a file written just before a cut
  writeFileSync(join(home, "bookmarks.json"), '[{"url":"https://made-up.example/1","ti');
  writeFileSync(join(home, "settings.json"), "null");
  // tabs: right JSON, not what is kept there; and what a second cut leaves, after the broken one was put aside
  writeFileSync(join(home, "tabs.json"), "{}");
  renameSync(join(home, "bookmarks.json"), join(home, "bookmarks.json.broken"));
}
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.FS = process.mainModule.require("node:fs"); globalThis.PATH = process.mainModule.require("node:path");
globalThis.AT = (n) => PATH.join(process.env.ROVE_HOME, n); globalThis.READ = (n) => { try { return JSON.parse(FS.readFileSync(AT(n), "utf8")); } catch { return null; } };
globalThis.SEND = (name) => process.mainModule.require("electron").ipcMain.emit(name, { sender: R.win.webContents, senderFrame: R.win.webContents.mainFrame });
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.SRV = process.mainModule.require("node:http").createServer((q, s) => { s.setHeader("content-type", "text/html; charset=utf-8"); s.end("<title>" + q.url + "</title>" + (q.url === "/ticker" ? "<script>let n=0;setInterval(() => { document.title = '재생 ' + n++; }, 200)</script>" : "")); });
await new Promise((r) => SRV.listen(0, "127.0.0.1", r)); globalThis.SITE = "http://127.0.0.1:" + SRV.address().port;`;
export default [
  { js: H + `const got = { history: R.history.filter((x) => x.url.includes("made-up")).length, bookmarks: R.bookmarks.length, vertical: R.settings.vertical, tab: R.tabs[0].failed || R.tabs[0].url, now: ["history", "bookmarks", "settings"].every((n) => READ(n + ".json")), aside: FS.readdirSync(AT("")).filter((n) => /broken/.test(n)) };
    return CHECK("history, bookmarks, settings and tabs broken: the last good ones back, written at once, the broken ones put aside", got.history === 4 && got.bookmarks === 2 && got.vertical === true && got.tab.endsWith("/yesterday") && got.now && got.aside.length === 4, got);` },
  { js: `R.newTab(SITE + "/ticker"); await sleep(3500); const got = { tabs: (READ("tabs.json")?.windows || []).flatMap((w) => w.urls).filter((u) => u.endsWith("/ticker")).length, history: (READ("history.json") || []).some((x) => x.url.endsWith("/ticker")) };
    return CHECK("a page that changes its title five times a second: the tabs and the history are still written", got.tabs === 1 && got.history, got);` },
  { js: `R.closeTab(R.active); await sleep(1500); FS.mkdirSync(AT("bookmarks.json.tmp")); R.star?.(R.active); await sleep(200); R.bookmarks.push({ url: SITE + "/kept", title: "kept", at: Date.now() }); R.newTab(SITE + "/one"); await sleep(900); R.star(R.active); await sleep(1500);
    const held = (READ("bookmarks.json") || []).some((x) => x.url.endsWith("/one")); FS.rmdirSync(AT("bookmarks.json.tmp")); await sleep(4000);
    const got = { held, after: (READ("bookmarks.json") || []).some((x) => x.url.endsWith("/one")) };
    return CHECK("a write that could not be made: made once it can", !got.held && got.after, got);` },
  { js: `const lives = () => FS.readdirSync(AT("")).filter((n) => /\\.json/.test(n) && FS.statSync(AT(n)).isFile() && /made-up/.test(FS.readFileSync(AT(n), "utf8"))); FS.writeFileSync(AT("history.json.tmp"), '["made-up"]'); const had = lives();
    const g = R.newTab(SITE + "/made-up"); await sleep(1100); had.push(...lives().filter((n) => n === "tabs.json")); R.closeTab(g); // closed a moment before: the tabs on the disk still have it
    SEND("rove:forget-all"); await sleep(1200); const got = { had, left: lives(), bookmarks: FS.existsSync(AT("bookmarks.json.bak")) };
    return CHECK("the history cleared: in none of its copies, the bookmarks' copy stays", got.had.includes("history.json.bak") && got.had.includes("tabs.json") && got.left.every((n) => /^bookmarks/.test(n)) && got.bookmarks && READ("history.json").length === 0, got);` },
  { js: `R.record(SITE + "/x", "x"); await sleep(900); FS.mkdirSync(AT("history.json.new")); FS.rmSync(AT("history.json.bak"), { force: true }); SEND("rove:forget-all"); const now = FS.existsSync(AT("history.json.bak")); FS.rmdirSync(AT("history.json.new")); await sleep(2500);
    return CHECK("clearing that could not be written: no copy made of the old one, cleared once it can be", !now && READ("history.json").length === 0, { now, history: READ("history.json").length });` },
  { js: `const f = AT("signed-in.json"); FS.writeFileSync(f, JSON.stringify({ email: "a@b", key: "k", refresh: "r" })); FS.mkdirSync(f + ".new"); // nothing can be written
    const { vault } = process.mainModule.require("./vault.cjs"), v = vault({ file: f, fetch: null, server: "https://x.test", protect: { seal: (s) => s, open: (s) => s } }), before = v.status().state; v.logout(); const left = FS.existsSync(f); FS.rmdirSync(f + ".new");
    return CHECK("RobinPass signed out while nothing can be written: not signed in at the next start", before === "locked" && !left, { before, left });` },
  { js: `R.newTab(SITE + "/last"); await sleep(700); R.active.view.webContents.executeJavaScript("document.title = 'the end'"); await sleep(150); const ON = () => READ("tabs.json").windows[0].titles.includes("the end") && READ("history.json").some((x) => x.title === "the end"); R.win.emit("session-end"); const got = { at_once: ON() }; await sleep(1500); got.after = ON(); SRV.closeAllConnections(); SRV.close();
    return CHECK("Windows shuts down: what still waited is written, and nothing older after it", got.at_once && got.after, got);` },
];
