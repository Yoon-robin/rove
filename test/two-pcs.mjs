// node test/two-pcs.mjs: a day with the account on two PCs, as the hand does it: two Roves with a profile each, turned off
// and on again, one after the other and side by side, against RobinCloud's own server on this PC (test/cloud.cjs; without
// it, said and ended). The vault is stood in for by its password and key. What is bookmarked, visited or left open on one is
// looked for on the other, also with the server gone, the vault locked, the login over, and Rove closed at once
// after. No network. Prints ok or FAIL.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createServer as createNet } from "node:net";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const HERE = dirname(fileURLToPath(import.meta.url)), APP = join(HERE, "..");
const c = await createRequire(import.meta.url)("./cloud.cjs").cloud({ names: true });
if (!c) { console.log("ok    RobinCloud's server is not on this PC: not tried"); process.exit(0); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, got) => { if (!ok) failed++; console.log(`${ok ? "ok   " : "FAIL "} ${name}: ${JSON.stringify(got)}`); };

const NAMES = { "/news": "아침 뉴스", "/soup": "된장국 끓이기", "/shoes": "겨울 신발", "/train": "기차 시간표", "/secret": "선물 고르기", "/last": "나가기 전에 본 쪽", "/map": "학교 가는 길", "/paper": "보고서 양식" };
const site = createServer((q, s) => { s.writeHead(200, { "content-type": "text/html; charset=utf-8" }); s.end(`<title>${NAMES[q.url] || q.url}</title><h1>${NAMES[q.url] || q.url}</h1>`); });
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const SITE = `site.localhost:${site.address().port}`, at = (p) => `http://${SITE}${p}`;
const dir = mkdtempSync(join(tmpdir(), "rove-two-")), ROOT = randomBytes(64).toString("hex"), PW = "made-up-password";

// in Rove: what a hand can do. (A hidden window has no real focus: focus.mjs is the real one)
const HAND = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.UNTIL = async (f, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(60)) { const v = await f(); if (v) return v; } return null; };
globalThis.BAR = (js) => R.win.webContents.executeJavaScript(js, true); globalThis.POP = (js) => R.overlay.webContents.executeJavaScript(js, true);
globalThis.TEXT = (sel) => POP("document.querySelector(" + JSON.stringify(sel) + ")?.innerText.replace(/\\\\s+/g, ' ').trim() || ''");
globalThis.PRESS = async (wc, find) => { const p = await UNTIL(() => wc.executeJavaScript("(() => { const e = " + find + "; if (!e || e.disabled) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y); return top && (e.contains(top) || top.contains(e)) && r.width ? { x: Math.round(x), y: Math.round(y) } : null; })()"), 4000);
  if (!p) return "none"; const m = { ...p, button: "left", clickCount: 1 }; wc.sendInputEvent({ ...m, type: "mouseMove" }); wc.focus(); wc.sendInputEvent({ ...m, type: "mouseDown" }); wc.sendInputEvent({ ...m, type: "mouseUp" }); await sleep(450); return "ok"; };
