// node test/drive.mjs test/between-press.mjs: what changes between a press and what it does. A question that takes
// another's place under the mouse is not answered by it, a share list left behind takes its choice with it, a split drag
// ended with Escape does not come back in the next menu, and an address typed for another site ends what was given for
// now. Ctrl+F writes into its box at once and Escape gives the page the keyboard. Local server. Prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.SRV = process.mainModule.require("node:http").createServer((q, s) => { if (q.url === "/sent-on") { s.writeHead(302, { location: "http://localhost:" + SRV.address().port + "/there" }); return s.end(); } s.setHeader("content-type", "text/html"); s.end("<title>" + q.url + "</title><p>사과 사과 사과</p><input id=i>"); });
await new Promise((r) => SRV.listen(0, "127.0.0.1", r)); globalThis.A = "http://127.0.0.1:" + SRV.address().port; globalThis.B = "http://localhost:" + SRV.address().port;
globalThis.UI = (js) => R.win.webContents.executeJavaScript(js); globalThis.OV = (js) => R.overlay.webContents.executeJavaScript(js);
globalThis.MOUSE = (wc, type, x, y, more) => wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: "left", clickCount: 1, ...more });
globalThis.KEY = async (wc, k, modifiers = []) => { wc.sendInputEvent({ type: "keyDown", keyCode: k, modifiers }); if (k.length === 1 && !modifiers.length) wc.sendInputEvent({ type: "char", keyCode: k }); wc.sendInputEvent({ type: "keyUp", keyCode: k, modifiers }); await sleep(60); };
globalThis.WANTS = (t, what) => t.view.webContents.executeJavaScript(what === "location" ? "navigator.geolocation.getCurrentPosition(() => {}, () => {}); 1" : "Notification.requestPermission(); 1", true);`;
export default [
  { js: H + `R.go(A + "/one"); await sleep(900); const t = R.active; WANTS(t, "location"); await sleep(300); WANTS(t, "notifications"); await sleep(400);
    const two = R.asks.map((a) => a.what[0]), first = R.asks[0].id, at = await UI("(() => { const r = document.getElementById('askYes').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
    R.win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Shift" }); MOUSE(R.win.webContents, "mouseDown", at.x, at.y); await sleep(80); R.win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Shift" }); await sleep(60); R.answer(first, false, false); await sleep(250); MOUSE(R.win.webContents, "mouseUp", at.x, at.y); await sleep(300);
    const left = R.asks.map((a) => a.what[0]), kept = R.grants[A] || null; MOUSE(R.win.webContents, "mouseDown", at.x, at.y); await sleep(40); MOUSE(R.win.webContents, "mouseUp", at.x, at.y); await sleep(300);
    return CHECK("a question that came under a held press is not answered, a press of its own is", two.length === 2 && left.join() === "notifications" && !kept && !R.asks.length && R.grants[A]?.notifications === true, { two, left, kept, then: R.grants[A] });` },
  { js: `const t = R.active; WANTS(t, "location"); await sleep(400); R.answer(R.asks[0].id, true, false); const had = t.once?.keys; WANTS(t, "clipboard"); R.go(B + "/two"); await sleep(900);
    const got = { had, once: t.once || null, asks: R.asks.length }; return CHECK("another site by the address bar: 이번만 허용 ends", had?.[0] === "location" && !got.once && !got.asks, got);` },
  { js: `const t = R.active; R.go(A + "/three"); await sleep(700); WANTS(t, "location"); await sleep(300); R.answer(R.asks[0].id, true, false); const had = t.once?.keys; R.go(A + "/sent-on"); await sleep(900);
    return CHECK("sent on to another site by the first: the same", had?.[0] === "location" && t.url === B + "/there" && !t.once, { had, url: t.url, once: t.once || null });` },
  { js: `const t = R.active; WANTS(t, "location"); await sleep(300); WANTS(t, "notifications"); await sleep(300); const n = R.asks.length, wc = R.win.webContents; await UI("document.getElementById('askYes').focus()");
    for (let i = 0; i < 12; i++) { const modifiers = i ? ["isAutoRepeat"] : []; wc.sendInputEvent({ type: "keyDown", keyCode: "Return", modifiers }); wc.sendInputEvent({ type: "char", keyCode: "Return", modifiers }); await sleep(40); } wc.sendInputEvent({ type: "keyUp", keyCode: "Return" }); await sleep(200);
    const left = R.asks.map((a) => a.what[0]); await KEY(wc, "Return"); wc.sendInputEvent({ type: "keyDown", keyCode: "Space" }); wc.sendInputEvent({ type: "char", keyCode: "Space" }); wc.sendInputEvent({ type: "keyUp", keyCode: "Space" }); await sleep(300);
    return CHECK("Enter held down answers one question, the next takes a press of its own", n === 2 && left.join() === "notifications" && !R.asks.length, { n, left, then: R.asks.length });` },
  { js: `R.showOverlay({ kind: "share", id: 1, host: "a", audio: true, screens: [{ id: "screen:1", name: "화면 1" }], windows: [], tabs: [{ id: 5, name: "탭", host: "b" }] }); await sleep(400);
    await OV("document.querySelector('.src').click()"); const go = () => OV("!document.querySelector('[data-go]').disabled"); const one = await go(); await OV("document.querySelector('[data-from=tabs]').click()"); const other = await go();
    await OV("document.querySelector('.src').click()"); const again = await go(); R.hideOverlay(); return CHECK("a share: the screen chosen is not what 공유 sends from the tabs list", one && !other && again, { one, other, again });` },
  { js: `R.showOverlay({ kind: "splitdrag" }); await sleep(200); MOUSE(R.overlay.webContents, "mouseMove", 300, 300, { modifiers: ["leftButtonDown"] }); await sleep(100); R.hideOverlay(); await sleep(200); R.showOverlay({ kind: "menu", keyed: true }); await sleep(300);
    MOUSE(R.overlay.webContents, "mouseMove", 320, 320); await sleep(200); MOUSE(R.overlay.webContents, "mouseMove", 330, 330); await sleep(300); const on = R.overlayOn?.kind || null; R.hideOverlay();
    return CHECK("a split drag ended with Escape: the next menu stays open", on === "menu", { on });` },
  { js: `const wc = R.active.view.webContents; wc.focus(); await sleep(100); await KEY(wc, "f", ["control"]); await sleep(30); for (const c of "abc") await KEY(R.win.webContents, c); await sleep(200);
    const text = await UI("document.getElementById('findText').value"); let page = 0; const was = wc.focus; wc.focus = () => { page++; was.call(wc); }; // (isFocused() is false in a hidden window)
    await KEY(R.win.webContents, "Escape"); await sleep(300); const shut = await UI("document.getElementById('find').hidden"); SRV.closeAllConnections(); SRV.close();
    return CHECK("Ctrl+F: what is typed goes in its box; Escape: the page has the keyboard", text === "abc" && shut && page === 1, { text, shut, page });` },
];
