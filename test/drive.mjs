// node test/drive.mjs <steps.mjs>: starts Rove hidden (ROVE_TEST) with its
// own profile, runs each step's JS in the main process (globalThis.__rove)
// and prints what it returns. Steps: [{ js, wait }] ; `js` may be async.
// A test that needs a profile already lived in also exports before(home, runOnce): it runs ahead of the
// start; runOnce(ms) starts Rove there for that long (an extension's worker is registered in the first start).
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, "..");
// one that needs the real keyboard focus exports env = { ROVE_TEST_FOCUS: "1" } (all.mjs --focus)
const { default: steps, before, env: more } = await import(pathToFileURL(process.argv[2]).href);
const home = mkdtempSync(join(tmpdir(), "rove-test-"));
// a port that is free: tests run side by side, and two on one random port talked to the same Rove
const port = await new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port: p } = s.address(); s.close(() => r(p)); }); });
// ROVE_EXE: the packaged Rove.exe instead of the repository's Electron
// ROVE_ARG: one more switch for Electron (spell-offline.mjs: --log-net-log=…)
const extra = process.env.ROVE_ARG ? [process.env.ROVE_ARG] : [];
const exe = process.env.ROVE_EXE || join(APP, "node_modules", "electron", "dist", "electron.exe");
// (what a test writes to %TEMP% inside Rove goes with the profile)
const temp = join(home, "temp"); mkdirSync(temp);
const env = { ...process.env, TEMP: temp, TMP: temp, ROVE_TEST: "1", ROVE_HOME: home, ROVE_START: process.env.ROVE_START || "", ...more };
await before?.(home, async (ms) => {
  const c = spawn(exe, process.env.ROVE_EXE ? extra : [...extra, APP], { env, stdio: "ignore" }), gone = new Promise((r) => c.once("exit", r));
  await new Promise((r) => setTimeout(r, ms)); c.kill(); await gone;
});
const child = spawn(exe, process.env.ROVE_EXE ? [`--inspect=${port}`, ...extra] : [`--inspect=${port}`, ...extra, APP], { env, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
child.stdout.on("data", (b) => (log += b));
child.stderr.on("data", (b) => (log += b));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws = null;
for (let i = 0; i < 100 && !ws; i++) {
  await sleep(200);
  try { const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (list[0]) ws = new WebSocket(list[0].webSocketDebuggerUrl); } catch { /* not yet */ }
}
if (!ws) { console.log("no inspector\n" + log); child.kill(); process.exit(1); }
await new Promise((r) => (ws.onopen = r));
let id = 0;
const waiting = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); };
const call = (method, params) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
// a debugger's evaluate can run in the middle of the app's own JavaScript (Node asks V8 for an interrupt):
// a tab closed that way takes itself out of a list the app is walking. Its own task (setImmediate) cannot.
const run = async (js) => {
  const r = await call("Runtime.evaluate", { expression: `(async () => { await new Promise((r) => setImmediate(r)); const R = globalThis.__rove; ${js} })()`, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) return "ERR " + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  return r.result?.result?.value;
};
for (let i = 0; i < 60; i++) { if (await run("return !!(R && R.win && R.active && !R.overlay.webContents.isLoading())") === true) break; await sleep(250); }
// an error in Rove's own screens fails the test, whatever it looked at: half of a screen not drawn is easy to miss
await run(`const { app, webContents } = process.mainModule.require("electron"); globalThis.__wrong = new Set();
  const listen = (wc) => wc.on("console-message", (e) => { if (e.level === "error" && /^Uncaught/.test(e.message) && /[\\\\/](ui[\\\\/][^\\\\/]*|preload\\.cjs)$/.test(e.sourceId || "")) __wrong.add(e.message + " (" + e.sourceId.split(/[\\\\/]/).pop() + ":" + e.lineNumber + ")"); });
  app.on("web-contents-created", (_e, wc) => listen(wc)); webContents.getAllWebContents().forEach(listen);`);
// a window an extension's button opens would come up on the real screen and take the keyboard from whoever is at
// the PC, and shuts the moment they press elsewhere (or another test's comes up): here it is there unseen instead
if (!env.ROVE_TEST_FOCUS) await run(`const { app } = process.mainModule.require("electron");
  app.on("browser-window-created", (_e, w) => { if (!w.getParentWindow() || w.isMovable()) return; // (a page's own small window can be moved)
    w.setFocusable(false); w.setOpacity(0); w.show = () => w.showInactive(); });`);
for (const s of steps) {
  if (s.wait) await sleep(s.wait);
  if (s.js) { const v = await run(s.js); if (v !== undefined) console.log(typeof v === "string" ? v : JSON.stringify(v)); }
}
for (const w of (await run("return [...__wrong]")) || []) console.log("FAIL 화면에서 난 오류: " + w);
await run("R.win.close()");
await sleep(800);
// the profile goes once Rove is gone: its helper processes hold files a moment after the kill
// (deleting at once left a %TEMP%\rove-test-* behind on every run)
const gone = child.exitCode !== null ? Promise.resolve() : new Promise((r) => child.once("exit", r));
child.kill();
await Promise.race([gone, sleep(5000)]);
if (process.env.ROVE_LOG) console.log(log);
try { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { console.log(`프로필을 못 지웠어요: ${home}`); }
