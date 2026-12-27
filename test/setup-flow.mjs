// node test/setup-flow.mjs: the setup window's whole way, on a made-up release from this PC into a
// folder of its own: it installs, installs over itself, refuses a changed zip, a wrong signature
// and a stop half-way, and removes. Built with a key and an address of its own, off the screen, and
// never near the installed Rove (--home leaves Windows' lists alone, --links-to the real shortcuts,
// and it opens nothing). Each line prints ok or FAIL.
import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const build = require("../setup/build.cjs"), { signed } = require("../update.cjs");
const dir = mkdtempSync(join(tmpdir(), "rove-setup-flow-")), home = join(dir, "Rove"), links = join(dir, "links");
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const say = (name, ok, got) => { if (!ok) process.exitCode = 1; console.log(`${ok ? "ok   " : "FAIL "}${name}${ok ? "" : ": " + JSON.stringify(got)}`); };

// a release: a zip with a Rove.exe that is only words, and its latest.json
const release = (version, more = 0) => {
  const from = join(dir, version); mkdirSync(join(from, "resources"), { recursive: true });
  writeFileSync(join(from, "Rove.exe"), "not a program " + version); writeFileSync(join(from, "resources", "app.asar"), Buffer.alloc(3e6, version));
  for (let i = 0; i < more; i++) writeFileSync(join(from, "resources", `${i}.txt`), "x");
  const file = `Rove-${version}-win-x64.zip`;
  execFileSync(join(process.env.SystemRoot, "System32", "tar.exe"), ["-a", "-cf", join(dir, file), "-C", from, "Rove.exe", "resources"]);
  const zip = readFileSync(join(dir, file)), latest = { version, build: 1, file, sha256: createHash("sha256").update(zip).digest("hex"), size: zip.length };
  return { zip, latest: { ...latest, sig: sign(null, Buffer.from(signed(latest)), privateKey).toString("base64") } };
};
let now, broken = false, silent = false; // the zip stops half-way: cut off, or with nothing said
const site = createServer((q, s) => {
  if (q.url === "/latest.json") return s.end(JSON.stringify(now.latest));
  s.setHeader("content-length", now.zip.length);
  if (!broken && !silent) return s.end(now.zip);
  s.write(now.zip.subarray(0, now.zip.length >> 1), () => { if (!silent) setTimeout(() => s.destroy(), 200); });
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
let exe = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let child = null;
const run = (...args) => new Promise((done) => {
  const p = spawn(exe, ["--home", home, "--links-to", links, "--go", ...args], { stdio: "ignore" });
  child = p;
  const late = setTimeout(() => { p.kill(); done("60초 넘게 안 끝남"); }, 60e3);
  p.once("exit", (code) => { clearTimeout(late); done(code); });
});
const has = () => (existsSync(home) ? readdirSync(home).sort() : []);
const running = () => { try { return readFileSync(join(home, "current", "Rove.exe"), "utf8").slice(14); } catch { return null; } };
try {
  exe = build(join(dir, "exe"), [publicKey.export({ type: "spki", format: "der" }).toString("base64")], `http://127.0.0.1:${site.address().port}/`);
  now = release("9.9.1-test");
  let code = await run("--no-open"), got = { code, has: has(), running: running(), links: [existsSync(join(links, "Desktop", "Rove.lnk")), existsSync(join(links, "Programs", "Rove.lnk"))] };
  say("installs: the version, current and both shortcuts, nothing half-done left", code === 0 && got.has.join() === "app-9.9.1-test,current" && got.running === "9.9.1-test" && got.links.every(Boolean), got);

  now = release("9.9.2-test"); code = await run("--no-open"); got = { code, running: running() };
  say("a newer one over it: current goes to that", code === 0 && got.running === "9.9.2-test", got);
  code = await run("--no-open"); got = { code, running: running() };
  say("the same one again: nothing to get, still well", code === 0 && got.running === "9.9.2-test", got);

  const kept = async (name) => { code = await run("--no-open"); got = { code, has: has(), running: running() }; say(`${name}: refused, the one there stays`, code === 1 && got.running === "9.9.2-test" && got.has.join() === "app-9.9.1-test,app-9.9.2-test,current", got); };
  now = release("9.9.3-test"); now.zip = Buffer.from(now.zip); now.zip[now.zip.length >> 1] ^= 1;
  await kept("a changed zip");
  now = release("9.9.4-test"); now.latest = { ...now.latest, size: now.latest.size + 1 };
  await kept("a latest.json changed after it was signed");
  now = release("9.9.5-test"); broken = true; await kept("a download cut half-way"); broken = false;

  // closed (as × and Alt+F4 do) while it waits: it stops, nothing of it stays
  const closed = async (name, when) => {
    const t0 = Date.now(), ends = run("--no-open");
    while (!has().some(when) && Date.now() - t0 < 20e3) await sleep(5);
    const seen = has().some(when), at = Date.now(); execFileSync("taskkill", ["/PID", String(child.pid)], { stdio: "ignore" });
    await ends; got = { seen, ms: Date.now() - at, has: has(), running: running() };
    say(`${name}: closes at once, the one there stays`, seen && got.ms < 5000 && got.running === "9.9.2-test" && got.has.join() === "app-9.9.1-test,app-9.9.2-test,current", got);
  };
  now = release("9.9.6-test"); silent = true; await closed("closed while a silent server is waited for", (n) => n.endsWith(".zip.part")); silent = false;
  now = release("9.9.7-test", 6000); await closed("closed while it unpacks", (n) => n.endsWith(".tmp"));

  mkdirSync(join(home, "profile")); writeFileSync(join(home, "profile", "History"), "keep");
  code = await run("--uninstall"); got = { code, has: has(), history: readFileSync(join(home, "profile", "History"), "utf8"), links: [...readdirSync(join(links, "Desktop")), ...readdirSync(join(links, "Programs"))] };
  say("removes: the versions and shortcuts go, the person's own things stay", code === 0 && got.has.join() === "profile" && got.history === "keep" && !got.links.length, got);
  code = await run("--uninstall"); got = { code, has: has() };
  say("nothing to remove: says so, touches nothing", code === 1 && got.has.join() === "profile", got);
} finally {
  site.closeAllConnections(); site.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
