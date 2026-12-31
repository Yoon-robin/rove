// node test/download-after-quit.mjs: Rove is closed while files are still coming down. What came of them stays, and at the
// next start 이어 받기 goes on from there (the server is asked for the rest only), ending in the file as it is under its own
// name. One the server has changed since comes whole; one whose part is gone, or that the server says nothing of to know it
// by, is got again. A program only once it was said yes to; nothing of a private window stays. Four starts of Rove on one
// profile, closed with its window; a server on 127.0.0.1 for each file, no network. Each line prints ok or FAIL.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const APP = join(dirname(fileURLToPath(import.meta.url)), ".."), SIZE = 12 * 2 ** 20;
const home = mkdtempSync(join(tmpdir(), "rove-rest-")), dir = join(home, "downloads"), HOOK = join(home, "hook.cjs");
const bodies = { a: randomBytes(SIZE), b: randomBytes(SIZE) };
const strong = (v) => ({ etag: `"${v}"` });
const files = {
  "plain.bin": strong, "paused.bin": strong, "changed.bin": strong, "part-gone.bin": strong, "taken.bin": strong, "yes.exe": strong, "unasked.exe": strong, "private.bin": strong, "twice.bin": strong, "away.bin": strong,
  "dated.bin": () => ({ "last-modified": "Wed, 30 Dec 2026 00:00:00 GMT" }), "weak.bin": (v) => ({ etag: `W/"${v}"` }), "unknown.bin": () => ({}), "endless.bin": strong, // how long it is, it does not say
};
const asked = {}, now = {}, urls = {}, servers = [];
for (const [name, says] of Object.entries(files)) {
  asked[name] = []; now[name] = "a";
  const srv = createServer((q, s) => {
    const v = now[name], body = bodies[v], m = /bytes=(\d+)-/.exec(q.headers.range || ""), head = says(v), same = !q.headers["if-range"] || q.headers["if-range"] === (head.etag || head["last-modified"]);
    let from = m && same ? +m[1] : 0; asked[name].push(from);
    s.writeHead(from ? 206 : 200, { "content-type": "application/octet-stream", ...(name !== "endless.bin" && { "content-length": SIZE - from }), "accept-ranges": "bytes", ...head, ...(from && { "content-range": `bytes ${from}-${SIZE - 1}/${SIZE}` }) });
    const t = setInterval(() => { if (s.writableNeedDrain) return; const to = Math.min(SIZE, from + 2 ** 17); s.write(body.subarray(from, to)); from = to; if (from >= SIZE) { clearInterval(t); s.end(); } }, 50); // 2.5 MB a second
    s.on("close", () => clearInterval(t));
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r)); servers.push(srv); urls[name] = `http://127.0.0.1:${srv.address().port}/${name}`;
}
writeFileSync(join(home, "settings.json"), JSON.stringify({ welcomed: true }));
writeFileSync(HOOK, `const { app } = require("electron"); if (app) { const t = setInterval(() => { const R = globalThis.__rove; if (!R?.win || !R.active || !R.overlay || R.overlay.webContents.isLoading()) return; clearInterval(t);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), one = (n) => R.downloads.find((d) => d.name === n), say = (o) => process.stdout.write("GOT " + JSON.stringify(o) + "\\n");
  const row = (n, then = "") => R.overlay.webContents.executeJavaScript("(() => { const r = [...document.querySelectorAll('.drawer .item[data-dl]')].find((e) => e.querySelector('b').textContent === " + JSON.stringify(n) + "); if (!r) return null; const b = r.querySelector('[data-retry]'); " + then + " return { line: r.querySelector('small').textContent, button: b?.getAttribute('aria-label') }; })()");
  app.once("quit", () => process.stdout.write("ENDED\\n"));
  (async () => { ${"$"}{process.env.STEP}; })().catch((e) => say({ error: e.stack })).finally(() => R.win.close()); }, 100); }`.replace("${process.env.STEP}; ", "await eval('(async () => {' + process.env.STEP + '})()'); "));