globalThis.ONBAR = (find) => PRESS(R.win.webContents, find); globalThis.ONPOP = (find) => PRESS(R.overlay.webContents, find); globalThis.DO = (d) => ONPOP("document.querySelector('.pop.account [data-do=\\"" + d + "\\"]')");
globalThis.KEY = async (wc, combo) => { const parts = combo.split("+"), keyCode = parts.pop(), modifiers = parts.map((m) => ({ Ctrl: "control", Shift: "shift", Alt: "alt" })[m]); wc.sendInputEvent({ type: "keyDown", keyCode, modifiers }); if (!parts.length && keyCode === "Return") wc.sendInputEvent({ type: "char", keyCode: "\\r" }); wc.sendInputEvent({ type: "keyUp", keyCode, modifiers }); await sleep(350); };
globalThis.TYPE = async (wc, text) => { for (const ch of text) { wc.sendInputEvent({ type: "keyDown", keyCode: ch }); wc.sendInputEvent({ type: "char", keyCode: ch }); wc.sendInputEvent({ type: "keyUp", keyCode: ch }); await sleep(12); } await sleep(300); };
globalThis.PAGE = () => R.active.view?.webContents || R.win.webContents;
globalThis.GO = async (text) => { PAGE().focus(); await KEY(PAGE(), "Ctrl+L"); await sleep(200); await TYPE(R.win.webContents, text); await KEY(R.win.webContents, "Return"); await UNTIL(() => !R.active.loading && R.active.url.includes(text.split("/").pop())); await sleep(200); await UNTIL(() => !/localhost|127\\.0/.test(R.active.title), 3000); return R.active.title; };
globalThis.OPEN = false; const { keyOf } = process.mainModule.require("./sealed.cjs"), root = Buffer.from(process.env.ROOT, "hex");
Object.assign(R.pass, { status: () => ({ state: OPEN ? "open" : "locked", email: "ann@yoonrobin.xyz", server: "made-up" }), keyFor: (use, account) => (OPEN ? keyOf(root, use, account) : null), search: () => [], forPage: () => [], withCodes: () => [],
  unlock: async (pw) => { if (pw !== "${PW}") return { error: "no" }; OPEN = true; R.robin.vaultOpened(); return { ok: true }; }, lock() { OPEN = false; }, sync: async () => 0 });
