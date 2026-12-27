// node test/drive.mjs test/tab-icon-back.mjs: a tab keeps the page's own icon when the page comes back whole
// (Back, out of reading mode): such a page does not say its icon again, and the tab was left with the globe.
// A page with no icon has the globe, not the last page's. A local server, no network. Each line prints ok or FAIL.
const H = `const need = (m) => process.mainModule.require(m); globalThis.sleep ??= (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.UNTIL = async (f, ms = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (f()) return true; await sleep(40); } return false; };
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
const svg = (c) => "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="' + c + '"/></svg>');
const srv = (c) => new Promise((done) => { const s = need("node:http").createServer((q, r) => { r.setHeader("content-type", "text/html; charset=utf-8");
  r.end('<title>' + q.url + '</title><link rel="icon" href="' + svg(q.url === "/two" ? "green" : c) + '"><main><article><h1>' + q.url + '</h1>' + ("<p>" + "산길은 조용하고 눈이 쌓인 가지 사이로 해가 든다. ".repeat(12) + "</p>").repeat(6) + '</article></main>'); }); s.listen(0, "127.0.0.1", () => done(s)); });
globalThis.A = await srv("red"); globalThis.B = await srv("blue"); globalThis.at = (s, p) => "http://" + (s === A ? "127.0.0.1" : "localhost") + ":" + s.address().port + p;
globalThis.GO = async (url) => { R.go(url); await UNTIL(() => R.active.url === url && !R.active.loading); await sleep(500); return R.active.favicon; };
globalThis.BACK = async (url) => { R.active.view.webContents.navigationHistory.goBack(); await UNTIL(() => R.active.url === url && !R.active.loading); await sleep(500); return R.active.favicon; };`;
export default [
  { js: H + `const a = await GO(at(A, "/one")), two = await GO(at(A, "/two")); const back = await BACK(at(A, "/one"));
    return CHECK("Back inside a site: that page's own icon, not the next one's", !!a && !!two && two !== a && back === a, { a: !!a, two: !!two, back: !!back });` },
  { js: `const a = R.active.favicon, b = await GO(at(B, "/")); const back = await BACK(at(A, "/one"));
    return CHECK("Back from another site: this site's icon, not the other's", !!b && b !== a && back === a, { b: !!b, other: b !== a, back: !!back });` },
  { js: `const a = R.active.favicon; await R.lookReadable(R.active); await R.read(R.active); await UNTIL(() => R.active.reader); await sleep(400); const on = R.active.reader;
    await R.read(R.active); await UNTIL(() => !R.active.reader); await sleep(700);
    return CHECK("out of reading mode: the icon is there", on && R.active.favicon === a, { on, back: !!R.active.favicon });` },
  { js: `const had = !!R.active.favicon; R.go("about:blank"); await UNTIL(() => R.active.view.webContents.getURL() === "about:blank"); await sleep(400); const blank = R.active.favicon;
    await BACK(at(A, "/one")); return CHECK("a page with no icon: the globe", had && blank === null, { had, blank: !!blank });` },
  { js: `const p = R.createWindow({ priv: true }); await sleep(1200); R.use(p); const a = await GO(at(A, "/one")); 
    await GO(at(A, "/two")); const back = await BACK(at(A, "/one")); p.win.close(); A.close(); B.close();
    return CHECK("a private window: the same", !!a && back === a, { a: !!a, back: !!back });` },
];
