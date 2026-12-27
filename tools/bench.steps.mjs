// what tools/bench.mjs asks a hidden Rove (test/drive.mjs runs it): how long until the window and
// the new tab show, what one tab and eleven tabs cost, whether tabs move evenly, what idling costs.
const PAGE = `<!doctype html><title>T</title><style>p{margin:4px}</style><body><script>
for (let i = 0; i < 1500; i++) { const p = document.createElement('p'); p.textContent = 'Lorem ipsum dolor sit amet ' + i; document.body.append(p); }
</script>`;
const H = `const req = process.mainModule.require, { app } = req("electron"), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MEM = () => { const by = {}; let all = 0; for (const m of app.getAppMetrics()) { const mb = m.memory.privateBytes / 1024; all += mb; by[m.type] = Math.round((by[m.type] || 0) + mb); } return { MB: Math.round(all), by }; };
const UI = (js) => R.win.webContents.executeJavaScript(js, true);`;
export default [
  { js: H + `await sleep(2500);
    const t0 = process.getCreationTime(), fcp = "performance.timeOrigin + (performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN)";
    const at = async (wc) => Math.round(await wc.executeJavaScript(fcp) - t0);
    return { start: { windowMs: await at(R.win.webContents), newTabMs: await at(R.active.view.webContents) } };` },
  { js: H + `await sleep(4000); return { oneTab: MEM() };` },
  { js: H + `const srv = globalThis.__srv = req("node:http").createServer((q, s) => { s.setHeader("content-type", "text/html"); s.end(${JSON.stringify(PAGE)}); });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r)); const at = "http://127.0.0.1:" + srv.address().port + "/";
    for (let i = 0; i < 10; i++) { R.newTab(at + i); await sleep(250); }
    await sleep(5000); return { elevenTabs: MEM() };` },
  // frames of the top bar while tabs are chosen, opened and closed by hand
  { js: H + `await UI("(() => { const f = globalThis.__f = []; let last = performance.now(); (function go(t) { f.push(t - last); last = t; if (!globalThis.__stop) requestAnimationFrame(go); })(last); })()");
    for (let i = 0; i < 12; i++) { await UI("(() => { const t = document.querySelectorAll('#tabs .tab'); const b = t[" + i + " % t.length]; b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); b.click(); })()"); await sleep(300); }
    for (let i = 0; i < 5; i++) { await UI("document.getElementById('new').click()"); await sleep(400); }
    const f = (await UI("(globalThis.__stop = 1, globalThis.__f.slice(2))")).sort((a, b) => a - b), q = (p) => +f[Math.floor((f.length - 1) * p)].toFixed(1);
    return { frames: { n: f.length, p50: q(.5), p95: q(.95), p99: q(.99), max: q(1), over34: f.filter((x) => x > 34).length } };` },
  { js: H + `app.getAppMetrics(); await sleep(6000); return { idleCpu: +app.getAppMetrics().reduce((s, m) => s + m.cpu.percentCPUUsage, 0).toFixed(2) };` },
];
