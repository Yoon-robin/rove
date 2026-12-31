// node test/drive.mjs test/download-pause.mjs: a file coming down can be paused and go on (Chrome's 일시중지 ·
// 재개), and its row says how much there is, how fast it comes and how long is left. While the numbers go on
// the row stays the same one, so it keeps the keyboard and a press half done. A line cut again and again still
// gives the file as it is: Chromium 156's ParallelDownloading did not (it cut the file short at every break,
// said it was done and left zeros in it), so it stays off. A local server in Rove's main process sends the
// files, 8 MB a second — no network. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.FS = process.mainModule.require("node:fs");
globalThis.BODY = process.mainModule.require("node:crypto").randomBytes(32 * 2 ** 20);
globalThis.ASKED = [];
globalThis.SRV = process.mainModule.require("node:http").createServer((q, s) => {
  const n = q.url.slice(1);
  if (!n.endsWith("bin")) { s.writeHead(200, { "content-type": "text/html" }); return s.end("<title>p</title>"); }
  ASKED.push(n + " " + (q.headers.range || "all"));
  const m = /bytes=(\\d+)-/.exec(q.headers.range || ""); let from = m ? +m[1] : 0;
  s.writeHead(m ? 206 : 200, { "content-type": "application/octet-stream", ...(n !== "long.bin" && { "content-length": BODY.length - from }), "accept-ranges": "bytes", etag: '"v1"', ...(m && { "content-range": "bytes " + from + "-" + (BODY.length - 1) + "/" + BODY.length }) });
  const t = setInterval(() => { if (s.writableNeedDrain) return; const next = Math.min(BODY.length, from + 2 ** 19); s.write(BODY.subarray(from, next)); from = next; if (from >= BODY.length) { clearInterval(t); s.end(); } }, 62);
  s.on("close", () => clearInterval(t));
  if (n === "cut.bin") setTimeout(() => s.socket?.destroy(), 1200); // the line goes, each time
});
await new Promise((r) => SRV.listen(0, "127.0.0.1", r));
globalThis.BASE = "http://127.0.0.1:" + SRV.address().port;
{ const wc = R.active.view.webContents; if (wc.isLoading()) await new Promise((r) => wc.once("did-stop-loading", r)); await wc.loadURL(BASE + "/").catch(() => {}); }
globalThis.ONE = (n) => R.downloads.find((d) => d.name === n);
globalThis.GET = async (n) => { R.active.view.webContents.downloadURL(BASE + "/" + n); for (let i = 0; i < 100 && !ONE(n); i++) await sleep(20); };
globalThis.DONE = async (n) => { for (let i = 0; i < 400 && ONE(n)?.state !== "completed"; i++) await sleep(50); const d = ONE(n), f = d && FS.existsSync(d.path) ? FS.readFileSync(d.path) : null; return { state: d?.state, same: !!f && f.equals(BODY), asked: ASKED.filter((a) => a.startsWith(n)).length }; };
globalThis.IN = (n, js) => R.overlay.webContents.executeJavaScript("(async () => { const row = () => [...document.querySelectorAll('.drawer .item[data-dl]')].find((e) => e.querySelector('b')?.textContent === " + JSON.stringify(n) + "), line = () => row().querySelector('small').textContent, names = () => [...row().querySelectorAll('button')].map((b) => b.getAttribute('aria-label')), sleep = (ms) => new Promise((r) => setTimeout(r, ms)); " + js + " })()");
globalThis.PRESS = (n, name) => IN(n, "const b = row().querySelector('[aria-label=" + JSON.stringify(name) + "]'); b.focus(); b.click(); return 1;");
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);`;
export default [
  { js: H + `R.showOverlay({ kind: "drawer", panel: "downloads" }); await GET("stop.bin"); await sleep(1300); const row = await IN("stop.bin", "return { line: line(), names: names() }");
    return CHECK("while it comes: how much, how fast, how long is left, 일시 정지 and 취소", /^[\\d.]+ MB \\/ 32.0 MB · [\\d.]+ MB\\/초 · \\d+초 남음$/.test(row.line) && JSON.stringify(row.names) === '["일시 정지","취소"]', row);` },
  { js: `const got = await IN("stop.bin", "const b = row().querySelector('[data-cancel]'), was = line(), wide = row().querySelector('.rk-meter i').style.width; b.focus(); for (let i = 0; i < 60 && line() === was; i++) await sleep(50); return { was, now: line(), wide: [wide, row().querySelector('.rk-meter i').style.width], same: b.isConnected, focused: document.activeElement === b };");
    return CHECK("the numbers and the bar go on in the same row: the keyboard and a press half done stay", got.was !== got.now && parseFloat(got.wide[1]) > parseFloat(got.wide[0]) && got.same && got.focused, got);` },
  { js: `await PRESS("stop.bin", "일시 정지"); await sleep(500); const a = ONE("stop.bin").item?.getReceivedBytes(), row = await IN("stop.bin", "return { line: line(), names: names(), at: document.activeElement.getAttribute('aria-label') }"); await sleep(1200); const b = ONE("stop.bin").item?.getReceivedBytes();
    return CHECK("일시 정지: nothing more comes, the row says so and offers 이어 받기, the keyboard is on it", a > 0 && a === b && a < BODY.length && /^일시 정지 · [\\d.]+ MB \\/ 32.0 MB$/.test(row.line) && JSON.stringify(row.names) === '["이어 받기","취소"]' && row.at === "이어 받기", { a, b, row });` },
  { js: `await PRESS("stop.bin", "이어 받기"); await sleep(300); const on = await IN("stop.bin", "row().querySelector('[data-cancel]').focus(); return names()"); const got = await DONE("stop.bin"); await sleep(300);
    got.at = await IN("stop.bin", "return document.activeElement === row().querySelector('.w')");
    return CHECK("이어 받기: the rest over the same line, the file as it is; done, the keyboard is on its name, where a key does nothing", JSON.stringify(on) === '["일시 정지","취소"]' && got.same && got.asked === 1 && got.at, { on, ...got });` },
  { js: `R.showOverlay({ kind: "drawer", panel: "downloads" }); await GET("ask.exe?bin"); await sleep(300); await IN("ask.exe", "row().querySelector('[data-yes=\\"1\\"]').focus()");
    const d = R.downloads.at(-1), other = { ...d, id: 99001, name: "made up.zip", asking: false, item: null, state: "cancelled" }; R.downloads.push(other); R.select(R.active); await sleep(300);
    const drew = await IN("made up.zip", "return !!row()"), yes = await IN("ask.exe", "return document.activeElement.dataset.yes"); R.downloads.pop(); const a = R.asks.find((x) => x.d === d); R.answer(a.id, false); await sleep(200);
    return CHECK("another row changes while 받기 has the keyboard: it stays on 받기", drew && yes === "1", { drew, yes });` },
  { js: `const there = () => R.overlay.webContents.executeJavaScript("!!document.querySelector('.drawer') && !document.querySelector('.leaving')");
    R.showOverlay({ kind: "drawer", panel: "downloads" }); await sleep(600); await R.overlay.webContents.executeJavaScript("document.querySelector('[data-shut]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), document.querySelector('[data-shut]').click()");
    await sleep(60); R.showOverlay({ kind: "drawer", panel: "downloads" }); await sleep(900); const got = await there();
    return CHECK("closed and opened again while it was still going away: it is there", got, got);` },
  { js: `await GET("long.bin"); await sleep(1300); const row = await IN("long.bin", "return line()"); const n = ASKED.length;
    await IN("long.bin", "row().querySelector('[data-cancel]').focus()"); // Enter held down: it repeats
    for (let i = 0; i < 12; i++) { R.overlay.webContents.sendInputEvent({ type: "keyDown", keyCode: "Enter" }); R.overlay.webContents.sendInputEvent({ type: "char", keyCode: "\\r" }); await sleep(50); }
    R.overlay.webContents.sendInputEvent({ type: "keyUp", keyCode: "Enter" }); await sleep(300);
    const after = await IN("long.bin", "return line()"), again = ASKED.length - n;
    return CHECK("a server that does not say how big it is: no time left made up; 취소 with Enter held stops it, and it is not got again", again === 0 && /^[\\d.]+ MB · [\\d.]+ MB\\/초$/.test(row) && after === "취소함", { row, after, again });` },
  { js: `await GET("cut.bin"); const got = await DONE("cut.bin");
    return CHECK("a line cut again and again: the file as it is", got.same && got.asked > 2, got);` },
  { js: `SRV.closeAllConnections?.(); SRV.close(); return 1;` },
];
