// node test/smoke.mjs (from rs/, after cargo build --release): starts the Rust Rove muted with
// WebView2's DevTools port and drives Rove's own top bar (ui/) through it.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 9333 + Math.floor(Math.random() * 500);
const data = mkdtempSync(join(tmpdir(), "rove-rs-"));
const start = () => spawn("target/release/rove.exe", [], {
  env: { ...process.env, LOCALAPPDATA: data, ROVE_IMPORT_ROOT: join(data, "browsers"), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT} --mute-audio` },
  stdio: ["ignore", "ignore", process.env.DBG ? "inherit" : "ignore"],
});
// pages of its own, for history (no network)
const site = createServer((q, r) => {
  r.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  r.end({ "/a": "<title>Alpha page</title>a", "/b": "<p>no title here</p>", "/spa": "<title>App</title><script>setTimeout(() => history.pushState({}, '', '/spa/next'), 300)</script>" }[q.url] ?? "");
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const at = (path) => `http://127.0.0.1:${site.address().port}${path}`;
// another browser's bookmarks, to bring in
mkdirSync(join(data, "browsers/Google/Chrome/User Data/Default"), { recursive: true });
writeFileSync(join(data, "browsers/Google/Chrome/User Data/Default/Bookmarks"), JSON.stringify({ roots: { bookmark_bar: { type: "folder", children: [{ type: "url", url: "https://brought.test/", name: "Brought" }] } } }));
let app = start();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, got) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}`); };

async function views() {
  for (let i = 0; i < 50; i++) {
    try { return await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { await wait(200); }
  }
  throw new Error("no DevTools port");
}
async function cdp(part, method, params) {
  const t = (await views()).find((x) => x.url.includes(part));
  if (!t) return null;
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.send(JSON.stringify({ id: 1, method, params }));
  const m = await new Promise((r) => ws.addEventListener("message", (e) => r(JSON.parse(e.data))));
  ws.close();
  return m.result;
}
const run = async (part, js) => (await cdp(part, "Runtime.evaluate", { expression: js, awaitPromise: true, returnByValue: true }))?.result?.value;
async function until(part, js, ok, ms = 8000) {
  let v;
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) if (ok((v = await run(part, js)))) break;
  return v;
}
const TOP = "rove://ui/index.html";
// the tabs as drawn; url: the front tab's address in main's state (the bar's field keeps what is typed while it has focus)
const BAR = `rove.ask("rove:state").then((s) => ({ tabs: [...document.querySelectorAll("#tabs [role=tab]")].map((e) => (e.getAttribute("aria-selected") === "true" ? "*" : "") + e.querySelector(".t").textContent),
  url: s.tabs.find((t) => t.id === s.active)?.url, back: !document.getElementById("back").disabled }))`;

try {
  let s = await until(TOP, `typeof rove === "object" && ${BAR}`, (v) => v?.tabs?.length === 1);
  check("Rove's top bar from ui/ with rove.send/ask/on, one new tab", s?.tabs?.[0] === "*새 탭", s);
  check("the top bar's origin is rove://ui, a scheme of its own", (await run(TOP, "location.origin")) === "rove://ui", "rove://ui");
  check("the new tab page names the engine", (await until("newtab", `document.getElementById("q").placeholder`, Boolean)) === "Google 검색 또는 주소", "Google 검색 또는 주소");

  await run(TOP, `document.getElementById("url").value = "example.com"; document.getElementById("address").requestSubmit(); 1`);
  s = await until(TOP, BAR, (v) => v?.tabs?.[0] === "*Example Domain" && v.back);
  check("the address bar takes example.com there; its title, back on", s?.url === "https://example.com/" && s.back, s);

  await run(TOP, `document.getElementById("new").click(); 1`);
  s = await until(TOP, BAR, (v) => v?.tabs?.length === 2);
  check("+ opens a new tab in front", s?.tabs?.join() === "Example Domain,*새 탭", s);

  await until("newtab", `document.readyState`, (v) => v === "complete"); // newtab.js's submit handler is on
  await run("newtab", `const q = document.getElementById("q"); q.value = "localhost:1/x y"; q.form.requestSubmit(); 1`);
  s = await until(TOP, BAR, (v) => /localhost:1/.test(v?.url || ""));
  check("the new tab page's box goes through go?q= (taken, not loaded)", s?.url === "http://localhost:1/x%20y", s);

  await run(TOP, `document.querySelectorAll("#tabs [role=tab]")[0].dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true })); window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); 1`);
  s = await until(TOP, BAR, (v) => v?.tabs?.[0]?.startsWith("*"));
  check("a tab picked comes to the front", s?.tabs?.[0] === "*Example Domain" && s.url === "https://example.com/", s);

  await run("example.com", `window.open("https://example.org/"); 1`);
  s = await until(TOP, BAR, (v) => v?.tabs?.[2] === "*Example Domain");
  check("a page's window.open is a new tab", s?.tabs?.[2] === "*Example Domain" && s.url === "https://example.org/", s);

  await run(TOP, `document.querySelectorAll("#tabs [role=tab]")[1].querySelector(".x").click(); 1`);
  s = await until(TOP, BAR, (v) => v?.tabs?.length === 2);
  const left = (await views()).filter((t) => t.url.includes("localhost:1")).length;
  check("× closes the tab and its page", s?.tabs?.length === 2 && left === 0, { ...s, left });

  await run("example.org", `location.href = "rove://ui/go?q=" + encodeURIComponent("example.net"); 1`);
  await wait(2500);
  s = await run(TOP, BAR);
  check("a web page sent to go?q=: stopped, nothing opened", s?.url === "https://example.org/" && s.tabs.length === 2, s);
  check("a page gets no rove", (await run("example.org", `typeof window.rove`)) === "undefined", "undefined");
  // the engine lets a page's images ask for rove://; Rove answers them with nothing
  const img = await run("example.org", `new Promise((r) => { const i = new Image(); i.onload = () => r("loaded"); i.onerror = () => r("blocked"); i.src = "rove://ui/icons.svg"; })`);
  check("a web page's image of rove://ui is refused", img === "blocked", img);
  // a tab gets the new tab page's files from rove://ui/, not the top bar's (asked from a tab's own new tab page, same origin)
  await run(TOP, `document.getElementById("new").click(); 1`);
  await until("newtab", `document.readyState`, (v) => v === "complete");
  const got = await run("newtab", `Promise.all(["newtab.css", "ui.js", "index.html", "../index.html"].map((f) => fetch(f).then((r) => r.status)))`);
  check("a tab gets newtab.css, not ui.js or index.html", got?.join() === "200,404,404,404", got);

  // what the bar sends, as its buttons and fields do
  const STATE = `rove.ask("rove:state")`;
  const send = (js) => run(TOP, `(async () => { const s = await rove.ask("rove:state"); ${js}; return 1; })()`);
  await send(`rove.send("rove:select", s.tabs[0].id)`);
  await until(TOP, STATE, (v) => v?.active === v?.tabs[0].id);

  await send(`rove.send("rove:find-open", true)`);
  await run(TOP, `const f = document.getElementById("findText"); f.value = "domain"; f.dispatchEvent(new Event("input")); 1`);
  const count = await until(TOP, `document.getElementById("findCount").textContent`, (v) => /^1\/[1-9]/.test(v || ""));
  s = await run(TOP, STATE);
  check("find: the row opens under the toolbar (the page moves down), the bar shows 1/n", /^1\/[1-9]/.test(count || "") && s.findOpen && s.frame.top === 128, { count, findOpen: s.findOpen, top: s.frame.top });
  await run(TOP, `document.getElementById("findNext").click(); 1`);
  const second = await until(TOP, `document.getElementById("findCount").textContent`, (v) => /^2\//.test(v || ""));
  check("find: next goes to the second", /^2\//.test(second || ""), second);
  await run(TOP, `document.getElementById("findClose").click(); 1`);
  s = await until(TOP, STATE, (v) => v && !v.findOpen);
  check("find: closed, the page back up", !s.findOpen && s.frame.top === 84, { findOpen: s.findOpen, top: s.frame.top });

  await send(`rove.send("rove:zoom", 1)`);
  s = await until(TOP, STATE, (v) => v?.zoom === 110);
  check("zoom in: 110%", s?.zoom === 110, s?.zoom);
  await send(`rove.send("rove:go", "example.net")`);
  s = await until(TOP, STATE, (v) => /example\.net/.test(v?.tabs.find((t) => t.id === v.active)?.url || "") && !v.tabs.find((t) => t.id === v.active).loading);
  check("another site: back to 100%", s?.zoom === 100, s?.zoom);
  await send(`rove.send("rove:back")`);
  s = await until(TOP, STATE, (v) => /example\.com/.test(v?.tabs.find((t) => t.id === v.active)?.url || "") && v.zoom === 110);
  check("the site again: its 110% kept", s?.zoom === 110, s?.zoom);
  await send(`rove.send("rove:zoom", 0)`);

  await send(`rove.send("rove:mute", s.active)`);
  s = await until(TOP, STATE, (v) => v?.tabs.find((t) => t.id === v.active)?.sound === "muted");
  check("a tab muted", s?.tabs.find((t) => t.id === s.active)?.sound === "muted", s?.tabs.map((t) => t.sound));
  await send(`rove.send("rove:mute", s.active)`);

  await send(`rove.send("rove:move", s.tabs[0].id, 2)`);
  s = await until(TOP, STATE, (v) => v?.tabs[2]?.url?.includes("example.com"));
  check("a tab dragged to the end", s?.tabs.map((t) => t.url).join(" ") === "https://example.org/ rove://ui/newtab.html https://example.com/", s?.tabs.map((t) => t.url));

  // the layer over the window (overlay.html): ≡, its 설정 and 검색엔진, 탭 찾기
  const OVER = "overlay.html", ROOT = `document.getElementById("root").innerHTML`;
  const click = (sel) => run(OVER, `document.querySelector(${JSON.stringify(sel)}).click(); 1`);
  await send(`rove.send("rove:overlay", { kind: "menu" })`);
  let menu = await until(OVER, `[...document.querySelectorAll(".pop.menu .rk-menu__item")].length`, (n) => n > 5);
  check("≡: the menu in the layer over the window", menu > 5 && (await run(OVER, `document.querySelector(".zoomrow .rk-num").textContent`)) === "100%", menu);
  await click(`[data-do="settings"]`);
  await until(OVER, `!!document.querySelector(".pop.settings")`, Boolean);
  await click(`[data-do="engine"]`);
  await until(OVER, `!!document.querySelector(".pop.search")`, Boolean);
  await click(`[data-pick="engine:naver"]`);
  s = await until(TOP, STATE, (v) => v?.search.engine === "naver");
  const said = await until("newtab", `document.getElementById("q").placeholder`, (v) => v?.startsWith("Naver"));
  check("설정 › 검색엔진: Naver picked, the new tab page says so", s?.engine === "Naver" && said === "Naver 검색 또는 주소", { engine: s?.engine, said });
  await click(`[data-suggest="tab"]`);
  s = await until(TOP, STATE, (v) => v?.search.off.includes("tab"));
  check("주소창 추천: open tabs off", s?.search.off.join() === "tab", s?.search.off);
  await click(`[data-suggest="tab"]`);
  await click(`[data-do="back"]`);
  await until(OVER, `!!document.querySelector(".pop.settings [data-start]")`, Boolean);
  await click(`[data-start]`);
  s = await until(TOP, STATE, (v) => v && !v.startLast);
  check("설정 › 지난 탭으로 시작: off", s?.startLast === false, s?.startLast);
  await click(`[data-start]`);
  await until(TOP, STATE, (v) => v?.startLast);
  await run(OVER, `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); 1`);
  let gone = await until(OVER, ROOT, (v) => v === "");
  check("Esc closes it", gone === "", gone?.slice(0, 60));

  await send(`rove.send("rove:overlay", { kind: "tabs" })`);
  const found = await until(OVER, `[...document.querySelectorAll(".tabfind .item")].map((e) => e.querySelector("b").textContent)`, (v) => v?.length >= 4);
  check("탭 찾기: the open tabs, then the closed", found?.length === 4 && found[3] === "localhost:1", found);
  await run(OVER, `const i = document.getElementById("tq"); i.value = "example.org"; i.dispatchEvent(new Event("input")); 1`);
  await until(OVER, `document.querySelectorAll(".tabfind .item").length`, (n) => n === 1);
  await run(OVER, `document.getElementById("tq").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })); 1`);
  s = await until(TOP, STATE, (v) => v?.tabs.find((t) => t.id === v.active)?.url === "https://example.org/");
  check("탭 찾기: typed, Enter brings that tab up and closes", s?.tabs.find((t) => t.id === s.active)?.url === "https://example.org/" && (await until(OVER, ROOT, (v) => v === "")) === "", s?.active);

  await send(`rove.send("rove:overlay", { kind: "menu" })`);
  await until(OVER, `!!document.querySelector(".pop.menu")`, Boolean);
  await send(`rove.send("rove:focus-page")`);
  gone = await until(OVER, ROOT, (v) => v === "");
  check("the keyboard on the page: closed", gone === "", gone?.slice(0, 60));
  await send(`rove.send("rove:overlay", { kind: "drawer", panel: "downloads" })`);
  await wait(500);
  gone = await run(OVER, ROOT);
  check("what is not ported yet does not open", gone === "", gone?.slice(0, 60));
  await send(`rove.send("rove:select", s.tabs[2].id)`);
  await until(TOP, STATE, (v) => v?.tabs.find((t) => t.id === v.active)?.url === "https://example.com/");

  // history: a page with its own title, one with none, a move inside a page; one that did not load is not kept
  const go = async (url) => {
    await send(`rove.send("rove:go", ${JSON.stringify(url)})`);
    return until(TOP, STATE, (v) => { const t = v?.tabs.find((x) => x.id === v.active); return t?.url.startsWith(url) && !t.loading; });
  };
  await send(`rove.send("rove:new-tab")`);
  await until(TOP, STATE, (v) => v?.tabs.length === 4);
  await go(at("/a"));
  await go(at("/b"));
  await go("http://127.0.0.1:1/");
  await go(at("/spa"));
  const HISTORY = `rove.ask("rove:history", "127.0.0.1")`;
  const lines = await until(TOP, HISTORY, (v) => v?.[0]?.url.endsWith("/spa/next"));
  check("history: own titles, a page's own moves, no page that failed", lines?.map((h) => h.url.replace(at(""), "")).join() === "/spa/next,/spa,/b,/a"
    && lines[0].title === "App" && lines[3].title === "Alpha page" && !/Alpha/.test(lines[2].title), lines?.map((h) => [h.url, h.title]));

  // the star, the bookmarks drawer, a bookmark named
  await go(at("/a"));
  await run(TOP, `document.getElementById("star").click(); 1`);
  s = await until(TOP, STATE, (v) => v?.starred);
  check("the star: on", s?.starred && (await run(TOP, `document.getElementById("star").getAttribute("aria-pressed")`)) === "true", s?.starred);
  const NAMES = `[...document.querySelectorAll(".drawer .item b")].map((b) => b.textContent)`;
  await send(`rove.send("rove:overlay", { kind: "drawer", panel: "bookmarks" })`);
  let names = await until(OVER, NAMES, (v) => v?.length === 1);
  check("the bookmarks drawer shows it", names?.join() === "Alpha page", names);
  await click("[data-rename]");
  await until(OVER, `!!document.getElementById("bname")`, Boolean);
  await run(OVER, `document.getElementById("bname").value = "첫 쪽"; document.querySelector("[data-rename-ok]").click(); 1`);
  names = await until(OVER, NAMES, (v) => v?.[0] === "첫 쪽");
  check("a bookmark renamed", names?.join() === "첫 쪽", names);
  await click("[data-import-ask]");
  await until(OVER, `!!document.querySelector("[data-import]")`, Boolean);
  await click("[data-import]");
  names = await until(OVER, NAMES, (v) => v?.length === 2);
  check("Chrome's brought in, under ours", names?.join() === "첫 쪽,Brought", names);

  // the history drawer: a line picked opens and closes it, a line forgotten goes
  await send(`rove.send("rove:overlay", { kind: "drawer", panel: "history" })`);
  await until(OVER, NAMES, (v) => v?.includes("Example Domain"));
  await run(OVER, `document.querySelector('[data-forget="${at("/b")}"]').click(); 1`);
  await until(OVER, `!document.querySelector('[data-forget="${at("/b")}"]')`, Boolean);
  check("기록에서 지우기", !(await run(TOP, HISTORY)).some((h) => h.url === at("/b")), "/b");
  await run(OVER, `document.querySelector('.item[data-url="${at("/spa")}"]').dispatchEvent(new MouseEvent("mouseup", { button: 0, bubbles: true })); 1`);
  s = await until(TOP, STATE, (v) => v?.tabs.find((t) => t.id === v.active)?.url.startsWith(at("/spa")));
  gone = await until(OVER, ROOT, (v) => v === "");
  check("a line picked: there, the drawer closed", gone === "" && s?.tabs.length === 4, s?.tabs.map((t) => t.url));

  // the address bar's suggestions: drawn under it, and the rest of a site's name filled in
  await run(TOP, `rove.on("rove:suggested", (list, typed, inline) => { window.said = { list, typed, inline }; }); const u = document.getElementById("url"); u.value = "첫"; u.dispatchEvent(new Event("input")); 1`);
  const drawn = await until(OVER, `[...document.querySelectorAll(".suggest a b")].map((b) => b.textContent)`, (v) => v?.length === 2);
  check("typed: the search and the bookmark, in the layer under the bar", drawn?.join() === "첫,첫 쪽", drawn);
  await run(TOP, `document.getElementById("url").value = ""; document.getElementById("url").dispatchEvent(new Event("input")); 1`);
  gone = await until(OVER, ROOT, (v) => v === "");
  check("nothing typed: they go", gone === "", gone?.slice(0, 60));
  await run(TOP, `rove.send("rove:suggest", "127", { x: 0, y: 84, width: 400 }, true); 1`);
  const said127 = await until(TOP, `window.said`, (v) => v?.typed === "127");
  check("the start of a site gone to: the rest filled in, going there first", said127?.inline === "127.0.0.1" && said127.list[0].kind === "go", said127?.list.map((x) => [x.kind, x.url]));
  await run(TOP, `rove.send("rove:overlay", null); 1`);

  // the new tab page's tiles, one taken off and offered back
  await send(`rove.send("rove:home")`);
  const TILES = `[...document.querySelectorAll("#sites .site span")].map((e) => e.textContent)`;
  const tiles = await until("newtab", TILES, (v) => v?.includes("127.0.0.1"));
  await run("newtab", `document.querySelector('[data-hide="127.0.0.1"]').click(); 1`);
  const fewer = await until("newtab", `!document.getElementById("undo").hidden && ${TILES}`, Boolean);
  check("the new tab page: the sites gone to; × takes one off", tiles?.includes("127.0.0.1") && fewer && !fewer.includes("127.0.0.1"), { tiles, fewer });
  await run("newtab", `document.querySelector("#undo button").click(); 1`);
  const again = await until("newtab", TILES, (v) => v?.includes("127.0.0.1"));
  check("되돌리기: back on", again?.includes("127.0.0.1"), again);

  await send(`rove.send("rove:close", s.active)`);
  await until(TOP, STATE, (v) => v?.tabs.length === 3);
  await send(`rove.send("rove:select", s.tabs[2].id)`);
  s = await until(TOP, STATE, (v) => v?.tabs.find((t) => t.id === v.active)?.url === "https://example.com/");

  // ≡ 인쇄: the engine's print preview (last before the restart: it stays over the tab)
  await send(`rove.send("rove:print")`);
  let printing = false;
  for (const end = Date.now() + 8000; !printing && Date.now() < end; await wait(300)) printing = (await views()).some((t) => t.url.startsWith("edge://print"));
  check("인쇄: the print preview opens", printing, printing);

  // last time's tabs: back in the same order, the one in front awake, the others asleep
  const before = s.tabs.map((t) => t.title);
  app.kill();
  await wait(2500);
  app = start();
  s = await until(TOP, `typeof rove === "object" && ${STATE}`, (v) => v?.tabs?.length === 3);
  check("tabs brought back on start, asleep but the front one", s?.tabs.map((t) => t.title).join() === before.join() && s.tabs.map((t) => t.asleep).join() === "true,true,false", s?.tabs.map((t) => [t.title, t.asleep]));
  const kept = await until(TOP, STATE, (v) => v?.zoom === 110 || (v && !v.tabs.find((t) => t.id === v.active).loading));
  check("the front one loads, with its site's zoom", kept?.tabs.find((t) => t.id === kept.active)?.url === "https://example.com/" && kept.zoom === 100, kept?.zoom);
  check("the engine picked is kept", kept?.search.engine === "naver", kept?.search.engine);
  const marks = await run(TOP, `rove.ask("rove:bookmarks")`);
  check("bookmarks kept", marks?.map((b) => b.title).join() === "첫 쪽,Brought", marks?.map((b) => b.title));
  await run(TOP, `rove.send("rove:forget-all"); 1`);
  await wait(500);
  const files = ["history.json", "icons.json"].map((f) => readFileSync(join(data, "Rove-rs", f), "utf8"));
  check("기록 모두 지우기: at once, on disk too", (await run(TOP, `rove.ask("rove:history")`))?.length === 0 && files[0] === "[]" && !files[1].includes("example"), files[0]);
} finally {
  app.kill();
  site.close();
  await wait(1500);
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
process.exitCode = failed ? 1 : 0;
