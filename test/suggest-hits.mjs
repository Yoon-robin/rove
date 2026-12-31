// node test/drive.mjs test/suggest-hits.mjs: in the address bar's suggestions the words typed are marked
// where a history or bookmark row's title or site has them (B-505, as docs.neverlose.cc's search):
// any case, each word, more than once; a title with < & in it stays text; the search row (the typed
// text itself) is not marked. The history is put in directly; no network. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.TYPE = async (q) => { await R.win.webContents.executeJavaScript("(() => { const u = document.getElementById('url'); u.dispatchEvent(new FocusEvent('focus')); u.value = " + JSON.stringify(q) + "; u.dispatchEvent(new Event('input')); return 1; })()"); await sleep(900);
  return R.overlay.webContents.executeJavaScript("[...document.querySelectorAll('.suggest a')].map((a) => ({ title: a.querySelector('b').textContent, hits: [...a.querySelectorAll('.hit')].map((h) => h.textContent), html: a.querySelector('b').innerHTML, colour: a.querySelector('.hit') ? getComputedStyle(a.querySelector('.hit')).color : '' }))"); };
const now = Date.now();
R.history.splice(0, R.history.length,
  { url: "https://code.example/Notes?q=" + "x".repeat(400), title: "C++ (A.B) [초안]", at: now - 5000 },
  { url: "https://code.example/other", title: "Cxx AxB", at: now - 4000 },
  { url: "https://news.example/a", title: "Rove <b>&amp; ROVE notes</b>", at: now - 3000 },
  { url: "https://github.com/Yoon-robin/rove", title: "rove 저장소 GitHub", at: now - 1000 });`;
export default [
  { js: H + `R.go("about:blank"); await sleep(600); const rows = await TYPE("ROVE"); const notes = rows.find((r) => r.title.startsWith("Rove <b>"));
    return CHECK("any case, every time: Rove and ROVE in one title", JSON.stringify(notes?.hits) === JSON.stringify(["Rove", "ROVE"]), rows);` },
  { js: `const rows = await TYPE("rove 저장소"), repo = rows.find((r) => r.title === "rove 저장소 GitHub");
    return CHECK("two words: each marked", JSON.stringify(repo?.hits) === JSON.stringify(["rove", "저장소"]), rows);` },
  { js: `const rows = await TYPE("rove"), notes = rows.find((r) => r.title.startsWith("Rove <b>"));
    return CHECK("a title with < and & in it: still text, nothing made of it", notes?.title === "Rove <b>&amp; ROVE notes</b>" && !/<b>/.test(notes.html.replace(/<span class="hit">|<\\/span>/g, "")), notes);` },
  { js: `const rows = await TYPE("rove 저장소"), search = rows.find((r) => r.title === "rove 저장소");
    return CHECK("the search row, the typed text itself: not marked", search && !search.hits.length, rows.map((r) => r.title));` },
  { js: `const found = async (q) => (await TYPE(q)).slice(1).map((r) => r.title), got = { signs: await found("c++ (a.b) ["), dot: await found("a.b"), address: await found("example/notes?Q="), back: await found("\\\\"), across: await found("other cxx") };
    return CHECK("signs are the signs themselves, in any case", got.signs.join() === "C++ (A.B) [초안]" && got.dot.join() === "C++ (A.B) [초안]" && got.address.join() === "C++ (A.B) [초안]" && !got.back.length && got.across.join() === "Cxx AxB", got);` },
  { js: `const long = await TYPE("HTTPS://code.example/notes?q=" + "x".repeat(400)), page = await TYPE("가나다 ".repeat(20000));
    return CHECK("a very long address, and a whole page pasted", long.some((r) => r.title === "C++ (A.B) [초안]") && page.length === 1, { long: long.map((r) => r.title.slice(0, 20)), page: page.length });` },
  { js: `const rows = await TYPE("rove"), repo = rows.find((r) => r.title === "rove 저장소 GitHub");
    return CHECK("marked in the accent colour", /^rgb/.test(repo?.colour || "") && repo.colour !== "rgb(0, 0, 0)", repo);` },
];
