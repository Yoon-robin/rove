// node test/drive.mjs test/tab-focus.mjs: the tab chosen has the keys, as in Chrome — after Ctrl+Tab,
// Ctrl+1…9, Ctrl+W or a click on the strip, its page (Space, arrows scroll it), a new tab's address
// bar. Before, the keys stayed with the page or strip they came from. A hidden window has no real
// focus (isFocused() is always false), so which page was given it is watched (focus() on each).
// No network. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.KEY = (key, m = "") => R.keys({ type: "keyDown", key, control: m.includes("c"), shift: m.includes("s") });
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.GIVEN = [];
// each tab's page and the bar say when they are given the keys
globalThis.WATCH = () => { for (const wc of [R.win.webContents, ...R.tabs.map((t) => t.view.webContents)]) { if (wc.__w) continue; wc.__w = 1; const f = wc.focus.bind(wc); wc.focus = () => { GIVEN.push(wc === R.win.webContents ? "bar" : R.tabs.findIndex((t) => t.view.webContents === wc)); f(); }; } };
globalThis.LAST = () => { const g = GIVEN.at(-1); GIVEN.length = 0; return g; };
globalThis.BAR_INPUT = () => R.win.webContents.executeJavaScript("document.activeElement?.id || null");`;
export default [
  { js: H + `R.go("data:text/html,<p>A</p>"); await sleep(600); R.newTab("data:text/html,<p>B</p>"); await sleep(600); R.newTab("data:text/html,<p>C</p>"); await sleep(800); WATCH(); LAST();
    KEY("Tab", "c"); await sleep(300); const got = { active: R.tabs.indexOf(R.active), given: LAST() };
    return CHECK("Ctrl+Tab: the page of the tab chosen", got.active === 0 && got.given === 0, got);` },
  { js: `KEY("2", "c"); await sleep(300); const got = { active: R.tabs.indexOf(R.active), given: LAST() };
    return CHECK("Ctrl+2: that tab's page", got.active === 1 && got.given === 1, got);` },
  { js: `KEY("w", "c"); await sleep(600); const got = { tabs: R.tabs.length, active: R.tabs.indexOf(R.active), given: LAST() };
    return CHECK("Ctrl+W: the page of the tab after it", got.tabs === 2 && got.given === got.active, got);` },
  { js: `R.newTab(R.HOME_PAGE || "rove://ui/newtab.html"); await sleep(800); WATCH(); KEY("1", "c"); await sleep(300); LAST();
    const ok = await R.win.webContents.executeJavaScript("(() => { const t = document.querySelectorAll('.tab')[2]; for (const type of ['mousedown', 'mouseup', 'click']) t.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, detail: 1 })); return !!t; })()");
    await sleep(500); const got = { clicked: ok, active: R.tabs.indexOf(R.active), given: LAST(), input: await BAR_INPUT() };
    return CHECK("a click on a new tab in the strip: the address bar", got.active === 2 && got.given === "bar" && got.input === "url", got);` },
  { js: `await R.win.webContents.executeJavaScript("(() => { const t = document.querySelectorAll('.tab')[0]; for (const type of ['mousedown', 'mouseup', 'click']) t.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, detail: 1 })); })()");
    await sleep(500); const got = { active: R.tabs.indexOf(R.active), given: LAST() };
    return CHECK("a click on a tab in the strip: its page (not the strip)", got.active === 0 && got.given === 0, got);` },
];
