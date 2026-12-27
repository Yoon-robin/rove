// node test/drive.mjs test/one-process.mjs: the top of a window and its overlay share one process (22 MB
// less than two). What that must not cost: a long drawer being drawn holding up the tabs, a menu lost
// when the process goes, a page of anyone else's let in. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.UI = (js) => R.win.webContents.executeJavaScript(js);
globalThis.OV = (js) => R.overlay.webContents.executeJavaScript(js);`;
export default [
  // 72 with one file thread, 96 with Node's four (they come with the first file written)
  { js: `R.setNarrow(true); await new Promise((r) => setTimeout(r, 2500)); const mb = Math.round(process.mainModule.require("electron").app.getAppMetrics().find((p) => p.type === "Browser").memory.privateBytes / 1024); R.setNarrow(false);
    return (mb < 86 ? "ok   " : "FAIL ") + "the main process alone, MB: " + mb;` },
  { js: H + `const a = R.win.webContents.getOSProcessId(), b = R.overlay.webContents.getOSProcessId(); return CHECK("one process for the two", a === b, { a, b });` },
  { js: `await UI("window.open('https://example.com/'); window.open('overlay.html'); window.open('overlay.html?x'); window.open('newtab.html'); 1"); await sleep(300);
    const got = { views: R.win.contentView.children.length, tabs: R.tabs.length }; return CHECK("nothing else opens from it", got.views === got.tabs + 1, got);` },
  { js: `for (let i = 0; i < 600; i++) R.history.push({ url: "https://site" + i + ".test/a/long/path/of/a/page", title: "A page with a title of its own, number " + i, at: Date.now() - i * 3600e3 });
    for (let i = 0; i < 1500; i++) R.bookmarks.push({ url: "https://kept" + i + ".test/", title: "Kept page " + i, at: Date.now() });
    const gap = async (open) => { await UI("globalThis.gap = 0; globalThis.stop = false; { let last = performance.now(); (function go() { const t = performance.now(); gap = Math.max(gap, t - last); last = t; if (!stop) requestAnimationFrame(go); })(); } 1"); await sleep(100); await UI("gap = 0"); open(); await sleep(700); return UI("stop = true, Math.round(gap)"); };
    const calm = await gap(() => {}), three = []; for (let i = 0; i < 3; i++) { three.push(await gap(() => R.showOverlay({ kind: "menu" }))); R.hideOverlay(); await sleep(200); }
    const menu = Math.min(...three); // a frame the PC held once is not Rove's: what Rove does is there every time
    const list = await gap(() => R.showOverlay({ kind: "drawer", panel: "history" })), rows = await OV("document.querySelectorAll('.drawer .item, .drawer [data-url]').length"); R.hideOverlay();
    const kept = await gap(() => R.showOverlay({ kind: "drawer", panel: "bookmarks" })); R.hideOverlay();
    const got = { calm, menu, three, list, rows, kept }; return CHECK("the tabs keep moving while a long drawer is drawn (longest frame, ms)", list < 100 && kept < 100 && menu < 50, got);` },
  { js: `const ids = R.tabs.map((t) => t.id).join(), was = R.win.webContents.getOSProcessId(); R.win.webContents.forcefullyCrashRenderer(); await sleep(2500);
    R.showOverlay({ kind: "menu" }); await sleep(400);
    const got = { tabs: await UI("document.querySelectorAll('.tab').length"), same: R.tabs.map((t) => t.id).join() === ids, menu: await OV("document.querySelectorAll('.pop').length"), one: R.overlay.webContents.getOSProcessId() === R.win.webContents.getOSProcessId(), other: R.win.webContents.getOSProcessId() !== was, views: R.win.contentView.children.length };
    R.hideOverlay(); return CHECK("the process gone: tabs and menu are back by themselves", got.tabs === R.tabs.length && got.same && got.menu === 1 && got.one && got.other && got.views === R.tabs.length + 1, got);` },
  { js: `R.createWindow(); await sleep(1200); const at = (w) => [w.win.webContents.id, w.overlay?.webContents.id, w.overlay?.webContents.getURL()], got = R.windows.map(at); R.windows.at(-1).win.close(); await sleep(400);
    return CHECK("a second window has pages of its own", new Set(got.flatMap((g) => g.slice(0, 2))).size === 4 && got.every((g) => g[2] === "rove://ui/overlay.html"), got);` },
  { js: `R.createWindow(); const w = R.windows.at(-1); R.showOverlay({ kind: "suggest", items: [], rect: { x: 0, y: 0, width: 10, height: 10 } }); const early = !w.overlay; R.hideOverlay(); await sleep(1200);
    const got = { early, on: R.overlayOn, seen: w.overlay.getVisible() }; w.win.close(); await sleep(400); return CHECK("asked for and put away before its page is there: it does not come up", early && !got.on && !got.seen, got);` },
  { js: `const errs = []; process.on("uncaughtException", (e) => errs.push(e.message)); const n = R.windows.length;
    for (const wait of [0, 60, 900]) { R.createWindow(); const w = R.windows.at(-1); await sleep(wait); if (wait) R.showOverlay({ kind: "menu" }); w.win.close(); await sleep(500); }
    const got = { errs, windows: R.windows.length === n, on: await UI("document.querySelectorAll('.tab').length") }; return CHECK("a window closed before, while and after its overlay opens: no error", !errs.length && got.windows && got.on > 0, got);` },
];
