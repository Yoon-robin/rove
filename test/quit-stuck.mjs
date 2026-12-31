// node test/quit-stuck.mjs: what is told to the account when Rove ends never comes to an end (Windows gives no answer about
// the cookies): the window is gone at once, and Rove itself a few seconds later, not left running unseen. Nothing hung: it
// ends at once. No network, no inspector (a process does not end while one is on it). Prints ok or FAIL.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "rove-stuck-"));
const HOOK = join(dir, "hook.cjs");
writeFileSync(HOOK, `const { app } = require("electron"); if (app) { const t = setInterval(() => { const R = globalThis.__rove; if (!R?.win || !R.active || !R.robin || !R.overlay) return; clearInterval(t);
  app.once("quit", () => process.stdout.write("ended\\n"));
  if (process.env.STUCK) R.robin.ending = () => new Promise(() => {}); setTimeout(() => { process.stdout.write("closed\\n"); R.win.close(); }, 1000); }, 100); }`);
async function ends(stuck) {
  const home = mkdtempSync(join(dir, "r-"));
  writeFileSync(join(home, "settings.json"), JSON.stringify({ welcomed: true }));
  const child = spawn(join(APP, "node_modules", "electron", "dist", "electron.exe"), ["-r", HOOK, APP], { stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, TEMP: home, TMP: home, ROVE_TEST: "1", ROVE_HOME: home, ROVE_START: "", ROVE_ACCOUNT: "http://127.0.0.1:9", ...(stuck && { STUCK: "1" }) } });
  let at = 0;
  // (its own end; Windows takes the process away 0.1 to 14 s after that, as it always did on a busy PC)
  const ended = new Promise((r) => child.stdout.on("data", (d) => { if (/closed/.test(d)) at = Date.now(); if (/ended/.test(d)) r(Date.now()); }));
  const end = await Promise.race([ended, new Promise((r) => setTimeout(r, 20000))]);
  const gone = new Promise((r) => (child.exitCode === null ? child.once("exit", r) : r()));
  child.kill(); await gone;
  return { done: !!end && at > 0, ms: (end || Date.now()) - at };
}
const [stuck, well] = await Promise.all([ends(true), ends(false)]);
console.log(`${stuck.done && stuck.ms < 6000 ? "ok   " : "FAIL "} the account never answers while Rove ends: it ends all the same: ${JSON.stringify(stuck)}`);
console.log(`${well.done && well.ms < stuck.ms ? "ok   " : "FAIL "} and at once when nothing is in the way: ${JSON.stringify(well)}`);
try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* still held */ }
