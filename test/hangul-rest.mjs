// node test/drive.mjs test/hangul-rest.mjs: Hangul in the fields hangul.mjs has not: find in the page, a bookmark's and a
// tab group's name, the new tab's field, the vault's codes, and the address bar gone to at once. While each letter is
// being made a tab's title changes (a playing page's does all the time), which tells every window anew. Enter as the
// input method sends it: the letter is let go, then the key. A local page; the searches are stopped as they start.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
export function before(home) {
  writeFileSync(join(home, "settings.json"), JSON.stringify({ welcomed: true }));
  writeFileSync(join(home, "bookmarks.json"), JSON.stringify([{ url: "https://hangul.example/", title: "배움터" }, { url: "https://other.example/", title: "다른 곳" }]));
}
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.OV = (js) => R.overlay.webContents.executeJavaScript(js);
globalThis.BAR = (js) => R.win.webContents.executeJavaScript(js);
globalThis.n = 0;
globalThis.NOISE = async (gap = 90) => { R.active.title = "title " + ++n; R.mute(R.active); await sleep(gap); };
globalThis.HANGUL = async (wc, enter = 0, gap = 90) => { const d = wc.debugger; if (!d.isAttached()) d.attach();
  const set = (t) => d.sendCommand("Input.imeSetComposition", { text: t, selectionStart: t.length, selectionEnd: t.length }), put = (t) => d.sendCommand("Input.insertText", { text: t });
  for (const t of ["ㅎ", "하", "한"]) { await set(t); await NOISE(gap); } await put("한"); for (const t of ["ㄱ", "그", "글"]) { await set(t); await NOISE(gap); }
  if (enter) { await d.sendCommand("Input.dispatchKeyEvent", { type: "rawKeyDown", windowsVirtualKeyCode: 229, key: "Process", code: "Enter" }); }
  await put("글");
  if (enter) for (const type of ["keyDown", "keyUp"]) await d.sendCommand("Input.dispatchKeyEvent", { type, windowsVirtualKeyCode: 13, key: "Enter", code: "Enter", ...(type === "keyDown" ? { text: "\\r" } : {}) });
  await sleep(400); if (!wc.isDestroyed()) d.detach(); };
