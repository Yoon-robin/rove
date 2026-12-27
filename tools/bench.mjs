// node tools/bench.mjs [name=app folder | brave=brave.exe ...] [--runs 3] [--only start,memory,hand,lived]
// The numbers Rove is held to, taken in turns (AB, BA, …) from this folder, an older commit unpacked
// under out/, tools/bench-shell (Chromium alone) or Brave. Each start is hidden, silent and has a
// profile of its own that goes afterwards. Every value is kept in out/bench/; a step that did not do
// what it should (a tab that never loaded) stops the run instead of counting.
// An older commit under out/ needs what git leaves out (lists.bin, bounce.json, actions.preload.cjs,
// dictionaries/) and readability/ with Readability*.js: without them it does less and looks lighter.
import { spawn, execFile } from "node:child_process";
import { createServer } from "node:http";
import { createHash, generateKeyPairSync } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir, freemem } from "node:os";
import { join, dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), ".."), args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i < 0 ? dflt : args.splice(i, 2)[1]; };
const runs = Number(opt("--runs", 3)), only = opt("--only", "start,memory,hand,lived").split(",");
const apps = (args.length ? args : [`rove=${root}`]).map((a) => { const i = a.indexOf("="); return { name: a.slice(0, i), at: resolve(a.slice(i + 1)) }; });
const electron = join(root, "node_modules", "electron", "dist", "electron.exe");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exec = promisify(execFile);
async function until(what, f, ms = 20e3) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const v = await f().catch(() => null); if (v) return v; }
  throw new Error(`기다려도 안 됨: ${what}`);
}

// a page as heavy as a plain article: 1,500 paragraphs, a drawn picture, 5 MB kept by its script
const page = (n) => `<!doctype html><title>${n}</title><body><canvas width=1200 height=600></canvas><script>
window.kept = Array.from({ length: 160 }, (_, i) => new Float64Array(4096).fill(i + ${n}));
const c = document.querySelector("canvas").getContext("2d"); for (let i = 0; i < 200; i++) { c.fillStyle = "hsl(" + (i * 9 + ${n}) + " 60% 50%)"; c.fillRect(i * 6, i, 90, 400); }
for (let i = 0; i < 1500; i++) { const p = document.createElement("p"); p.textContent = "Lorem ipsum dolor sit amet " + i; document.body.append(p); }
window.full = true;</script>`;
const site = createServer((q, s) => { s.setHeader("content-type", "text/html"); s.end(page(Number(q.url.slice(1)) || 0)); });
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const url = (n) => `http://127.0.0.1:${site.address().port}/${n}`;