globalThis.FRONT = async () => { R.win.emit("focus"); await sleep(100); };
globalThis.ACCOUNT = async () => { if (!R.overlayOn) await ONBAR("document.getElementById('account')"); return UNTIL(() => TEXT(".pop.account")); };
globalThis.AWAY = async () => { R.hideOverlay(); await sleep(350); };
globalThis.DRAWER = async (kind, q = "") => { await AWAY(); PAGE().focus(); await KEY(PAGE(), kind); if (q) { await TYPE(R.overlay.webContents, q); } await sleep(400); return POP("[...document.querySelectorAll('.item b')].map((b) => b.textContent)"); };
// the window comes to the front, again and again (as one goes to and fro), till it is there: after how long, -1: never
globalThis.FRONTED = async (there, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { R.win.emit("focus"); for (let i = 0; i < 10; i++) { if (await there()) return Date.now() - t; await sleep(100); } } return -1; };
globalThis.STARS = () => R.bookmarks.map((b) => b.title); globalThis.VISITS = () => [...R.robin.visits.newest()].map((v) => v.title);
globalThis.SETTLED = () => UNTIL(() => { const s = R.robin.state(); return !s.busy && !s.fail && !s.waiting; });`;

// (not --inspect: Rove started anew by itself passes that to the one that starts it, which takes the port)
const HOOK = join(dir, "hook.cjs"); writeFileSync(HOOK, `const { app } = require("electron"); if (app) { app.once("ready", () => require("node:inspector").open(Number(process.env.PORT), "127.0.0.1")); app.once("quit", () => require("node:fs").writeFileSync(require("node:path").join(process.env.ROVE_HOME, "quit"), String(Date.now()))); }`);
class Pc {
  constructor(name) { this.name = name; this.home = join(dir, name); mkdirSync(join(this.home, "temp"), { recursive: true }); writeFileSync(join(this.home, "settings.json"), JSON.stringify({ welcomed: true })); }
  async on() {
    const port = this.port = await new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port: p } = s.address(); s.close(() => r(p)); }); });
    this.child = this.start(APP);
    this.gone = new Promise((r) => this.child.once("exit", r));
    return this.connect();
  }
  start(...args) {
    const temp = join(this.home, "temp");
    return spawn(join(APP, "node_modules", "electron", "dist", "electron.exe"), ["-r", HOOK, ...args], { stdio: "ignore", env: { ...process.env, TEMP: temp, TMP: temp, ROVE_TEST: "1", ROVE_HOME: this.home, ROVE_START: "", ROVE_ACCOUNT: c.origin, ROOT, PORT: this.port } });
  }
  async connect() {
    const { port } = this;
    let id = 0; const waiting = new Map();
    const open = async () => {
      let ws = null; this.ws?.close();
      for (let i = 0; i < 100 && !ws; i++) { await sleep(150); try { const [it] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (it) ws = new WebSocket(it.webSocketDebuggerUrl); } catch { /* not yet */ } }
      await new Promise((r) => { ws.onopen = r; });
      ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); };
      this.ws = ws;
    };
    await open();
    this.run = async (js) => {
      const r = await new Promise((done) => { const n = ++id; waiting.set(n, done); this.ws.send(JSON.stringify({ id: n, method: "Runtime.evaluate", params: { expression: `(async () => { await new Promise((r) => setImmediate(r)); const R = globalThis.__rove; ${js} })()`, awaitPromise: true, returnByValue: true } })); });
      if (r.error) { await open(); return null; } // come upon while it was still starting
      if (r.result?.exceptionDetails) throw new Error(`${this.name}: ${r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text}`);
      return r.result?.result?.value;
    };
    for (let i = 0; i < 80; i++) { if (await this.run("return !!(R && R.win && R.active && R.robin && R.overlay && !R.overlay.webContents.isLoading())") === true) break; await sleep(150); }
    await this.run(HAND);
    return this;
  }
  // the one that started itself anew is nobody's child
  async offAgain() {
    const t = Date.now(), { pid } = this, alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } }; this.pid = 0;
    await this.run("setTimeout(() => R.win.close(), 150)"); this.ws.close();
    while (alive() && Date.now() - t < 30000) await sleep(50);
    const done = !alive(); if (!done) process.kill(pid);
    return { ms: this.ended() - t, left: Date.now() - this.ended(), done };
  }
  // when Rove itself was done; its process goes later on a busy PC, up to seconds, as it always did
  ended() { try { return Number(readFileSync(join(this.home, "quit"), "utf8")); } catch { return NaN; } }
  // closed with its X; how long until it had ended. pull: the plug
  async off(pull) {
    const t = Date.now();
    if (this.pid) return this.offAgain();
    if (pull) this.child.kill(); else { await this.run("setTimeout(() => R.win.close(), 150)"); this.ws.close(); } // (a process does not end while an inspector is on it)
    const done = await Promise.race([this.gone.then(() => true), sleep(30000).then(() => false)]);
    if (!done) { this.child.kill(); await this.gone; }
    return { ms: this.ended() - t, left: Date.now() - this.ended(), done };
  }
}
const A = new Pc("home"), B = new Pc("school");
// signs in on the page the box leads to, and turns all three on
const JOIN = `const got = [await ACCOUNT(), await DO("signin")]; await UNTIL(() => R.active.url.startsWith(process.env.ROVE_ACCOUNT) && !R.active.loading);
  got.push(await PAGE().executeJavaScript("fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'ann', password: 'pw-ann' }) }).then((r) => r.status)"));
  await UNTIL(() => R.robin.state().live === "in"); await UNTIL(async () => /맞추기/.test(await TEXT(".pop.account"))); got.push(await DO("sync")); await SETTLED(); got.push(await DO("tabs")); got.push(await DO("visits")); got.push(await DO("vault"));
  await UNTIL(() => POP("!!document.querySelector('.pop.pass input[type=password]')")); await ONPOP("document.querySelector('.pop.pass input[type=password]')"); await TYPE(R.overlay.webContents, "${PW}"); await KEY(R.overlay.webContents, "Return"); await UNTIL(() => !R.robin.state().tabs.need && !R.robin.state().visits.need);
  await AWAY(); const s = R.robin.state(); return { got, on: s.on, tabs: s.tabs, visits: s.visits };`;
const joined = (g) => g.on && g.tabs.on && !g.tabs.need && g.visits.on && !g.visits.need;

try {
  await Promise.all([A.on(), B.on()]);
  // ---- the first evening at home
  { const mine = await B.run(`await GO("${SITE}/paper"); await KEY(PAGE(), "Ctrl+D"); await AWAY(); return R.bookmarks.map((b) => b.title);`);
    const a = await A.run(JOIN); const seen = await A.run(`const t = []; for (const p of ["/news", "/soup", "/secret"]) t.push(await GO("${SITE}" + p)); await GO("${SITE}/soup"); await KEY(PAGE(), "Ctrl+D"); await AWAY(); return { t, stars: R.bookmarks.map((b) => b.title) };`);
    const b = await B.run(JOIN); await sleep(3000); const stars = await B.run(`await FRONT(); await SETTLED(); return R.bookmarks.map((b) => b.title).sort();`);
    check("both signed in and all three on, by the box alone; the bookmarks of the two together", joined(a) && joined(b) && mine.length === 1 && stars.join() === ["된장국 끓이기", "보고서 양식"].sort().join(), { a, b, mine, seen, stars }); }

  // ---- home closed at once after the last page; school a moment later
  { const last = await A.run(`const t = await GO("${SITE}/last"); await KEY(PAGE(), "Ctrl+D"); return t;`); const off = await A.off();
    await sleep(500); const b = await B.run(`const star = await FRONTED(() => STARS().includes("${last}")), visit = await FRONTED(() => VISITS().includes("${last}")); return { ms: { star, visit }, stars: STARS(), history: await DRAWER("Ctrl+H"), tabs: await DRAWER("Ctrl+Shift+A", "나가기") };`);
    check("closed with X right after a page and its bookmark: the bookmark is at school", b.stars.includes(last), { off, ms: b.ms, stars: b.stars });
    check("… the tab that was open is found at school", b.tabs.includes(last), b.tabs);
    check("… the pages of the last minutes are in the history at school", b.history.includes(last) && b.history.includes("선물 고르기"), b.history);
    check("… and Rove was gone quickly", off.done && off.ms < 1500, off); }

  // ---- at school
  { const g = await B.run(`await AWAY(); PAGE().focus(); await KEY(PAGE(), "Ctrl+L"); await TYPE(R.win.webContents, "된장"); const rows = await UNTIL(async () => { const r = await POP("[...document.querySelectorAll('[data-i]')].map((x) => x.textContent.trim())"); return r.some((x) => x.includes("된장국")) && r; }); const k = (rows || []).findIndex((x) => x.includes("된장국")); for (let i = 0; i < k; i++) await KEY(R.win.webContents, "Down"); await KEY(R.win.webContents, "Return"); await UNTIL(() => /soup/.test(R.active.url) && !R.active.loading); return { rows, k, url: R.active.url };`);
    check("a page seen at home, typed for at school by its Korean title", /soup/.test(g.url), g);
    const t = await B.run(`await DRAWER("Ctrl+Shift+A", "나가기"); const n = R.tabs.length; await KEY(R.overlay.webContents, "Return"); await UNTIL(() => /last/.test(R.active.url)); return { url: R.active.url, more: R.tabs.length - n };`);
    check("the tab left open at home, opened with Enter", /last/.test(t.url), t);
    const d = await B.run(`await DRAWER("Ctrl+H"); const did = await ONPOP("[...document.querySelectorAll('.item')].find((x) => x.textContent.includes('선물'))?.querySelector('[data-forget]')"); await sleep(400); const left = await POP("[...document.querySelectorAll('.item b')].map((b) => b.textContent)"); await AWAY(); return { did, left };`);
    const x = await B.run(`await GO("${SITE}/map"); await KEY(PAGE(), "Ctrl+D"); await AWAY(); const b = R.bookmarks.find((x) => x.title === "보고서 양식"); await GO("${SITE}/paper"); await KEY(PAGE(), "Ctrl+D"); await sleep(300); const box = await POP("document.body.innerText.replace(/\\\\s+/g, ' ')"); return { box, stars: R.bookmarks.map((b) => b.title) };`);
    const off = await B.off(); await A.on();
    const a = await A.run(`await UNTIL(() => R.robin.state().live === "in"); const ms = await UNTIL(() => VISITS().includes("학교 가는 길") && STARS().includes("학교 가는 길"), 6000); const s = R.robin.state(); return { ms, need: [s.tabs.need, s.visits.need], stars: R.bookmarks.map((b) => b.title), history: await DRAWER("Ctrl+H"), tabs: await DRAWER("Ctrl+Shift+A", "보고서") };`);
    check("one page deleted at school, Rove closed at once: gone at home too, with the vault never opened there today", d.did === "ok" && !d.left.includes("선물 고르기") && !a.history.includes("선물 고르기") && !a.need.join(""), { d, history: a.history, need: a.need, off });
    check("home again: the bookmarks, the pages and the tabs of school", a.stars.includes("학교 가는 길") && a.history.includes("학교 가는 길") && a.tabs.includes("보고서 양식"), { x, a }); }

  // ---- the network gone, at home
  { await c.stop();
    const g = await A.run(`await GO("${SITE}/shoes"); await KEY(PAGE(), "Ctrl+D"); await AWAY(); await sleep(2600); const box = await ACCOUNT(); await sleep(800); return { box: await TEXT(".pop.account"), stars: R.bookmarks.length };`); const off = await A.off(); await A.on();
    const again = await A.run(`await sleep(1200); const box = await ACCOUNT(); await sleep(600); const t = await TEXT(".pop.account"); const others = await DRAWER("Ctrl+H"); await AWAY(); return { t, others };`);
    await c.start(); const back = await A.run(`await ACCOUNT(); const ok = await SETTLED(); await sleep(500); const t = await TEXT(".pop.account"); await AWAY(); return { ok, t };`);
    await B.on(); const b = await B.run(`await UNTIL(() => R.robin.state().live === "in"); await SETTLED(); await sleep(1500); return { stars: R.bookmarks.map((b) => b.title) };`);
    check("no network, closed and started again without it: said, and what is known of school still there", /연결이 안 돼요/.test(g.box) && off.done && off.ms < 4000 && /연결이 안 돼요/.test(again.t) && again.others.includes("학교 가는 길"), { g, off, again });
    check("the network back: told, and at school", back.ok && b.stars.includes("겨울 신발"), { back, b }); }

  // ---- the server there but silent; Rove closed, and started again at once by a link
  { const port = Number(new URL(c.origin).port); await c.stop(); const held = [], deaf = createNet((s) => { held.push(s); s.on("error", () => {}); }); await new Promise((r) => deaf.listen(port, "127.0.0.1", r));
    await A.run(`await GO("${SITE}/late"); await KEY(PAGE(), "Ctrl+D"); return 1;`); const off = await A.off(); await A.on();
    await A.run(`await GO("${SITE}/later"); await KEY(PAGE(), "Ctrl+D"); return 1;`); const t = Date.now(); await A.run("setTimeout(() => R.win.close(), 150)"); A.ws.close(); await sleep(700); const alive = A.child.exitCode === null, two = A.start(APP, at("/clicked"));
    await A.gone; const ms = A.ended() - t; await A.connect(); A.pid = await A.run("return process.pid"); const urls = await A.run(`return UNTIL(() => R.tabs.some((t) => t.url.endsWith("/clicked")) && R.tabs.map((t) => new URL(t.url).pathname))`);
    for (const s of held) s.destroy(); await new Promise((r) => deaf.close(r)); await c.start(); two.kill();
    const back = await A.run(`await ACCOUNT(); const ok = await SETTLED(); await AWAY(); return { ok, stars: STARS() };`);
    check("a server that does not answer: Rove ends all the same, in three seconds", off.done && off.ms > 2500 && off.ms < 3800, off);
    check("a link pressed while Rove ends: Rove comes up with it and with the tabs it had, and tells what is left", alive && ms < 2500 && urls?.join() === "/later,/clicked" && back.ok && back.stars.includes("/later"), { alive, ms, urls, back }); }

  // ---- the same bookmark on both, apart
  { await c.stop(); const same = `await GO("${SITE}/train"); await KEY(PAGE(), "Ctrl+D"); await AWAY(); return 1;`; await Promise.all([A.run(same), B.run(same)]); await c.start();
    const sync = `await ACCOUNT(); await SETTLED(); await AWAY(); return 1;`; await A.run(sync); await B.run(sync); await A.run(sync);
    const n = await Promise.all([A, B].map((p) => p.run(`return R.bookmarks.filter((b) => b.title === "기차 시간표").length;`)));
    check("the same page bookmarked on both without a network: one", n.join() === "1,1", n); }

  // ---- the login over
  { const g = await A.run(`const jar = (await R.session().cookies.get({})).filter((x) => /_session$/.test(x.name)); for (const x of jar) await R.session().cookies.remove("http://" + x.domain + "/", x.name); await UNTIL(() => R.robin.state().live === "out"); await GO("${SITE}/shoes"); R.robin.away(); await sleep(300); const mark = await BAR("document.getElementById('account').classList.contains('asks')"); const box = await ACCOUNT();
      const did = await DO("signin"); await UNTIL(() => R.active.url.startsWith(process.env.ROVE_ACCOUNT) && !R.active.loading); await PAGE().executeJavaScript("fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'ann', password: 'pw-ann' }) }).then((r) => r.status)");
      await UNTIL(() => R.robin.state().live === "in"); await SETTLED(); await sleep(900); const s = R.robin.state(); await AWAY(); return { mark, box, did, on: [s.on, s.tabs.on, s.visits.on], need: [s.tabs.need, s.visits.need] };`);
    check("the login over: marked, signed in again from the box, all three on as before", g.mark && /다시 로그인/.test(g.box) && g.did === "ok" && g.on.every(Boolean) && !g.need.join(""), g); }

  // ---- the plug pulled right after a bookmark
  { await B.run(`await GO("${SITE}/news"); await KEY(PAGE(), "Ctrl+D"); await sleep(1300); return 1;`); await B.off(true); await B.on(); const b = await B.run(`await UNTIL(() => R.robin.state().live === "in"); await SETTLED(); return R.bookmarks.map((b) => b.title);`);
    const a = await A.run(`await ACCOUNT(); await SETTLED(); await AWAY(); return R.bookmarks.map((b) => b.title);`);
    check("the plug pulled a second after a bookmark: there after the start, and at home", b.includes("아침 뉴스") && a.includes("아침 뉴스"), { b, a }); }

  // ---- everything deleted at night, closed at once
  { const g = await A.run(`await DRAWER("Ctrl+H"); const did = [await ONPOP("document.querySelector('[data-all]')")]; const ask = await TEXT("footer"); did.push(await ONPOP("document.querySelector('[data-yes]')")); return { did, ask, left: R.history.length };`); const off = await A.off();
    const b = await B.run(`const ms = await FRONTED(() => !R.history.length); return { ms, own: R.history.length, seen: await DRAWER("Ctrl+H") };`);
    check("the whole history deleted at home, Rove closed at once: gone at school", /모든 기기/.test(g.ask) && !g.left && !b.own && !b.seen.length, { g, off, b }); }

  // ---- signed out, the server silent, and Rove closed at once
  { const port = Number(new URL(c.origin).port), held = []; await c.stop(); const deaf = createNet((s) => { held.push(s); s.on("error", () => {}); }); await new Promise((r) => deaf.listen(port, "127.0.0.1", r));
    const LOGINS = `(await R.session().cookies.get({})).filter((x) => /_session$/.test(x.name)).length`;
    const g = await B.run(`const had = ${LOGINS}; await AWAY(); await ACCOUNT(); const did = [await DO("leave"), await DO("leave-keep")]; const box = await TEXT(".pop.account"); return { had, did, box, now: ${LOGINS} };`);
    const off = await B.off(); for (const s of held) s.destroy(); await new Promise((r) => deaf.close(r)); await c.start(); await B.on(); const b = await B.run(`await sleep(3500); const s = R.robin.state(); return { logins: ${LOGINS}, live: s.live, user: s.user };`);
    check("signed out with a silent server and Rove closed at once: signed out at the next start too", g.had > 0 && off.done && b.logins === 0 && b.live === "out", { g, off, b }); }
} catch (e) { check("the day went on to its end", false, e.message.slice(0, 600)); } finally {
  for (const p of [A, B]) { if (p.pid) try { process.kill(p.pid); } catch { /* gone */ } if (p.child?.exitCode === null && !p.child.killed) { p.child.kill(); await p.gone; } }
  if (!c.server.listening) await c.start(); await c.end().catch(() => {}); site.closeAllConnections(); site.close(); await sleep(500);
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { console.log(`프로필을 못 지웠어요: ${dir}`); }
}
process.exit(failed ? 1 : 0);