async function rove(STEP) {
  const child = spawn(join(APP, "node_modules", "electron", "dist", "electron.exe"), ["-r", HOOK, APP], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, TEMP: home, TMP: home, ROVE_TEST: "1", ROVE_HOME: home, ROVE_START: "", STEP } });
  let out = ""; child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d));
  for (let i = 0; i < 900 && !/ENDED/.test(out); i++) await new Promise((r) => setTimeout(r, 50));
  const gone = new Promise((r) => (child.exitCode === null ? child.once("exit", r) : r()));
  const slow = setTimeout(() => { console.log("it did not end by itself"); child.kill(); }, 5000); await gone; clearTimeout(slow); // Chromium clears up at its very end
  const got = /GOT (.*)/.exec(out)?.[1]; if (!got) console.log(out.slice(-1500));
  return JSON.parse(got || "{}");
}
const check = (name, ok, got) => console.log(`${ok ? "ok   " : "FAIL "}${name}: ${JSON.stringify(got) ?? ""}`);
const names = Object.keys(files), mine = names.filter((n) => n !== "private.bin");
const first = await rove(`
  for (const [n, u] of Object.entries(${JSON.stringify(urls)})) if (n !== "private.bin") R.active.view.webContents.downloadURL(u);
  for (let i = 0; i < 100 && R.downloads.length < ${mine.length}; i++) await sleep(20);
  R.answer(R.asks.find((a) => a.d === one("yes.exe")).id, true);
  const own = R.win, p = R.createWindow({ priv: true }); await sleep(900); p.active.view.webContents.downloadURL(${JSON.stringify(urls["private.bin"])});
  await sleep(500); one("paused.bin").item.pause(); await sleep(300);
  say({ got: Object.fromEntries(R.downloads.map((d) => [d.name, d.item.getReceivedBytes()])) });
  for (const x of [...R.windows]) if (x.win !== own) x.win.close(); await sleep(200); if (R.win !== own) own.close();`);
if (process.env.SAY) console.log(first, readFileSync(join(home, "rove.log"), "utf8").slice(-600), readFileSync(join(home, "downloads.json"), "utf8").slice(0, 700));
const list = () => readdirSync(dir).sort(), kept = JSON.parse(readFileSync(join(home, "downloads.json"), "utf8")), held = existsSync(join(home, "held")) ? readdirSync(join(home, "held")) : [];
const rest = (n) => kept.find((d) => d.name === n)?.rest;
const between = { downloads: list(), held, rests: kept.filter((d) => d.rest).map((d) => d.name).sort() };
check("closed while they come: what came of each stays, not of an unasked program nor a private window", JSON.stringify(between.rests) === JSON.stringify(mine.filter((n) => !["unasked.exe", "unknown.bin", "weak.bin", "endless.bin"].includes(n)).sort())
  && held.length === 1 && !kept.some((d) => d.name === "private.bin") && between.downloads.every((f) => /^Unconfirmed \d+-[0-9a-f]{8}\.rovepart$/.test(f)), between);
now["changed.bin"] = "b"; unlinkSync(rest("part-gone.bin").path); writeFileSync(join(dir, "taken.bin"), "another one");
const away = rest("away.bin").path, aside = join(home, "aside"), others = join(dir, "Unconfirmed 3-0badcafe.rovepart"); renameSync(away, aside); writeFileSync(others, "another Rove's"); // its drive is out for now
const second = await rove(`
  R.showOverlay({ kind: "drawer", panel: "downloads" }); await sleep(900);
  const rows = {}; for (const n of ${JSON.stringify(mine)}) rows[n] = await row(n);
  for (const n of ${JSON.stringify(mine.filter((n) => n !== "away.bin"))}) await row(n, "if (b) { b.click(); b.click(); }");
  await sleep(700); const going = await row("plain.bin"), many = R.downloads.length; const x = R.asks.find((a) => a.d?.name === "unasked.exe"); if (x) R.answer(x.id, false);
  const still = () => R.downloads.filter((d) => d.state === "progressing" && d.name !== "twice.bin").length;
  one("twice.bin").item.pause(); for (let i = 0; i < 400 && still(); i++) await sleep(50); await sleep(300);
  say({ rows, going, many, states: Object.fromEntries(R.downloads.map((d) => [d.name, d.state])) });`);