globalThis.WENT = (wc) => new Promise((r) => { const all = []; const on = (e) => { all.push(decodeURIComponent(e.url)); if (/^https?:/.test(e.url)) setTimeout(() => wc.isDestroyed() || wc.stop(), 0); }; wc.on("did-start-navigation", on); setTimeout(() => { wc.off("did-start-navigation", on); r(all); }, 1500); });
globalThis.V = [{ id: "1", name: "한글 배움터", username: "a@example.test", uris: [], totp: "x", reprompt: true }, { id: "2", name: "다른 곳", username: "b@example.test", uris: [], totp: "x" }];
R.clipboard["writeText"] = () => { throw new Error("a test must not copy"); };
globalThis.SYNCED = 1;
Object.assign(R.pass, { status: () => ({ state: "open", email: "rove-hangul@example.test", server: "https://pass.test" }), forPage: () => [], search: (q) => V.filter((i) => i.name.includes(q)), withCodes: (q) => V.filter((i) => i.name.includes(q || "")), code: () => ({ code: "123456", left: 20, period: 30 }), item: (id) => V.find((i) => i.id === id), verify: async () => false, syncedAt: () => SYNCED });`;
export default [
  { js: H + `await sleep(800); R.go("data:text/html;charset=utf-8," + encodeURIComponent("<title>p</title><p>한글 하나<p>한글 둘<p>한글 셋")); await sleep(900);
    R.setFind(true); await sleep(300); const wc = R.win.webContents;
    await HANGUL(wc, 0, 400); const look = () => BAR("({ v: findText.value, c: document.getElementById('findCount').textContent })"), one = await look();
    await BAR("findText.select()"); await HANGUL(wc, 1); const two = await look();
    R.setFind(false); await sleep(200); R.setFind(true); await sleep(500); const again = await look(); R.setFind(true); await sleep(500); const still = await look(); R.setFind(false);
    return CHECK("find in the page: the word whole and its first match, Enter on to the second; put away and opened, looked for again", one.v === "한글" && one.c === "1/3" && two.v === "한글" && two.c === "2/3" && /^\\d\\/3$/.test(again.c) && still.c === again.c, { one, two, again, still });` },
  { js: `R.showOverlay({ kind: "drawer", panel: "bookmarks", keyed: true }); await sleep(600); await OV("document.querySelector('[data-rename=\\"https://hangul.example/\\"]').click()"); await sleep(400);
    await HANGUL(R.overlay.webContents, 1); const names = R.bookmarks.map((b) => b.title); R.hideOverlay();
    return CHECK("a bookmark's name", names[0] === "한글", names);` },
  { js: `R.showOverlay({ kind: "drawer", panel: "bookmarks", keyed: true }); await sleep(600); await OV("document.querySelector('[data-rename=\\"https://other.example/\\"]').click()"); await sleep(400);
    const at = () => OV("(() => { const i = document.getElementById('bname'); return i && { v: i.value, from: i.selectionStart, to: i.selectionEnd, on: document.activeElement === i }; })()"), whole = await at();
    await NOISE(); const kept = await at(); await OV("document.getElementById('bname').setSelectionRange(1, 1)"); await NOISE(); const mid = await at(); R.hideOverlay();
    return CHECK("its name chosen, or the caret put in it: left so by what is told meanwhile", kept?.on && kept.from === 0 && kept.to === 4 && mid?.from === 1 && mid.to === 1, { whole, kept, mid });` },
  { js: `R.newTab("about:blank"); await sleep(500); const g = R.groupNew(R.active); await sleep(200); R.showOverlay({ kind: "group", id: g.id, x: 60, y: 48 }); await sleep(500); await HANGUL(R.overlay.webContents, 1);
    const got = { name: R.groups.find((x) => x.id === g.id)?.name, shut: !R.overlayOn }; return CHECK("a tab group's name, Enter puts it away", got.name === "한글" && got.shut, got);` },
  { js: `R.showOverlay({ kind: "pass", x: 900, y: 84 }); await sleep(500); await OV("document.querySelector('[data-view=codes]').click()"); await sleep(400); await OV("document.getElementById('pq').focus()"); await HANGUL(R.overlay.webContents);
    const got = await OV("({ v: document.getElementById('pq').value, rows: document.querySelectorAll('.code[data-id]').length })"); return CHECK("the vault's codes", got.v === "한글" && got.rows === 1, got);` },
  { js: `await OV("document.querySelector('.code[data-id=\\"1\\"]').click()"); await sleep(500); const wc = R.overlay.webContents, pw = () => OV("document.getElementById('pp')?.value"); await OV("document.getElementById('pp')?.focus()"); await wc.insertText("half typed"); const typed = await pw();
    SYNCED++; await NOISE(1300); const after = await pw(); R.hideOverlay(); return CHECK("the master password asked for again: what is typed stays (the vault coming in, the codes' second gone)", typed === "half typed" && after === typed, { typed, after });` },
  { js: `await sleep(300); R.showOverlay({ kind: "pass", x: 900, y: 84 }); await sleep(600); const got = await OV("(async () => { pview = 'logins'; pagain = null; pq = '한글'; draw(); state = { ...state, pass: { ...state.pass, state: 'locked' } }; draw(); await new Promise((r) => setTimeout(r, 400)); return { rows: document.querySelectorAll('[data-id]').length, asks: !!document.getElementById('pp') }; })()"); R.hideOverlay();
    return CHECK("locked while its logins were asked for: the late answer is not drawn over the lock", got.rows === 0 && got.asks, got);` },
  { js: `await BAR("url.focus(), url.value = '', 1"); await sleep(200); const wc = R.active.view.webContents, went = WENT(wc); await HANGUL(R.win.webContents, 1); const all = await went; const to = R.toUrl("한글");
    return CHECK("the address bar, Enter on the last letter: the whole word is looked for, once", all.length === 1 && all[0] === decodeURIComponent(to), { all, boxes: R.overlayOn?.kind || "" });` },
  { js: `R.newTab(); await sleep(1500); const wc = R.active.view.webContents; await wc.executeJavaScript("document.getElementById('q').focus()"); const went = WENT(wc); await HANGUL(wc, 1); const all = await went;
    const to = all.filter((u) => /^https?:/.test(u)); return CHECK("the new tab's field, Enter on the last letter", to.length === 1 && to[0] === decodeURIComponent(R.toUrl("한글")), all);` },
];
