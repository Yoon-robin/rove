// node test/start-again.mjs: Rove started again while it runs, or before it has read main.cjs (which is
// what hears of it): one Rove, the address opens in it, and the second neither reads nor writes its files.
// And start.cjs stays small: what is read before Chromium starts holds up the first picture. No network. ok or FAIL a line.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), ".."), APP = process.env.ROVE_ARG || ROOT, EXE = process.env.ROVE_EXE || join(ROOT, "node_modules", "electron", "dist", "electron.exe"), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHECK = (name, ok, got) => { console.log((ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got)); if (!ok) process.exitCode = 1; };
const site = createServer((q, s) => { s.writeHead(200, { "content-type": "text/html" }); s.end(`<title>${q.url.slice(1)}</title>`); });
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const A = `http://127.0.0.1:${site.address().port}`, port = 9300 + (site.address().port % 600);
const until = async (f, ms = 20e3) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; } return null; };
const start = (home, extra, ...args) => { const c = spawn(EXE, args, { stdio: "ignore", env: { ...process.env, ROVE_TEST: "1", ROVE_HOME: home, ROVE_START: `${A}/first`, ...extra } }); c.gone = new Promise((r) => c.once("exit", r)); return c; };
// read before the app: when start.cjs is done and waits for "ready", note what of the app has been read, and hold it
// there until the second one asks to come in (the same hook, in the second: it has come to the lock)
const HOLD = `const { app } = require("electron"), { existsSync, writeFileSync } = require("node:fs"), path = require("node:path"), at = (n) => path.join(process.env.ROVE_HOME, n), log = (globalThis.__again = { ready: [] });
const ask = app.requestSingleInstanceLock.bind(app); if (process.env.ROVE_SECOND) app.requestSingleInstanceLock = () => { writeFileSync(at("came"), ""); return ask(); };
const read = () => Object.keys(require("node:module")._cache).filter((f) => f.startsWith(process.env.ROVE_APP) && !f.endsWith(".json")).map((f) => path.basename(f));
app.on("newListener", function heard(name) { if (name !== "ready" || !read().length) return; app.off("newListener", heard);
  app.prependOnceListener("ready", () => { log.read = read(); }); log.before = !app.isReady();
  app.prependListener("second-instance", () => log.ready.push(app.isReady()));
  writeFileSync(at("held"), ""); for (const end = Date.now() + 15000; Date.now() < end && !existsSync(at("go")); ) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); });`;

for (const early of [true, false]) {
  const home = mkdtempSync(join(tmpdir(), "rove-again-")), hook = join(home, "hold.cjs"), settings = join(home, "settings.json"); writeFileSync(hook, HOLD); process.env.ROVE_APP = APP;
  if (!early) writeFileSync(join(home, "go"), "");
  const one = start(home, {}, `--inspect=${port}`, "-r", hook, APP);
  let ws, id = 0, held = true; const waiting = new Map();
  const connect = () => until(async () => { const [t] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; }); ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); }; return true; });
  const run = async (js) => { const r = await new Promise((r, no) => { setTimeout(no, 10e3, new Error("답이 없음")).unref(); waiting.set(++id, r); ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression: `(async () => { await new Promise((r) => setImmediate(r)); const R = globalThis.__rove; ${js} })()`, awaitPromise: true, returnByValue: true } })); }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
  if (early) held = await until(() => existsSync(join(home, "held")));
  else { await connect(); await until(() => run("return !!R?.active && !R.active.view.webContents.isLoading()")); await sleep(1500); writeFileSync(settings, "{ not whole"); }
  const two = start(home, { ROVE_SECOND: "1" }, "-r", hook, APP, `${A}/second`);
  if (early) { held &&= await until(() => existsSync(join(home, "came"))) && !existsSync(join(home, "go")); await sleep(300); writeFileSync(join(home, "go"), ""); }
  const left = await Promise.race([two.gone.then(() => true), sleep(15e3)]);
  if (early) await connect();
  const urls = await until(async () => { const u = await run("return R?.tabs?.map((t) => t.url)"); return u?.some((x) => x.endsWith("/second")) && u; }, 8000);
  const log = await run("return globalThis.__again"), got = { left: !!left, tabs: urls?.map((u) => u.replace(A, "")), log };
  CHECK(`started again ${early ? "before main.cjs is read" : "while it runs"}: one Rove, the address opens in it`, held && got.left && got.tabs?.join() === "/first,/second", { held, ...got });
  if (early) CHECK("before Chromium starts only start.cjs and the files' reader are read", log.before && log.read?.join() === "start.cjs,files.cjs", log);
  else { const kept = existsSync(settings) && readFileSync(settings, "utf8"), aside = existsSync(settings + ".broken"); CHECK("the second one leaves the files alone", kept === "{ not whole" && !aside, { kept, aside }); }
  await run("setTimeout(() => R.win.close(), 0)").catch(() => {}); await Promise.race([one.gone, sleep(4000)]); ws?.close(); one.kill(); two.kill(); await sleep(400);
  try { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { console.log(`프로필을 못 지웠어요: ${home}`); }
}
site.close(); process.exit();
