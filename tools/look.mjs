// LOOK=<folder> [ONLY=menu,ask-,…] [SIZE=3440x1440] [ROVE_ARG=--force-device-scale-factor=2] node test/drive.mjs tools/look.mjs: every screen of Rove in every state it
// has, drawn to <folder>/<name>.png to be looked at after a change of design. Made-up tabs, files, logins and
// screens; a site on 127.0.0.1, no network, nothing of the person's own. A state that can't be reached prints MISSING.
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean);
const H = `const need = (m) => process.mainModule.require(m), fs = need("node:fs"), path = need("node:path");
globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
[globalThis.WIDE, globalThis.TALL] = (process.env.SIZE || "1200x760").split("x").map(Number);
globalThis.OUT = path.resolve(process.env.LOOK || "out/look"); fs.mkdirSync(OUT, { recursive: true });
globalThis.DRAW = async (name) => { await sleep(420); await R.shot(path.join(OUT, name + ".png")); };
globalThis.UP = (js) => R.win.webContents.executeJavaScript(js, true); globalThis.OV = (js) => R.overlay.webContents.executeJavaScript(js, true);
globalThis.OPEN = async (what, name) => { R.showOverlay(what); await DRAW(name); R.hideOverlay(); };
const face = (c, l) => "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="' + c + '"/><text x="16" y="23" font-family="Arial" font-weight="700" font-size="20" fill="#fff" text-anchor="middle">' + l + '</text></svg>');
const TEXT = "겨울 아침의 산길은 조용하다. 눈이 쌓인 가지 사이로 해가 들고, 멀리 마을의 연기가 곧게 오른다. ".repeat(4);
const PAGES = { "/": ["#3b6fd4", "산길 일기"], "/film": ["#c2452f", "필름 카메라 고르기"], "/map": ["#2f8f5b", "강원도 지도"], "/music": ["#8a4bc9", "겨울에 듣는 노래"], "/long": ["#c98a1b", "아주 긴 제목이 붙은 글: 눈 오는 날 산에 오르기 전에 챙겨야 할 열두 가지"] };
globalThis.SRV = need("node:http").createServer((q, s) => { const u = new URL(q.url, "http://x"), p = PAGES[u.pathname] || PAGES["/"]; s.setHeader("content-type", "text/html; charset=utf-8");
  s.end('<!doctype html><title>' + p[1] + '</title><link rel="icon" href="' + face(p[0], p[1][0]) + '"><style>body{margin:0;background:#f7f5f0;color:#222;font:17px/1.7 "Malgun Gothic"}main{max-width:660px;margin:48px auto}h1{font-size:32px}</style><main><article><h1>' + p[1] + '</h1>' + ("<p>" + TEXT + "</p>").repeat(7) + '</article></main>'); });
await new Promise((r) => SRV.listen(0, "127.0.0.1", r)); globalThis.SITE = "http://127.0.0.1:" + SRV.address().port;
R.win.setContentSize(WIDE, TALL); await sleep(300);
const day = 864e5, now = Date.now(), put = (list, more) => list.splice(0, list.length, ...more);
const MADE = path.join(process.env.ROVE_HOME, "made"); fs.mkdirSync(MADE, { recursive: true });
for (const f of ["겨울 산행 계획서.pdf", "사진 묶음.zip"]) fs.writeFileSync(path.join(MADE, f), "made up");
globalThis.FILL = () => {
  put(R.history, Array.from({ length: 40 }, (_, i) => ({ url: SITE + Object.keys(PAGES)[i % 5] + "?" + i, title: Object.values(PAGES)[i % 5][1], at: now - (40 - i) * day / 7 })));
  put(R.bookmarks, Object.entries(PAGES).map(([p, [, title]], i) => ({ url: SITE + p, title, at: now - i * day })));
  const d = (id, name, state, more) => ({ id: 9000 + id, url: SITE + "/f", path: path.join(MADE, name), name, state, received: 48e6, total: 120e6, at: now - id * 36e5, ...more });
  put(R.downloads, [d(6, "지운 파일.zip", "completed", { gone: true }), d(5, "취소한 영상.mp4", "cancelled"), d(4, "끊긴 자료.iso", "interrupted", { resumable: true }), d(3, "겨울 산행 계획서.pdf", "completed", { received: 1.4e6 }), d(2, "사진 묶음.zip", "completed"), d(7, "잠깐 멈춘 영상.mov", "progressing", { total: 2.1e9, item: { isPaused: () => true, getCurrentBytesPerSecond: () => 0 } }), d(1, "아주 긴 이름의 동영상 파일 최종 진짜 최종.mp4", "progressing", { item: { isPaused: () => false, getCurrentBytesPerSecond: () => 4.6e6 } })]);
  for (const [i, h] of ["cafe.example.com", "meet.example.com"].entries()) R.grants["https://" + h] = i ? { camera: true, microphone: true } : { location: false, notifications: true };
};
globalThis.EMPTY = () => { for (const l of [R.history, R.bookmarks, R.downloads]) put(l, []); for (const k of Object.keys(R.grants)) delete R.grants[k]; };
globalThis.ASK = async (name, a) => { R.asks.push({ id: 7000 + R.asks.length, tab: R.active, origin: SITE, host: "meet.example.com", what: [], done: [], ...a }); UP("0"); R.win.setContentSize(WIDE, TALL + 1); await sleep(60); R.select(R.active); R.win.setContentSize(WIDE, TALL); await DRAW(name); R.asks.splice(0); R.select(R.active); };
globalThis.V = { state: "open", items: [] };
globalThis.LOGINS = [["가", "산길 일기", "mountain@example.test"], ["나", "산길 일기", "두 번째 계정"], ["다", "필름 사진관", "film@example.test"]].map(([id, name, username], i) => ({ id, name, username, password: "made-up", totp: i < 2 ? "JBSWY3DPEHPK3PXP" : "", uris: [], reprompt: i === 1 }));
Object.assign(R.pass, { status: () => ({ state: V.state, email: "look@example.test", server: "https://pass.test" }), forPage: () => V.items, search: () => V.items, syncedAt: () => now - 3e5,
  withCodes: () => V.items.filter((i) => i.totp), code: (i) => ({ code: "492817", left: 21, period: 30 }), item: (id) => LOGINS.find((i) => i.id === id) || null });
EMPTY();`;
// [name, what to do]; DRAW(name) is called after it unless it draws itself
const LOOKS = [
  ["newtab-empty", ""],
  ["drawer-empty", `for (const p of ["history", "bookmarks", "downloads", "sites", "extensions"]) await OPEN({ kind: "drawer", panel: p }, "drawer-empty-" + p); return;`],
  ["page", `FILL(); R.go(SITE + "/"); await sleep(700); for (const p of ["/film", "/map", "/music", "/long"]) { R.newTab(SITE + p, { background: true }); await sleep(250); } await sleep(500);`],
  ["drawer", `for (const p of ["history", "bookmarks", "downloads", "sites", "extensions"]) await OPEN({ kind: "drawer", panel: p }, "drawer-" + p); return;`],
  ["drawer-more", `R.showOverlay({ kind: "drawer", panel: "bookmarks" }); await sleep(400); await OV("document.querySelector('[data-import], [data-do=import]')?.click()"); await DRAW("drawer-import");
    R.showOverlay({ kind: "drawer", panel: "history" }); await sleep(400); await OV("(() => { const i = document.querySelector('input[type=search]'); i.value = '없는 말'; i.dispatchEvent(new Event('input', { bubbles: true })); })()"); await DRAW("drawer-nothing-found"); R.hideOverlay(); return;`],
  ["menus", `for (const k of ["menu", "settings", "search", "keys", "tabs"]) await OPEN({ kind: k }, k === "menu" ? "menu" : "menu-" + k); return;`],
  ["menu-update", `R.setUpdater(() => ({ state: () => ({ ready: "9.9.9", downloading: null, checking: false, checkedAt: 1, error: "" }), check() {} })); await OPEN({ kind: "menu" }, "menu-update"); R.setUpdater(() => null); return;`],
  ["site", `await OPEN({ kind: "site", x: 170, y: 84 }, "site"); return;`],
  ["suggest", `await UP("(() => { const u = document.getElementById('url'); u.focus(); u.select(); })()"); for (const c of "산길") { R.win.webContents.sendInputEvent({ type: "char", keyCode: c }); await sleep(120); } await DRAW("suggest"); R.hideOverlay(); await UP("document.getElementById('url').blur()"); return;`],
  ["group", `const g = R.groupNew(R.tabs[1]); R.groupAdd(R.tabs[2], g.id); await sleep(300); await DRAW("group"); await OPEN({ kind: "group", id: g.id, x: 260, y: 44 }, "group-edit"); R.groupFold(g.id, true); await DRAW("group-folded"); R.ungroup(g.id); return;`],
  ["pinned", `R.pin(R.tabs[0]); await DRAW("pinned"); R.pin(R.tabs[0]); return;`],
  ["find", `R.setFind(true); await sleep(200); await UP("(() => { const i = document.getElementById('findText') || document.querySelector('.find input'); i.value = '산길'; i.dispatchEvent(new Event('input', { bubbles: true })); })()"); await DRAW("find"); R.setFind(false); return;`],
  ["asks", `await ASK("ask-camera", { kind: "site", what: ["camera", "microphone"] }); await ASK("ask-external", { kind: "site", what: ["external"], scheme: "zoommtg" }); await ASK("ask-download", { kind: "download", what: ["risky"], name: "setup.exe", d: R.downloads[0] });
    await ASK("ask-pass", { kind: "pass", what: ["save"], name: "mountain@example.test", login: {} }); await ASK("ask-extension", { kind: "extension", host: "chromewebstore.google.com", name: "시험 확장", allSites: true, wontBlock: true }); await ASK("ask-welcome", { kind: "welcome", tab: null, host: "Rove", from: "Chrome 128개" }); return;`],
  ["pass", `const P = { kind: "pass", x: WIDE - 200, y: 84 }; for (const s of ["none", "locked"]) { V.state = s; R.select(R.active); await OPEN(P, "pass-" + s); } V.state = "open"; R.select(R.active); await OPEN(P, "pass-empty"); V.items = LOGINS; await OPEN(P, "pass-open");
    R.showOverlay(P); await sleep(400); await OV("document.querySelector('[data-view=codes]').click()"); await DRAW("pass-codes"); R.hideOverlay(); return;`],
  ["share", `const pic = (c) => face(c, "화"); const S = { kind: "share", id: 1, host: "meet.example.com", audio: true, loading: false, screens: [1, 2].map((n) => ({ id: "screen:" + n, name: "화면 " + n, pic: pic("#29496b") })), windows: ["메모장", "사진", "아주 긴 이름의 창 — 겨울 산행 계획서 최종"].map((name, i) => ({ id: "window:" + i, name, pic: pic("#5b3a6e") })), tabs: R.tabs.map((t) => ({ id: t.id, name: t.title, host: "127.0.0.1", favicon: t.favicon, pic: "" })) };
    R.showOverlay(S); await DRAW("share-screens"); await OV("[...document.querySelectorAll('.share [role=tab]')].at(-1).click()"); await DRAW("share-tabs"); R.hideOverlay(); await OPEN({ ...S, screens: [], windows: [], loading: true }, "share-loading"); return;`],
  ["split", `R.splitWith(R.tabs[1]); await sleep(400); await DRAW("split"); R.unsplit(); await OPEN({ kind: "splitdrop", side: "left", id: R.tabs[1].id, was: R.tabs[0].id }, "split-drop"); return;`],
  ["reader", `R.select(R.tabs[0]); await R.lookReadable(R.active); await sleep(600); await R.read(R.active); await sleep(900); await DRAW("reader"); await R.read(R.active); await sleep(600); return;`],
  ["errors", `R.newTab("http://127.0.0.1:9/"); await sleep(900); await DRAW("error-refused"); R.go("https://no-such-host.invalid/a/long/path"); await sleep(1500); await DRAW("error-name"); R.go(SITE + "/map"); await sleep(700); R.active.view.webContents.forcefullyCrashRenderer(); await sleep(900); await DRAW("crashed"); R.closeTab(R.active); return;`],
  ["vertical", `R.setVertical(true); await sleep(400); const g = R.groupNew(R.tabs[1]); R.groupAdd(R.tabs[2], g.id); await DRAW("vertical"); await OPEN({ kind: "menu" }, "vertical-menu"); R.setNarrow(true); await DRAW("vertical-folded"); await OPEN({ kind: "peek", scroll: 0, rect: { x: 0, y: 44, width: 240, height: TALL - 44 } }, "vertical-peek"); R.setNarrow(false); R.setVertical(false); R.ungroup(g.id); return;`],
  ["many", `const n = R.tabs.length; for (let i = 0; i < 22; i++) R.newTab(SITE + Object.keys(PAGES)[i % 5], { background: true }); await sleep(1500); await DRAW("tabs-many"); while (R.tabs.length > n) R.closeTab(R.tabs.at(-1)); return;`],
  ["small", `R.win.setContentSize(480, 320); await sleep(300); await DRAW("small"); R.setVertical(true); await sleep(300); await DRAW("small-vertical"); R.setVertical(false); await sleep(300); await OPEN({ kind: "menu" }, "small-menu"); await OPEN({ kind: "drawer", panel: "downloads" }, "small-drawer"); await ASKSMALL(); R.win.setContentSize(WIDE, TALL); return;`],
  ["private", `const w = R.createWindow({ priv: true }); R.use(w); w.win.setContentSize(WIDE, TALL); await sleep(1200); await DRAW("private-newtab"); await OPEN({ kind: "menu" }, "private-menu"); w.win.close(); await sleep(400); return;`],
];
export default [{ js: H + `globalThis.PAGES = PAGES; globalThis.face = face; globalThis.ASKSMALL = async () => { R.asks.push({ id: 7999, kind: "site", tab: R.active, origin: SITE, host: "meet.example.com", what: ["camera", "microphone"], done: [] }); R.select(R.active); R.win.setContentSize(480, 321); await DRAW("small-ask"); R.setVertical(true); await DRAW("small-ask-vertical"); R.setVertical(false); R.asks.splice(0); };` },
  ...LOOKS.filter(([n]) => !ONLY.length || n === "page" || ONLY.some((o) => n.startsWith(o))).map(([name, js]) => ({ js: `try { await (async () => { ${js}\n await DRAW(${JSON.stringify(name)}); })(); } catch (e) { R.hideOverlay(); return "MISSING ${name}: " + e.message; }` }))];
