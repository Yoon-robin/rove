// node test/drive.mjs test/sweep.mjs: what the tab strip and the overlay drew and threw away is cleared
// once both are still (ui.js sweepWhenStill()): the memory comes back, not while something is typed in
// either, also with a page that keeps changing its title, and seldom in a window that did nothing.
// Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.swept = (w = R.win) => w.webContents.executeJavaScript("globalThis.swept");
globalThis.count = (w = R.win) => w.webContents.executeJavaScript("globalThis.swept = 0; { const own = gc; globalThis.gc = (o) => { swept++; return own(o); }; } 0");
globalThis.first = async (w = R.win) => { for (let i = 0; i < 50 && await w.webContents.executeJavaScript("!!sweep || drawn >= ENOUGH"); i++) await sleep(200); }; // a new window's first is over
globalThis.MB = () => Math.round(process.mainModule.require("electron").app.getAppMetrics().find((p) => p.pid === R.win.webContents.getOSProcessId()).memory.privateBytes / 1024);
globalThis.churn = async (n) => { for (let i = 0; i < n; i++) { R.newTab("data:text/html,<title>" + i + "</title>hi"); await sleep(60); } for (let i = 0; i < n; i++) { R.closeTab(R.tabs.at(-1)); await sleep(30); } };
globalThis.type = async (wc, n) => { for (let i = 0; i < n; i++) { for (const type of ["keyDown", "char", "keyUp"]) wc.sendInputEvent({ type, keyCode: "a" }); await sleep(300); } };
await count();`;
export default [
  { js: H + `R.createWindow(); const own = R.windows.at(-1).win; await new Promise((r) => own.webContents.once("dom-ready", r)); await count(own); await sleep(8000); const n = await swept(own); own.close(); await sleep(400); R.use(R.windows[0]);
    return CHECK("a new window: cleared once soon after it opens", n === 1, n);` },
  { js: `await first(); await sleep(500); const a = await swept(), born = MB(); await churn(14); await churn(14); const got = { born, full: MB(), early: await swept() - a }; await sleep(5600); Object.assign(got, { after: MB(), swept: await swept() - a });
    return CHECK("tabs opened and closed: cleared once when it is quiet, and the room neither grows far nor stays (MB)", !got.early && got.swept === 1 && got.full < born + 38 && got.after < born + 26, got);` },
  { js: `const a = await swept(); await churn(8); const [w, h] = R.win.getSize(); for (let i = 1; i < 26; i++) { R.win.setSize(w - i * 4, h - i * 2); await sleep(200); } const during = await swept() - a; await sleep(5600);
    const got = { during, after: await swept() - a }; return CHECK("nor while the window is being resized", during === 0 && got.after === 1, got);` },
  // Electron 45: a window that was resized mostly gets no idle callback while nothing in it moves; here none at all
  { js: `const a = await swept(); await R.win.webContents.executeJavaScript("globalThis.ric = requestIdleCallback; globalThis.requestIdleCallback = (f, o) => (o?.timeout ? setTimeout(f, o.timeout) : 0); for (let i = 0; i < 10; i++) drew(true)");
    await sleep(5000); const got = await swept() - a; await R.win.webContents.executeJavaScript("globalThis.requestIdleCallback = ric; 0"); return CHECK("with no idle callback coming: cleared all the same", got === 1, got);` },
  { js: `const a = await swept(); await sleep(4500); return CHECK("nothing drawn since: not again", await swept() === a, await swept() - a);` },
  { js: `const a = await swept(); await churn(8); await type(R.win.webContents, 16); const typing = await swept() - a; await sleep(5600); const got = { typing, after: await swept() - a };
    return CHECK("while keys are pressed it waits", typing === 0 && got.after === 1, got);` },
  { js: `const a = await swept(); await churn(8); R.showOverlay({ kind: "drawer", panel: "history" }); await sleep(300); const ov = R.overlay.webContents; ov.focus();
    await ov.executeJavaScript("document.querySelector('input[type=search]').focus()"); await type(ov, 16);
    const typing = await swept() - a, text = await ov.executeJavaScript("document.querySelector('input[type=search]').value.length"); R.hideOverlay(); await sleep(5600); const got = { typing, text, after: await swept() - a };
    return CHECK("nor while something is typed in a drawer", typing === 0 && text === 16 && got.after === 1, got);` },
  { js: `R.createWindow(); await sleep(1500); const [one, two] = R.windows.map((w) => w.win); two.focus?.(); await count(two); await first(two); const b = await swept(two); R.use(R.windows[0]); const a = await swept(one); await churn(8);
    R.newTab("data:text/html,<script>let i = 0; setInterval(() => { document.title = ++i; }, 400)</scr" + "ipt>"); await sleep(9500);
    const got = { here: await swept(one) - a, there: await swept(two) - b }; R.closeTab(R.tabs.at(-1)); two.close();
    return CHECK("a page that keeps changing its title does not hold it off, nor bring it on over and over", got.here === 1 && got.there <= 1, got);` },
  { js: `const own = await R.active.view.webContents.executeJavaScript("typeof gc"); return CHECK("the pages are given no gc()", own === "undefined", own);` },
];
