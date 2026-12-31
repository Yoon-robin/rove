// node test/drive.mjs test/reader-page.mjs: an article in reading mode: its words are in Rove's own letters
// (Pretendard, also on a PC without them), set once and not again before the eyes, also after Back and Forward;
// shown all the same when the letters do not come; its title is there once, in Hangul too, and a heading that is
// not the title stays. No network: a local server gives the pages. Each line prints ok or FAIL.
const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
const p = "<p>" + "겨울 아침의 산길은 조용하다. 눈이 쌓인 가지 사이로 해가 들고, 멀리 마을의 연기가 곧게 오른다. ".repeat(6) + "</p>", ten = p.repeat(8);
const P = { ko: ["산길 일기", "<h1>산길  일기</h1>" + ten], site: ["산길 일기 - 겨울 신문", "<h1>산길 일기</h1>" + ten], en: ["A walk in the hills", "<h1>A walk in the hills</h1>" + ten], other: ["산길 일기", "<h2>첫째 날</h2>" + ten], late: ["산길 일기 - 준비", ten + "<h2>산길 일기</h2>" + ten], part: ["서울 - 부산 여행기", "<h2>서울</h2>" + ten], dated: ["산길 일기", "<p>2026년 12월 31일</p><h1>산길 일기</h1>" + ten], strict: ["산길 일기", "<h1>산길 일기</h1>" + ten] };
globalThis.SRV = process.mainModule.require("node:http").createServer((q, s) => { const [t, b] = P[q.url.slice(1)] || ["", ""]; s.writeHead(200, { "content-type": "text/html; charset=utf-8", ...(q.url === "/strict" ? { "content-security-policy": "default-src 'none'; require-trusted-types-for 'script'" } : {}) }); s.end("<!doctype html><title>" + t + "</title><main><article>" + b + "</article></main>"); });
await new Promise((r) => SRV.listen(0, "127.0.0.1", r)); globalThis.WC = R.active.view.webContents;
globalThis.LOOK = () => WC.executeJavaScript("({ words: document.body.innerText, heads: [...document.querySelectorAll('h1, h2')].map((h) => h.textContent.trim()), faces: document.fonts.size, loaded: [...document.fonts].filter((f) => f.status === 'loaded').length, late: [...document.fonts].filter((f) => f.status === 'loading').length, seen: getComputedStyle(document.querySelector('main')).visibility })");
globalThis.READ = async (k) => { await WC.loadURL("http://127.0.0.1:" + SRV.address().port + "/" + k); await sleep(400); await R.read(); await sleep(1300); return LOOK(); };`;
export default [
  { js: H + `await WC.loadURL("http://127.0.0.1:" + SRV.address().port + "/ko"); await sleep(400);
    WC.once("did-navigate", () => WC.mainFrame.executeJavaScript("globalThis.at = []; (function f() { const m = document.querySelector('main'), p = document.querySelector('article p'); if (p && getComputedStyle(m).visibility === 'visible') at.push(p.getBoundingClientRect().height); if (at.length < 40) requestAnimationFrame(f); })()").catch(() => {}));
    await R.read(); await sleep(1500); const g = await LOOK(), heights = [...new Set(await WC.executeJavaScript("at"))];
    return CHECK("in Rove's letters, and the lines are set once", g.loaded > 3 && !g.late && g.seen === "visible" && heights.length === 1, { loaded: g.loaded, late: g.late, heights });` },
  { js: `const h = WC.navigationHistory; h.goBack(); await sleep(700); const page = WC.getURL().startsWith("http:"); h.goForward(); await sleep(1300); const g = await LOOK();
    return CHECK("Back, and Forward again: the same letters", page && g.loaded > 3 && !g.late && g.seen === "visible", { page, loaded: g.loaded, seen: g.seen });` },
  { js: `const got = {}; for (const k of ["ko", "site", "en", "other", "late", "part", "dated", "strict"]) got[k] = (await READ(k)).heads.join(" | ");
    return CHECK("the title once, also in Hangul; another heading stays", got.ko === "산길 일기" && got.site === "산길 일기" && got.en === "A walk in the hills" && got.other === "산길 일기 | 첫째 날" && got.late === "산길 일기 - 준비 | 산길 일기" && got.part === "서울 - 부산 여행기 | 서울" && got.dated === "산길 일기" && got.strict === "산길 일기", got);` },
  { js: `const { dress } = R.reader, url = WC.getURL(); const said = await dress(WC, url, () => Promise.reject(new Error("no letters"))).catch((e) => e.message); WC.reload(); await sleep(1500); const g = await LOOK();
    let let_go; const going = dress(WC, WC.getURL(), () => new Promise((r) => { let_go = r; })); await WC.loadURL("http://127.0.0.1:" + SRV.address().port + "/en"); let_go("body { color: rgb(1, 2, 3) }"); await going; await sleep(200); const colour = await WC.executeJavaScript("getComputedStyle(document.body).color");
    SRV.closeAllConnections?.(); SRV.close(); return CHECK("the letters do not come: said, and the words are there; gone to a site meanwhile: nothing goes into it", said === "no letters" && g.seen === "visible" && g.words.length > 500 && colour === "rgb(0, 0, 0)", { said, seen: g.seen, colour });` },
];
