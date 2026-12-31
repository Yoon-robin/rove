// node test/drive.mjs test/download-ask-drive.mjs: 매번 묻기 with a place on another drive than Rove's
// own folder (a second disk, a USB stick). The file comes down into Rove's folder while the save
// dialog is up and then goes over to the drive picked; that copy must not hold Rove still (tabs,
// the bar, other downloads go on — Chrome writes straight into the folder picked). A local server
// sends a 300 MB file; the save dialog is stood in for. Needs a fixed drive other than Rove's (skips
// when there is none); the file and folder there are removed after. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.FS = process.mainModule.require("node:fs");
globalThis.PATH = process.mainModule.require("node:path");
globalThis.DIALOG = process.mainModule.require("electron").dialog;
globalThis.HOME = PATH.dirname(process.mainModule.require("electron").app.getPath("userData"));
const MB = 300, chunk = Buffer.alloc(1 << 20, 7);
globalThis.SRV = process.mainModule.require("node:http").createServer((q, s) => {
  if (q.url.startsWith("/page")) { s.writeHead(200, { "content-type": "text/html" }); return s.end("<title>p</title>"); }
  s.writeHead(200, { "content-type": "application/octet-stream", "content-length": MB << 20, "content-disposition": "attachment; filename=big.bin" });
  let n = 0; const more = () => { while (n < MB) { n++; if (!s.write(chunk)) return s.once("drain", more); } s.end(); }; more();
});
await new Promise((r) => SRV.listen(0, "127.0.0.1", r));
globalThis.BASE = "http://127.0.0.1:" + SRV.address().port;
{ const wc = R.active.view.webContents; if (wc.isLoading()) await new Promise((r) => wc.once("did-stop-loading", r)); await wc.loadURL(BASE + "/page").catch(() => {}); }
const mine = PATH.parse(HOME).root.toUpperCase();
globalThis.OTHER = "DEFGHIJ".split("").map((l) => l + ":\\\\").find((r) => r !== mine && FS.existsSync(r) && (() => { try { const p = PATH.join(r, "rove-where-probe"); FS.mkdirSync(p, { recursive: true }); FS.rmSync(p, { recursive: true }); return true; } catch { return false; } })());
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);`;
export default [
  { js: H + `if (!OTHER) return "ok   (skipped: no second drive)";
    const dir = FS.mkdtempSync(PATH.join(OTHER, "rove-where-")), to = PATH.join(dir, "big.bin");
    R.settings.askWhere = true;
    DIALOG.showSaveDialog = async () => { await sleep(4000); return { canceled: false, filePath: to }; }; // picked after it is all in
    // only the stillness once it is all in counts: the test server itself sends from this process
    // (beside, a thread of its own that does nothing: when it stands still at the same time, it was the PC, not Rove)
    const pc = [], beside = new (process.mainModule.require("node:worker_threads").Worker)("let l = Date.now(); setInterval(() => { const t = Date.now(); if (t - l > 60) require('node:worker_threads').parentPort.postMessage([l, t]); l = t; }, 20)", { eval: true });
    beside.on("message", (m) => pc.push(m)); const still = (a, b) => (b - a) - pc.reduce((n, [x, y]) => n + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0), stops = [];
    let last = Date.now(), worst = 0; const tick = setInterval(() => { const t = Date.now(); if (R.downloads.some((x) => x.name === "big.bin" && x.done)) if (t - last > 60) stops.push([last, t]); last = t; }, 20);
    R.active.view.webContents.downloadURL(BASE + "/f");
    const d0 = Date.now(); let d;
    while (Date.now() - d0 < 60000) { await sleep(100); d = R.downloads.find((x) => x.name === "big.bin" && x.path === to); if (d && d.state !== "progressing") break; }
    await sleep(300); clearInterval(tick); beside.terminate(); for (const [a, b] of stops) worst = Math.max(worst, still(a, b));
    const got = { state: d?.state, size: FS.existsSync(to) ? FS.statSync(to).size : null, pc: pc.length, held: (() => { try { return FS.readdirSync(PATH.join(HOME, "held")); } catch { return []; } })(), worstMs: worst };
    SRV.closeAllConnections?.(); SRV.close(); FS.rmSync(dir, { recursive: true, force: true }); R.settings.askWhere = false;
    return CHECK("picked on another drive: it gets there whole and Rove never stands still over 100 ms while it goes over (was ~150 ms for 300 MB, ~600 ms for 1.2 GB)", got.state === "completed" && got.size === 300 << 20 && got.held.length === 0 && worst < 100, got);` },
  { js: H + `// the part waits in the download folder set (Chrome's Unconfirmed NNN.crdownload), not in Rove's own folder:
    // with that folder on another drive a full C: does not stop it, and a pick in that folder is a rename
    const dir = FS.mkdtempSync(PATH.join(OTHER || PATH.dirname(HOME), "rove-where-")), to = PATH.join(dir, "big.bin");
    const was = R.settings.downloadDir; R.settings.downloadDir = dir; R.settings.askWhere = true;
    const heldNow = () => { try { return FS.readdirSync(PATH.join(HOME, "held")); } catch { return []; } };
    let seen = null;
    DIALOG.showSaveDialog = async () => { await sleep(1500); seen = { held: heldNow(), there: FS.readdirSync(dir) }; return { canceled: false, filePath: to }; };
    R.active.view.webContents.downloadURL(BASE + "/f");
    const d0 = Date.now(); let d;
    while (Date.now() - d0 < 60000) { await sleep(100); d = R.downloads.find((x) => x.path === to); if (d && d.state !== "progressing") break; }
    await sleep(200);
    const got = { state: d?.state, size: FS.existsSync(to) ? FS.statSync(to).size : null, whileAsked: seen, after: FS.readdirSync(dir) };
    SRV.closeAllConnections?.(); SRV.close(); FS.rmSync(dir, { recursive: true, force: true }); R.settings.askWhere = false; R.settings.downloadDir = was;
    return CHECK("while asked, the part is in the download folder set, not Rove's own folder, and only the file is left after", got.state === "completed" && got.size === 300 << 20 && !!seen && seen.held.length === 0 && seen.there.some((f) => /^Unconfirmed \\d+\\.rovepart/.test(f)) && got.after.join() === "big.bin", got);` },
];