const at = (n) => rest(n)?.offset, same = (file, v = "a") => existsSync(join(dir, file)) && readFileSync(join(dir, file)).equals(bodies[v]);
const good = ["plain.bin", "paused.bin", "dated.bin", "yes.exe"].map((n) => ({ n, from: at(n), asked: asked[n], same: same(n), row: second.rows?.[n] }));
check("이어 받기 at the next start: only the rest is asked for, the file is as it is", good.every((g) => g.from > 0 && g.asked.length === 2 && g.asked[1] === g.from && g.same && g.row.button === "이어 받기" && /^멈춤 · .+ \/ 12\.0 MB$/.test(g.row.line)), good);
check("pressed twice: once; and it moves in its row as any other", second.many === mine.length && /[KM]B\/초/.test(second.going?.line || ""), { many: second.many, going: second.going });
check("changed on the server since: the new one, whole", same("changed.bin", "b"), { asked: asked["changed.bin"] });
check("its part is gone: 다시 받기, from the start", second.rows?.["part-gone.bin"].button === "다시 받기" && same("part-gone.bin") && asked["part-gone.bin"].at(-1) === 0, { row: second.rows?.["part-gone.bin"], asked: asked["part-gone.bin"] });
check("the server says nothing to know it by, or not how long it is: 다시 받기, from the start", ["weak.bin", "unknown.bin", "endless.bin"].every((n) => second.rows?.[n].button === "다시 받기" && same(n) && asked[n].at(-1) === 0), { weak: asked["weak.bin"], unknown: asked["unknown.bin"], endless: [asked["endless.bin"], same("endless.bin"), second.states?.["endless.bin"]], rows: [second.rows?.["weak.bin"], second.rows?.["unknown.bin"]] });
check("its name was taken meanwhile: (1), the other left as it was", same("taken (1).bin") && readFileSync(join(dir, "taken.bin"), "utf8") === "another one", list());
const again = (then) => rove(`let got; R.showOverlay({ kind: "drawer", panel: "downloads" }); await sleep(900); await row("twice.bin", "b?.click();"); await sleep(600); if (one("twice.bin").item && ${!!then.startsWith("got")}) one("twice.bin").item.pause(); ${then} await sleep(300); say({ got, state: one("twice.bin").state });`);
renameSync(aside, away);
const back = await again("got = await row('away.bin', 'b?.click();'); for (let i = 0; i < 300 && one('away.bin').state !== 'completed'; i++) await sleep(50);"); await again(`for (let i = 0; i < 300 && one("twice.bin").state !== "completed"; i++) await sleep(50);`);
const turns = asked["twice.bin"]; // Chromium counts what came twice a second: one stopped at once may start where it did
check("closed twice more while it goes on: each time from further on, the file as it is", same("twice.bin") && turns.length === 4 && turns[1] > 0 && turns.every((n, k) => !k || n >= turns[k - 1]) && turns[3] > turns[1], turns);
check("its part out of reach for one start (a drive taken out): 다시 받기 then, and once back it goes on", second.rows?.["away.bin"].button === "다시 받기" && back.got?.button === "이어 받기" && same("away.bin") && asked["away.bin"].length === 2 && asked["away.bin"][1] > 0, { then: second.rows?.["away.bin"], back: back.got, asked: asked["away.bin"] });
check("another Rove's part in the same folder is left alone", existsSync(others)); rmSync(others, { force: true });
check("nothing half is left lying", !list().some((f) => /rovepart|crdownload/.test(f)) && !(existsSync(join(home, "held")) && readdirSync(join(home, "held")).length), { downloads: list() });
for (const s of servers) { s.closeAllConnections(); s.close(); }
try { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* still held */ }
process.exit(0);
