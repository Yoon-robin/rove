// node test/smoke.mjs (from rs/, after cargo build --release): starts the Rust Rove muted with
// WebView2's DevTools port and drives Rove's own top bar (ui/) through it.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 9333 + Math.floor(Math.random() * 500);
const data = mkdtempSync(join(tmpdir(), "rove-rs-"));
const app = spawn("target/release/rove.exe", [], {
  env: { ...process.env, LOCALAPPDATA: data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT} --mute-audio` },
  stdio: "ignore",
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, got) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}`); };

async function views() {
  for (let i = 0; i < 50; i++) {
    try { return await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { await wait(200); }
  }
  throw new Error("no DevTools port");
}
async function run(part, js) {
  const t = (await views()).find((x) => x.url.includes(part));
  if (!t) return null;
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: js, awaitPromise: true, returnByValue: true } }));
  const m = await new Promise((r) => ws.addEventListener("message", (e) => r(JSON.parse(e.data))));
  ws.close();
  return m.result?.result?.value;
}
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
} finally {
  app.kill();
  await wait(1500);
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
process.exitCode = failed ? 1 : 0;
