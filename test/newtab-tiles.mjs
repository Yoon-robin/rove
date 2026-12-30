// node test/drive.mjs test/newtab-tiles.mjs: the new tab says it is Rove (its mark and name above the
// field, as Brave's and Chrome's) and a tile can be taken off it, as Chrome's 삭제: an × on the tile,
// then the row says which and offers 되돌리기 (Chrome's 실행취소) for a while; kept in settings, not
// brought back by going there again. Only the new tab itself can ask it (a web page sent to hide?
// is stopped, as go?q= is). No network. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.PAGE = (js) => R.active.view.webContents.executeJavaScript(js);
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.NT = () => PAGE("({ sites: [...document.querySelectorAll('#sites a')].map((a) => a.textContent), undo: document.getElementById('undo')?.hidden === false ? document.getElementById('undo').textContent.trim() : '' })");
// the tiles come a moment after the page is drawn, later on a busy PC: till there are n of them
globalThis.TILES = async (n) => { for (const t = Date.now(); Date.now() - t < 8000; await sleep(50)) if ((await NT().catch(() => null))?.sites.length === n) break; await sleep(100); };
const now = Date.now();
for (const [u, n] of [["https://a.example/", 5], ["https://b.example/x", 3], ["https://c.example/", 1]]) for (let i = 0; i < n; i++) R.history.push({ url: u, title: u, at: now - i * 3600e3 });`;
export default [
  { js: H + `R.newTab(); await TILES(3);
    const got = await PAGE("(() => { const b = document.querySelector('.brand'), f = document.getElementById('find'); return b && { name: b.querySelector('img').alt, drawn: b.querySelector('img').naturalWidth > 0, above: b.getBoundingClientRect().bottom <= f.getBoundingClientRect().top, rm: [...document.querySelectorAll('#sites [data-hide]')].map((x) => x.getAttribute('aria-label')) }; })()");
    return CHECK("the Rove wordmark above the field, an × on each tile named for its site", got && got.name === "Rove" && got.drawn && got.above && got.rm.join() === "a.example 빼기,b.example 빼기,c.example 빼기", got);` },
  { js: `await PAGE("document.querySelector('[data-hide=\\"b.example\\"]').click(), 1"); await TILES(2);
    const got = { ...(await NT()), kept: R.settings.hiddenSites, url: R.active.view.webContents.getURL() };
    return CHECK("× on b.example: off the tiles, kept, the row says it with 되돌리기", got.sites.join() === "a.example,c.example" && got.kept?.join() === "b.example" && got.undo === "b.example 뺐어요되돌리기" && got.url === "rove://ui/newtab.html", got);` },
  { js: `R.history.push({ url: "https://b.example/again", title: "b", at: Date.now() }); R.newTab(); await TILES(2); const later = await NT();
    await PAGE("document.querySelector('#undo button').click(), 1"); await TILES(3); const back = await NT();
    const got = { later: later.sites, back: back.sites, undo: back.undo, kept: R.settings.hiddenSites };
    return CHECK("gone to again it stays off; 되돌리기 brings it back and forgets it", got.later.join() === "a.example,c.example" && got.back.join() === "a.example,b.example,c.example" && !got.undo && !got.kept?.length, got);` },
  { js: `R.go("about:blank"); await sleep(600); await PAGE("location.href = 'rove://ui/hide?host=a.example', 1"); await sleep(1200);
    R.newTab(); await TILES(3); const got = { sites: (await NT()).sites, kept: R.settings.hiddenSites };
    return CHECK("a web page sent to hide?: stopped, a.example still a tile", got.sites.includes("a.example") && !got.kept?.length, got);` },
];