async function connect(address) {
  const ws = new WebSocket(address), waiting = new Map();
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  let id = 0;
  ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); waiting.delete(d.id); };
  const call = (method, params = {}) => new Promise((r, no) => { const late = setTimeout(() => no(new Error(`30초 동안 답이 없음: ${method}`)), 30e3); waiting.set(++id, (d) => clearTimeout(late) || (d.error ? no(new Error(d.error.message)) : r(d.result))); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => { const r = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  return { call, run, close: () => ws.close() };
}
const json = async (port, path) => (await fetch(`http://127.0.0.1:${port}${path}`)).json();
// what the whole tree of processes keeps to itself, as Windows counts it (private bytes). A process names
// its parent by a number Windows gives out again: one older than its "parent" is somebody else's
async function memory(pid) {
  const { stdout } = await exec("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.PrivatePageCount) $($_.CreationDate.Ticks)\" }"], { maxBuffer: 1e7 });
  const all = stdout.trim().split(/\r?\n/).map((l) => l.split(" ").map(Number)), born = new Map(all.map(([p, , , at]) => [p, at])), ours = new Set([pid]);
  for (let n = 0; n !== ours.size;) { n = ours.size; for (const [p, parent, , at] of all) if (ours.has(parent) && at >= born.get(parent)) ours.add(p); }
  return { MB: Math.round(all.filter(([p]) => ours.has(p)).reduce((s, [, , b]) => s + b, 0) / 2 ** 20), processes: ours.size };
}
const painted = "performance.timeOrigin + performance.getEntriesByName('first-contentful-paint')[0].startTime";

// ---- the two kinds of browser: { pid, painted(), tabs(), open(n), close(), quit() } ----
async function startElectron(app, home, first) {
  const port = 9300 + Math.floor(Math.random() * 600), t0 = Date.now();
  const child = spawn(electron, [`--inspect=${port}`, app], { stdio: "ignore", env: { ...process.env, ROVE_TEST: "1", ROVE_HOME: home, ROVE_START: first || "" } });
  const main = await connect((await until("inspector", () => json(port, "/json/list")))[0].webSocketDebuggerUrl);
  // in a task of its own: a debugger's evaluate can run in the middle of the app's own JavaScript, and a
  // tab closed there takes itself out of a list being walked (test/drive.mjs does the same)
  const run = (js) => main.run(`(async () => { await new Promise((r) => setImmediate(r)); const R = globalThis.__rove; ${js} })()`);
  await until("창", () => run("return !!R?.active && !R.active.view.webContents.isLoading()"));
  const inPage = (js) => run(`return R.active.view.webContents.executeJavaScript(${JSON.stringify(js)})`);
  return { t0, pid: child.pid, run, painted: () => until("첫 그림", () => inPage(painted)),
    full: () => run("return (await Promise.all(R.tabs.map((t) => t.view.webContents.executeJavaScript('window.full === true')))).filter(Boolean).length"),
    open: (n) => run(`R.newTab(${JSON.stringify(url(n))})`), closeLast: () => run("R.closeTab(R.tabs.at(-1))"),
    async quit() { const gone = new Promise((r) => child.once("exit", r)); await run("setTimeout(() => R.win.close(), 0)").catch(() => {}); await Promise.race([gone, sleep(4000)]); main.close(); child.kill(); await Promise.race([gone, sleep(3000)]); } };
}
async function startBrave(exe, home, first) {
  const port = 9900 + Math.floor(Math.random() * 90), t0 = Date.now();
  const child = spawn(exe, [`--user-data-dir=${home}`, `--remote-debugging-port=${port}`, "--headless=new", "--mute-audio", "--no-first-run", "--no-default-browser-check", "--window-size=1280,800", first], { stdio: "ignore" });
  const pages = async () => (await json(port, "/json/list")).filter((t) => t.type === "page" && t.url.startsWith("http://127.0.0.1"));
  const inTab = async (t, js) => { const c = await connect(t.webSocketDebuggerUrl); try { return await c.run(js); } finally { c.close(); } };
  await until("Brave", async () => (await pages()).length);
  return { t0, pid: child.pid, painted: () => until("첫 그림", async () => inTab((await pages())[0], painted)),
    full: async () => (await Promise.all((await pages()).map((t) => inTab(t, "window.full === true")))).filter(Boolean).length,
    open: (n) => fetch(`http://127.0.0.1:${port}/json/new?${url(n)}`, { method: "PUT" }), closeLast: async () => { const t = (await pages())[0]; await fetch(`http://127.0.0.1:${port}/json/close/${t.id}`); },
    async quit() { const gone = new Promise((r) => child.once("exit", r)), v = await json(port, "/json/version"); const c = await connect(v.webSocketDebuggerUrl); c.call("Browser.close").catch(() => {}); await Promise.race([gone, sleep(5000)]); child.kill(); } };
}
const isBrave = (a) => a.at.toLowerCase().endsWith("brave.exe");
for (const a of apps) if (existsSync(join(a.at, "reader.cjs"))) for (const f of ["lists.bin", "bounce.json"]) if (!existsSync(join(a.at, f)) || !(existsSync(join(a.at, "readability")) || existsSync(join(a.at, "node_modules")))) throw new Error(`${a.name}: ${f}나 readability/가 없어 견줄 수 없음`);
const start = (a, home, first) => (isBrave(a) ? startBrave : startElectron)(a.at, home, first);

// ---- what is taken ----
// (the first start makes the profile; the ones a person waits for come after it)
async function takeStart(a, home, got) {
  const fresh = await start(a, home, url(0));
  got["처음 켬 → 쪽이 그려짐 ms"] = Math.round(await fresh.painted() - fresh.t0);
  await sleep(1500); await fresh.quit();
  const b = await start(a, home, url(0));
  got["켬 → 주소로 연 쪽이 그려짐 ms"] = Math.round(await b.painted() - b.t0);
  const isRove = b.run && await b.run("return 'overlay' in R");
  if (isRove) {
    const ui = (js) => b.run(`return R.win.webContents.executeJavaScript(${JSON.stringify(js)})`);
    got["켬 → 창 화면이 그려짐 ms"] = Math.round(await until("창 화면의 첫 그림", () => ui(painted)) - b.t0);
    got["켬 → 주소창이 글자를 받음 ms"] = Math.round(await ui("performance.timeOrigin + performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd") - b.t0);
    for (let i = 1; i < 6; i++) await b.open(i);
    await until("여섯 탭", async () => await b.full() === 6);
  }
  await sleep(1500); await b.quit();
  if (!isRove) return;
  const again = await start(a, home);
  got["켬 → 어제 보던 탭이 그려짐 ms"] = Math.round(await again.painted() - again.t0);
  const back = await again.run("return R.tabs.length"); await again.quit();
  if (back !== 6) throw new Error(`여섯 탭 가운데 ${back}개만 돌아옴`);
}
async function takeMemory(a, home, got) {
  const b = await start(a, home, url(0));
  if (b.run) await b.run("R.win.setSize(1280, 800)"); // Brave's and the shell's: a page's pictures are as big as its window
  await b.painted(); await sleep(4000);
  const one = await memory(b.pid);
  for (let i = 1; i < 11; i++) { await b.open(i); await sleep(150); }
  await until("열한 탭", async () => await b.full() === 11); await sleep(4000);
  const many = await memory(b.pid);
  for (let i = 0; i < 10; i++) await b.closeLast();
  for (let k = 0; k < 2; k++) { for (let i = 1; i < 11; i++) { await b.open(i); await sleep(60); } await until("열한 탭", async () => await b.full() === 11); for (let i = 0; i < 10; i++) await b.closeLast(); }
  await sleep(5000);
  const after = await memory(b.pid);
  await b.quit();
  Object.assign(got, { "탭 하나 MB": one.MB, "탭 열한 개 MB": many.MB, "탭 하나 더할 때마다 MB": +((many.MB - one.MB) / 10).toFixed(1), "서른 번 여닫고 남은 MB": after.MB - one.MB, "서른 번 여닫은 뒤 전체 MB": after.MB, "탭 열한 개의 프로세스": many.processes });
}
// presses are real ones sent to the window; the answer is the first frame after what they asked for shows
// (the first time each effect is drawn Chromium makes its shaders ready, 30-60 ms once, and keeps them in
// the profile: a first round fills it, the second is what a person has every day after)
async function takeHand(a, home, got) { got["처음 쓸 때 가장 긴 프레임 ms"] = (await handOnce(a, home))?.["움직일 때 가장 긴 프레임 ms"]; Object.assign(got, await handOnce(a, home)); }
async function handOnce(a, home) {
  const got = {}, b = await start(a, home, url(0));
  if (!await until("덮개", () => b.run("return !!R.overlay"), 3000).catch(() => false)) { await b.quit(); return; }
  const ui = (js) => b.run(`return R.win.webContents.executeJavaScript(${JSON.stringify(js)}, true)`);
  await b.run("R.win.setContentSize(1280, 800)");
  for (let i = 1; i < 4; i++) { await b.open(i); await sleep(300); }
  await sleep(1500);
  await ui(`(() => {
    globalThis.moving = []; let last = 0; (function go(t) { if (globalThis.enough) return; if (last && document.getAnimations().length) moving.push(t - last); last = document.getAnimations().length ? t : 0; requestAnimationFrame(go); })(performance.now());
    globalThis.answers = {}; let at = 0; const own = (m, l) => m.target.id === "tabs" && [...l].some((n) => n.dataset?.id);
    addEventListener("pointerdown", () => { at = performance.now(); }, true);
    new MutationObserver((ms) => { if (!at) return; const t = at, what = ms.some((m) => own(m, m.removedNodes)) ? "닫기" : ms.some((m) => own(m, m.addedNodes)) ? "열기" : "고르기"; at = 0; requestAnimationFrame(() => (answers[what] ||= []).push(performance.now() - t)); })
      .observe(document.getElementById("tabs"), { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-selected"] }); })()`);
  const spot = (sel, n = 0, part = .5) => ui(`(() => { const r = document.querySelectorAll(${JSON.stringify(sel)})[${n}].getBoundingClientRect(); return { x: Math.round(r.left + r.width * ${part}), y: Math.round(r.top + r.height / 2) }; })()`);
  const press = (p) => b.run(`for (const type of ["mouseMove", "mouseDown", "mouseUp"]) R.win.webContents.sendInputEvent({ type, x: ${p.x}, y: ${p.y}, button: "left", clickCount: 1 })`);
  for (let i = 0; i < 12; i++) { await press(await spot(".tab", i % 3, .3)); await sleep(320); }
  for (let i = 0; i < 6; i++) { await press(await spot("#new")); await sleep(450); }
  const n = await b.run("return R.tabs.length");
  await press(await spot(".tab", 0, .3)); await sleep(500);
  const x = await spot(".tab .x"); for (let i = 0; i < 5; i++) { await press(x); await sleep(180); }
  await sleep(600);
  got["같은 자리에서 다섯 번 닫기: 닫힌 탭"] = n - await b.run("return R.tabs.length");
  const { moving, answers } = await ui("(globalThis.enough = true, { moving, answers })"), q = (l, p) => +[...l].sort((x, y) => x - y)[Math.floor((l.length - 1) * p)].toFixed(1);
  for (const k of ["고르기", "열기", "닫기"]) got[`누름 → 탭 ${k} ms`] = answers[k]?.length ? q(answers[k], .5) : NaN;
  const menu = [];
  for (let i = 0; i < 5; i++) {
    await b.run("return R.overlay.webContents.executeJavaScript(\"globalThis.shown = 0; new MutationObserver((m, o) => { if (document.querySelector('.pop')) { o.disconnect(); requestAnimationFrame(() => { shown = performance.timeOrigin + performance.now(); }); } }).observe(document.getElementById('root'), { childList: true }), 1\")");
    await ui("addEventListener('pointerdown', () => { globalThis.down = performance.timeOrigin + performance.now(); }, { capture: true, once: true }), 1");
    await press(await spot("#menu")); await sleep(350);
    menu.push(await b.run("return R.overlay.webContents.executeJavaScript('shown')") - await ui("down"));
    await b.run("R.hideOverlay()"); await sleep(150);
  }
  if (Object.keys(answers).length !== 3) throw new Error(`답을 못 잡은 누름이 있음: ${Object.keys(answers)}`);
  got["누름 → 메뉴 ms"] = q(menu, .5);
  if (moving.length > 20) Object.assign(got, { "움직일 때 프레임 50% ms": q(moving, .5), "움직일 때 프레임 99% ms": q(moving, .99), "움직일 때 가장 긴 프레임 ms": q(moving, 1) });
  await b.run("process.mainModule.require('electron').app.getAppMetrics()"); await sleep(5000);
  got["가만히 있을 때 CPU %"] = await b.run("return +process.mainModule.require('electron').app.getAppMetrics().reduce((s, m) => s + m.cpu.percentCPUUsage, 0).toFixed(2)");
  await b.quit();
  return got;
}

// the start of a Rove that has been lived in: 5,000 places in its history, 400 bookmarks, icons for
// 300 sites and twelve tabs from yesterday; then the same with four extensions (each a content
// script and a worker of 1 MB, about a password manager's)
function livedIn(home, extensions) {
  const day = 864e5, now = Date.now(), host = (i) => `site${i % 300}.example.com`, put = (name, v) => writeFileSync(join(home, name), JSON.stringify(v));
  put("history.json", Array.from({ length: 5000 }, (_, i) => ({ url: `https://${host(i)}/page/${i}?q=${i}`, title: `어느 날 본 글 ${i} — ${host(i)}`, at: now - (5000 - i) * day / 60 })));
  put("bookmarks.json", Array.from({ length: 400 }, (_, i) => ({ url: `https://${host(i)}/kept/${i}`, title: `남겨 둔 글 ${i}`, at: now - i * day })));
  put("icons.json", Object.fromEntries(Array.from({ length: 300 }, (_, i) => [host(i), "data:image/png;base64," + "iVBORw0KGgo".repeat(180)])));
  const urls = Array.from({ length: 12 }, (_, i) => url(i));
  put("tabs.json", { windows: [{ urls, titles: urls.map((u, i) => `어제 탭 ${i}`), pinned: urls.map((u, i) => i < 2), group: urls.map(() => null), groups: [], active: 5, bounds: null, nav: urls.map((u) => ({ entries: [{ url: u, title: "" }], index: 0 })) }] });
  for (let i = 0; i < extensions; i++) {
    const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" });
    const id = [...createHash("sha256").update(der).digest("hex").slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
    const at = join(home, "Extensions", id, "1.0_0"); mkdirSync(at, { recursive: true });
    writeFileSync(join(at, "manifest.json"), JSON.stringify({ manifest_version: 3, name: `확장 ${i}`, version: "1.0", key: der.toString("base64"), permissions: ["storage", "tabs"], action: {},
      background: { service_worker: "worker.js" }, content_scripts: [{ matches: ["http://127.0.0.1/*"], js: ["page.js"], run_at: "document_start" }] }));
    writeFileSync(join(at, "page.js"), `document.documentElement.dataset.ext${i} = "on";`);
    writeFileSync(join(at, "worker.js"), Array.from({ length: 9000 }, (_, n) => `function part${n}(a, b) { const c = { a, b, n: ${n} }; return c.a ? [c.b, c.n].join("-${n}") : null; } part${n}(${n}, 1);`).join("\n"));
  }
}
async function takeLived(a, home, got) {
  for (const [name, extensions] of [["확장 없이", 0], ["확장 넷", 4]]) {
    const at = join(home, String(extensions)); mkdirSync(at); livedIn(at, extensions);
    let b = await start(a, at); await b.painted(); await sleep(2500); await b.quit(); // the first makes the profile
    b = await start(a, at);
    got[`오래 쓴 것, ${name}: 켬 → 어제 탭 ms`] = Math.round(await b.painted() - b.t0);
    const ui = (js) => b.run(`return R.win.webContents.executeJavaScript(${JSON.stringify(js)})`);
    got[`오래 쓴 것, ${name}: 켬 → 창 화면 ms`] = Math.round(await until("창 화면의 첫 그림", () => ui(painted)) - b.t0);
    got[`오래 쓴 것, ${name}: 켬 → 주소창 ms`] = Math.round(await ui("performance.timeOrigin + performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd") - b.t0);
    const back = await b.run("return R.tabs.length"); if (back !== 12) throw new Error(`열두 탭 가운데 ${back}개만 돌아옴`);
    if (extensions) { const n = await b.run("return R.active.view.webContents.executeJavaScript('Object.keys(document.documentElement.dataset).length')"); if (n !== extensions) throw new Error(`확장 ${extensions}개 가운데 ${n}개만 첫 쪽에 듦`);
      await until("확장 일꾼", () => b.run(`return Object.keys(R.active.view.webContents.session.serviceWorkers.getAllRunning()).length === ${extensions}`)); }
    await sleep(500); await b.quit();
  }
}
const TAKE = { lived: takeLived, start: takeStart, memory: takeMemory, hand: takeHand };
const taken = [];
for (let i = 0; i < runs; i++) for (const a of i % 2 ? [...apps].reverse() : apps) {
  const got = {};
  for (const what of only) {
    if (what === "hand" && isBrave(a) || what === "lived" && !existsSync(join(a.at, "extensions.cjs"))) continue; // (a lived-in profile is Rove's own files)
    const home = mkdtempSync(join(tmpdir(), "rove-bench-"));
    try { await TAKE[what](a, home, got); } finally { try { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { console.log(`프로필을 못 지웠어요: ${home}`); } }
  }
  taken.push({ run: i, name: a.name, got });
}
site.close();
const dir = join(root, "out", "bench"); mkdirSync(dir, { recursive: true });
const file = join(dir, `${new Date().toISOString().slice(0, 19).replace(/:/g, "")}.json`);
writeFileSync(file, JSON.stringify({ apps, runs, only, pc: { cpu: cpus()[0].model, freeGB: +(freemem() / 2 ** 30).toFixed(1) }, taken }, null, 1));
// the middle one, and the least and most of them
const names = [...new Set(taken.flatMap((t) => Object.keys(t.got)))];
console.log(["", ...apps.map((a) => a.name)].join(" | "));
for (const n of names) console.log([n, ...apps.map((a) => { const l = taken.filter((t) => t.name === a.name && n in t.got).map((t) => t.got[n]).sort((x, y) => x - y); return l.length ? `${l[Math.floor(l.length / 2)]} (${l[0]}~${l.at(-1)})` : "·"; })].join(" | "));
console.log(file);
process.exit(0);
