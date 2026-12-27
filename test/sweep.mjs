// node test/drive.mjs test/sweep.mjs: what the tab strip and the overlay drew and threw away is cleared
// once both are still (ui.js sweepWhenStill()): the memory comes back, not while something is typed in
// either, also with a page that keeps changing its title, and seldom in a window that did nothing.
// Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.swept = (w = R.win) => w.webContents.executeJavaScript("globalThis.swept");
globalThis.count = (w = R.win) => w.webContents.executeJavaScript("globalThis.swept = 0; { const own = gc; globalThis.gc = async (o) => { await own(o); swept++; }; } 0");
globalThis.MB = () => Math.round(process.mainModule.require("electron").app.getAppMetrics().find((p) => p.pid === R.win.webContents.getOSProcessId()).memory.privateBytes / 1024);
globalThis.churn = async (n) => { for (let i = 0; i < n; i++) { R.newTab("data:text/html,<title>" + i + "</title>hi"); await sleep(60); } for (let i = 0; i < n; i++) { R.closeTab(R.tabs.at(-1)); await sleep(30); } };
globalThis.type = async (wc, n) => { for (let i = 0; i < n; i++) { for (const type of ["keyDown", "char", "keyUp"]) wc.sendInputEvent({ type, keyCode: "a" }); await sleep(300); } };
await count();`;
export default [
  { js: H + `await churn(14); await churn(14); const got = { full: MB(), early: await swept() }; await sleep(4600); Object.assign(got, { after: MB(), swept: await swept() });
    return CHECK("tabs opened and closed: cleared once when it is quiet, and the room given back (MB)", !got.early && got.swept === 1 && got.after < got.full - 10, got);` },
  { js: `const a = await swept(); await sleep(4500); return CHECK("nothing drawn since: not again", await swept() === a, await swept() - a);` },
  { js: `const a = await swept(); await churn(8); await type(R.win.webContents, 16); const typing = await swept() - a; await sleep(4600); const got = { typing, after: await swept() - a };
    return CHECK("while keys are pressed it waits", typing === 0 && got.after === 1, got);` },
  { js: `const a = await swept(); await churn(8); R.showOverlay({ kind: "drawer", panel: "history" }); await sleep(300); const ov = R.overlay.webContents; ov.focus();
    await ov.executeJavaScript("document.querySelector('input[type=search]').focus()"); await type(ov, 16);
    const typing = await swept() - a, text = await ov.executeJavaScript("document.querySelector('input[type=search]').value.length"); R.hideOverlay(); await sleep(4600); const got = { typing, text, after: await swept() - a };
    return CHECK("nor while something is typed in a drawer", typing === 0 && text === 16 && got.after === 1, got);` },
  { js: `R.createWindow(); await sleep(1500); const [one, two] = R.windows.map((w) => w.win); two.focus?.(); await count(two); R.use(R.windows[0]); const a = await swept(one); await churn(8);
    R.newTab("data:text/html,<script>let i = 0; setInterval(() => { document.title = ++i; }, 400)</scr" + "ipt>"); await sleep(9500);
    const got = { here: await swept(one) - a, there: await swept(two) }; R.closeTab(R.tabs.at(-1)); two.close();
    return CHECK("a page that keeps changing its title does not hold it off, nor bring it on over and over", got.here === 1 && got.there <= 1, got);` },
  { js: `const own = await R.active.view.webContents.executeJavaScript("typeof gc"); return CHECK("the pages are given no gc()", own === "undefined", own);` },
];
