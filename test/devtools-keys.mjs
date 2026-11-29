// node test/drive.mjs test/devtools-keys.mjs: Chrome's developer-tools keys — Ctrl+Shift+J opens them at
// the console (it opened the downloads drawer: Ctrl+J without looking at Shift), Ctrl+Shift+C opens them
// picking an element in the page; Ctrl+J stays the downloads; a page that takes Ctrl+Shift+C (Google Docs'
// word count) keeps it. The tools open in a hidden window (setDevToolsWebContents), so none shows on the
// screen. No network. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.KEY = (key, m = "") => R.keys({ type: "keyDown", key, control: m.includes("c"), shift: m.includes("s"), alt: m.includes("a") });
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
const { BrowserWindow } = process.mainModule.require("electron");
// a tab whose developer tools go to a hidden window; returns that window's page
globalThis.HIDDEN_TOOLS = (wc) => { const host = new BrowserWindow({ show: false }); wc.setDevToolsWebContents(host.webContents); return host.webContents; };
// the tools' state: the panel tab chosen, and whether the pick-an-element button is pressed (never
// opened: nothing there, and asking a page never loaded waits for ever)
globalThis.TOOLS = async (d) => !d.getURL() ? { tab: null, picking: false } : d.executeJavaScript("(() => { const out = { tab: null, picking: false }; const walk = (n) => { for (const e of n.querySelectorAll('*')) { if (e.getAttribute('role') === 'tab' && e.getAttribute('aria-selected') === 'true') out.tab = e.id; if (/^Select an element/.test(e.getAttribute('aria-label') || '') && e.getAttribute('aria-pressed') === 'true') out.picking = true; if (e.shadowRoot) walk(e.shadowRoot); } }; walk(document); return out; })()").catch((e) => ({ err: e.message }));`;
export default [
  { js: H + `R.go("data:text/html,<p>docs</p>"); await sleep(800); globalThis.WC = R.active.view.webContents; globalThis.D = HIDDEN_TOOLS(WC);
    await WC.executeJavaScript("addEventListener('keydown', (e) => { if (window.TAKE !== false && e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'c') e.preventDefault(); }, true), 1");
    globalThis.PRESS = async (k) => { WC.focus(); await sleep(200); for (const type of ["keyDown", "keyUp"]) WC.sendInputEvent({ type, keyCode: k, modifiers: ["control", "shift"] }); await sleep(1500); return TOOLS(D); };
    const got = await PRESS("C");
    return CHECK("Ctrl+Shift+C in a page that takes it (Docs' word count): the page's, no tools", !got.tab, got);` },
  // (isDevToolsOpened() says false for tools in a window of one's own: their page says)
  { js: `KEY("J", "cs"); await sleep(2000); const got = { drawer: R.overlayOn?.panel || null, ...(await TOOLS(D)) };
    return CHECK("Ctrl+Shift+J: the developer tools at the console (not the downloads)", got.tab === "tab-console" && !got.drawer, got);` },
  { js: `const taken = await PRESS("C"); await WC.executeJavaScript("TAKE = false, 1"); const free = await PRESS("C");
    return CHECK("Ctrl+Shift+C with them open: picking an element, unless the page takes it", !taken.picking && free.picking, { taken, free });` },
  { js: `R.hideOverlay(); KEY("j", "c"); await sleep(500); const got = { kind: R.overlayOn?.kind, panel: R.overlayOn?.panel }; R.hideOverlay(); await sleep(300);
    return CHECK("Ctrl+J: still the downloads", got.kind === "drawer" && got.panel === "downloads", got);` },
];
