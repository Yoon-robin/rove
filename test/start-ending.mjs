// node test/start-ending.mjs: a second start (a link in another program) that comes while Rove ends is not lost: between X and
// the window being gone, once the end has begun, at its very last moment, or twice, its address opens in a Rove started anew.
// With a private window left open it opens in a normal window of that same Rove. A server on 127.0.0.1, no network. ok or FAIL.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const APP = join(dirname(fileURLToPath(import.meta.url)), ".."), EXE = join(APP, "node_modules", "electron", "dist", "electron.exe"), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const seen = [], site = createServer((q, s) => { seen.push(q.url); s.writeHead(200, { "content-type": "text/html" }); s.end(`<title>${q.url}</title>`); });
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const A = `http://127.0.0.1:${site.address().port}`, second = (path) => `app.emit("second-instance", {}, [process.execPath, ${JSON.stringify(A)} + "${path}"])`;
const WHEN = { // what the first Rove does once it is up; the event is what Chromium gives for a second start
  closing: `R.win.once("close", () => setImmediate(() => { ${second("/closing")}; })); R.win.close();`,
  quitting: `app.once("before-quit", (e) => { e.preventDefault(); ${second("/quitting")}; setTimeout(() => app.quit(), 300); }); app.quit();`, // for a new version, held up a moment (a password is taken off the clipboard first) with its windows still there
  begun: `app.once("before-quit", () => setImmediate(() => ${second("/begun")})); R.win.close();`,
  last: `app.once("will-quit", () => ${second("/last")}); R.win.close();`,
  twice: `R.win.once("close", () => setImmediate(() => { ${second("/twice-a")}; ${second("/twice-b")}; })); R.win.close();`,
  private: `const w = R.win, p = R.createWindow({ priv: true }); setTimeout(() => { w.once("close", () => setImmediate(() => { ${second("/private")}; })); w.close(); setTimeout(() => say("private " + JSON.stringify(R.windows.map((x) => [!!x.private, x.tabs.filter((t) => t.url?.includes("127.0.0.1")).length]))), 1500); }, 900);`,
};
const run = async (name) => {
  const home = mkdtempSync(join(tmpdir(), "rove-ending-")), hook = join(home, "hook.cjs"), log = join(home, "log"), read = () => (existsSync(log) ? readFileSync(log, "utf8") : "");
  writeFileSync(join(home, "settings.json"), JSON.stringify({ welcomed: true, start: "home" }));
  writeFileSync(hook, `const { app } = require("electron"), fs = require("node:fs"), HOME = ${JSON.stringify(home)}, say = (t) => fs.appendFileSync(${JSON.stringify(log)}, t + "\\n"); if (app) { say("up " + process.pid);
    setInterval(() => { if (fs.existsSync(HOME + "/die")) process.exit(); }, 50); // the one started anew is nobody's child here
    const t = setInterval(() => { const R = globalThis.__rove; if (!R?.active || !R.overlay || R.overlay.webContents.isLoading()) return; clearInterval(t); if (fs.existsSync(HOME + "/done")) return; fs.writeFileSync(HOME + "/done", ""); ${WHEN[name]} }, 50); }`);
  spawn(EXE, ["-r", hook, APP], { stdio: "ignore", env: { ...process.env, ROVE_TEST: "1", ROVE_HOME: home, ROVE_START: "" } });
  const want = name === "twice" ? ["/twice-a", "/twice-b"] : [`/${name}`];
  for (let i = 0; i < 400 && !(want.every((u) => seen.includes(u)) && (name !== "private" || /private/.test(read()))); i++) await sleep(50);
  await sleep(500); const windows = /^private (.*)$/m.exec(read())?.[1], ups = read().split("\n").filter((l) => l.startsWith("up")).length, opened = want.map((u) => seen.filter((x) => x === u).length);
  writeFileSync(join(home, "die"), ""); await sleep(600);
  try { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* still held */ }
  return { opened, ups, ...(windows && { windows: JSON.parse(windows) }) };
};
const got = Object.fromEntries(await Promise.all(Object.keys(WHEN).map(async (name) => [name, await run(name)])));
const check = (name, ok, g) => console.log(`${ok ? "ok   " : "FAIL "}${name}: ${JSON.stringify(g)}`);
check("X pressed, the window not gone yet: it opens in a Rove started anew", got.closing.opened[0] === 1 && got.closing.ups === 2, got.closing);
check("told to quit (다시 켜서 새 버전으로), its window still there: the same", got.quitting.opened[0] === 1 && got.quitting.ups === 2, got.quitting);
check("the end has begun: the same", got.begun.opened[0] === 1 && got.begun.ups === 2, got.begun);
check("at its very last moment: the same", got.last.opened[0] === 1 && got.last.ups === 2, got.last);
check("two of them: both open", got.twice.opened.join() === "1,1", got.twice);
check("a private window stays: it opens in this Rove", got.private.opened[0] === 1 && got.private.ups === 1 && JSON.stringify(got.private.windows) === "[[true,0],[false,1]]", got.private);
site.closeAllConnections(); site.close(); process.exit(0);
