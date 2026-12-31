// node test/drive.mjs test/account.mjs: the Robin 계정 in Rove's own window (account.cjs, ui/overlay.js drawAccount),
// against RobinCloud's own server on this PC (test/cloud.cjs; without it, said and ended). Signing in on the page is
// signing in here; the box turns it on and off and signs out; a page can neither ask as Rove nor hear of it; a private
// window has none of it. The rules of telling and taking are account-sync.mjs's. No network. Prints ok or FAIL.
import { createRequire } from "node:module";
import { rmSync } from "node:fs";
const c = await createRequire(import.meta.url)("./cloud.cjs").cloud({ names: true });
c?.server.unref();
process.on("exit", () => { if (c) try { c.server.closeAllConnections(); rmSync(c.dir, { recursive: true, force: true }); } catch { /* the system's temp */ } });
export const env = c ? { ROVE_ACCOUNT: c.origin, OTHER: c.other } : {};

const H = `globalThis.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.CHECK = (name, ok, got) => (ok ? "ok   " : "FAIL ") + name + ": " + JSON.stringify(got);
globalThis.UNTIL = async (f, ms = 6000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(50)) { const v = await f(); if (v) return v; } return null; };
globalThis.BAR = (js) => R.win.webContents.executeJavaScript(js);
globalThis.POP = (js) => R.overlay.webContents.executeJavaScript(js);
globalThis.BOX = () => POP("document.querySelector('.pop.account')?.innerText.replace(/\\\\s+/g, ' ').trim() || ''");
globalThis.PRESS = async (d) => { await POP("document.querySelector('.pop.account [data-do=\\"" + d + "\\"]').click(), 1"); await sleep(150); };
globalThis.AT = process.env.ROVE_ACCOUNT;
globalThis.SIGN = async (user, at = AT) => { const t = R.newTab(at + "/"); await UNTIL(() => t.view.webContents.getURL().startsWith(at) && !t.view.webContents.isLoading());
  return t.view.webContents.executeJavaScript("fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: '" + user + "', password: 'pw-" + user + "' }) }).then((r) => r.status)"); };
globalThis.STAR = (url, title) => { R.bookmarks.push({ url, title, at: Date.now() }); };`;

export default !c ? [{ js: `return "ok    RobinCloud's server is not on this PC: not tried";` }] : [
  { js: H + `await UNTIL(() => R.robin.state().live === "out");
    const bar = await BAR("(() => { const b = document.getElementById('account'); return { hidden: b.hidden, known: b.classList.contains('known'), title: b.title }; })()");
    await BAR("document.getElementById('account').click(), 1"); const box = await UNTIL(BOX);
    await R.shot(process.env.SHOTS ? process.env.SHOTS + "/out.png" : process.env.ROVE_HOME + "/s.png");
    return CHECK("signed out: a button in the toolbar, its box offers to sign in", !bar.hidden && !bar.known && /로그인/.test(box) && R.robin.meta === null, { bar, box });` },
  { js: `const n = R.tabs.length; await PRESS("signin"); const went = await UNTIL(() => R.tabs.length > n && R.active.url.startsWith(AT + "/"));
    const status = await SIGN("ann"); const user = await UNTIL(() => R.robin.state().user);
    const box = await UNTIL(async () => /맞추기/.test(await BOX()) && BOX());
    const bar = await BAR("(() => { const b = document.getElementById('account'); return { face: document.getElementById('face').textContent, known: b.classList.contains('known'), title: b.title }; })()");
    await R.shot(process.env.SHOTS ? process.env.SHOTS + "/in.png" : process.env.ROVE_HOME + "/s.png");
    return CHECK("로그인 opens the account's page; signed in there is signed in here, and the box comes to go on", !!went && status === 200 && user === "ann@yoonrobin.xyz" && bar.known && bar.face === "A" && /맞추기/.test(box || ""), { went, urls: R.tabs.map((t) => t.url), status, user, bar, box });` },
  { js: `STAR("https://made-up.example/1", "하나"); const off = R.robin.meta; await sleep(2500); const none = R.robin.meta === null;
    await PRESS("sync"); const at = await UNTIL(() => R.robin.meta?.since && !R.robin.state().busy); const box = await UNTIL(async () => /방금/.test(await BOX()) && BOX());
    const on = await POP("document.querySelector('.pop.account .rk-switch').getAttribute('aria-checked')");
    await R.shot(process.env.SHOTS ? process.env.SHOTS + "/on.png" : process.env.ROVE_HOME + "/s.png");
    return CHECK("turned on by hand only: the bookmark is in the account", none && off === null && !!at && on === "true" && R.bookmarks[0].v > 0, { none, on, box, marks: R.bookmarks });` },
  // the vault, stood in for by its key only
  { js: `globalThis.OPENED = false; const key = globalThis.KEY = process.mainModule.require("node:crypto").randomBytes(64), { keyOf } = process.mainModule.require("./sealed.cjs"); R.pass.keyFor = (use, account) => (OPENED ? keyOf(key, use, account) : null);
    await PRESS("tabs"); const box = await UNTIL(async () => /RobinPass를 열어야/.test(await BOX()) && BOX());
    await R.shot(process.env.SHOTS ? process.env.SHOTS + "/vault.png" : process.env.ROVE_HOME + "/s.png");
    await PRESS("vault"); const at = await UNTIL(() => POP("!!document.querySelector('.pop.pass')"));
    OPENED = true; R.robin.tabs.vaultOpened(); await UNTIL(() => !R.robin.state().tabs.need); const s = R.robin.state().tabs;
    // the same account's other Rove
    const ask = R.session(), { id } = R.robin.meta.who, { kid } = R.robin.meta.tabs, device = "otherdevice1", { seal } = process.mainModule.require("./sealed.cjs");
    const send = (tabs, seq = Date.now()) => ask.fetch(AT + "/api/rove/tabs", { method: "POST", headers: { "x-robin-rove": "1", "content-type": "application/json" },
      body: JSON.stringify({ account: id, kid, device, seq, box: seal({ name: "학교 PC", tabs }, keyOf(key, "tabs", id), [id, "tabs", device, String(seq)]) }) }).then((r) => r.status);
    const status = await send([{ url: AT + "/far", title: "학교에서 보던 쪽" }, { url: "https://made-up.example/b", title: "둘째" }]);
    R.showOverlay({ kind: "tabs" });
    const list = await UNTIL(() => POP("/학교 PC/.test(document.querySelector('.tabfind')?.innerText) && document.querySelector('.tabfind').innerText.replace(/\\s+/g, ' ')"));
    await R.shot(process.env.SHOTS ? process.env.SHOTS + "/others.png" : process.env.ROVE_HOME + "/s.png");
    await POP("(() => { const i = document.querySelector('#tq'); i.value = '보던 쪽'; i.oninput(); })(), 1"); const found = await POP("[...document.querySelectorAll('.tabfind .item b')].map((b) => b.textContent)");
    const n = R.tabs.length; await POP("document.querySelector('.tabfind .item').click(), 1"); await UNTIL(() => R.tabs.length > n); const went = R.active.url; R.closeTab(R.active);
    return CHECK("열린 탭 맞추기: asks for RobinPass once, then another PC's tabs are in 탭 찾기, found and opened", !!box && !!at && s.on && s.need === "" && status === 200 && !!list && found.join() === "학교에서 보던 쪽" && went === AT + "/far", { box, s, status, list, found, went });` },
  { js: `const w = R.cur, mine = R.createWindow({ priv: true }); await UNTIL(() => !mine.win.webContents.isLoading()); await sleep(600); R.use(mine); // the other window may have become the one in use meanwhile
    const { kid, device } = R.robin.meta.tabs, { id } = R.robin.meta.who; R.newTab("https://made-up.example/private"); await sleep(100); const others = await mine.win.webContents.executeJavaScript("rove.ask('rove:others')");
    const w0 = R.windows.find((x) => !x.private && !x.gone); R.use(w0); R.newTab("https://made-up.example/normal"); R.robin.tabs.again();
    const { keyOf, unseal } = process.mainModule.require("./sealed.cjs"), read = async () => { const got = await (await R.session().fetch(AT + "/api/rove/tabs", { method: "POST", headers: { "x-robin-rove": "1", "content-type": "application/json" }, body: JSON.stringify({ account: id, kid, device: "otherdevice1" }) })).json(), b = got.boxes.find((x) => x.device === device);
      const urls = unseal(b.box, keyOf(KEY, "tabs", id), [id, "tabs", device, String(b.seq)]).tabs.map((t) => t.url); return urls.some((u) => /normal/.test(u)) && urls; };
    const sent = (await UNTIL(read)) || []; R.closeTab(R.active); R.use(R.windows.find((x) => x.private && !x.gone));
    R.win.close(); await sleep(500); R.use(R.windows.find((w) => !w.gone)); R.showOverlay({ kind: "account" }); await UNTIL(BOX); await PRESS("tabs"); await UNTIL(() => !R.robin.state().tabs.on); const box = await BOX();
    return CHECK("a private window sees none of them and is in none; and it is turned off", sent.includes("https://made-up.example/normal") && !sent.some((u) => /private/.test(u)) && Array.isArray(others) && !others.length && !R.robin.meta.tabs && !/RobinPass를/.test(box), { others, box, sent });` },
  { js: `R.history.unshift({ url: "https://made-up.example/here", title: "여기서 본 쪽", at: Date.now() - 60e3 }); await PRESS("visits"); await UNTIL(() => R.robin.meta.visits?.kid && !R.robin.state().visits.need); await sleep(300);
    const { id } = R.robin.meta.who, { kid } = R.robin.meta.visits, device = "otherdevice1", { seal, unseal, keyOf } = process.mainModule.require("./sealed.cjs"), zlib = process.mainModule.require("node:zlib"), key = keyOf(KEY, "visits", id);
    const ask = async (more) => (await R.session().fetch(AT + "/api/rove/history", { method: "POST", headers: { "x-robin-rove": "1", "content-type": "application/json" }, body: JSON.stringify({ account: id, kid, device, wiped: 0, ...more }) })).json();
    const seq = Date.now(), z = zlib.brotliCompressSync(JSON.stringify([["https://faraway.example/lecture", "학교에서 본 강의", Date.now() - 30e3], ["https://faraway.example/two", "학교에서 본 둘째", Date.now() - 40e3]])).toString("base64");
    const put = await ask({ seq, box: seal({ name: "학교 PC", z }, key, [id, "visits", device, String(seq)]) });
    const mine = put.boxes.map((b) => JSON.parse(zlib.brotliDecompressSync(Buffer.from(unseal(b.box, key, [id, "visits", b.device, String(b.seq)]).z, "base64"))).map((v) => v[0])).flat();
    await R.shot(process.env.SHOTS ? process.env.SHOTS + "/switches.png" : process.env.ROVE_HOME + "/s.png");
    await sleep(Math.max(0, 10500 - (Date.now() - seq))); R.showOverlay({ kind: "drawer", panel: "history" });
    const text = () => POP("document.querySelector('.drawer .list')?.innerText.replace(/\\s+/g, ' ') || ''"), list = await UNTIL(async () => /본 강의/.test(await text()) && text());
    await POP("document.querySelector('[data-all]').click(), 1"); await sleep(150); const foot = await POP("document.querySelector('.drawer footer').innerText"); await R.shot(process.env.SHOTS ? process.env.SHOTS + "/history.png" : process.env.ROVE_HOME + "/s.png"); await POP("document.querySelector('[data-no]')?.click(), 1"); await sleep(150);
    await POP("document.querySelector('[data-forget=\\"https://faraway.example/lecture\\"]').click(), 1"); const after = await UNTIL(async () => !/본 강의/.test(await text()) && text()); const told = await UNTIL(async () => (await ask({})).goneRev > 0, 5000);
    const typed = await BAR("new Promise((r) => { rove.on('rove:suggested', (l) => r(l.map((x) => x.title))); rove.send('rove:suggest', '본 둘째', { x: 200, y: 40, width: 400 }, false); setTimeout(r, 3000); })");
    globalThis.FAR = { list, foot, typed, after, told, own: R.history.map((h) => h.title) };
    return CHECK("방문 기록 맞추기: RobinPass open, nothing more is asked; another PC's visits are in the list, and one deleted here is deleted there", R.robin.state().visits.on && mine.includes("https://made-up.example/here") && !mine.some((u) => /private/.test(u)) && /여기서 본 쪽/.test(list || "") && /모든 기기/.test(foot) && /둘째/.test(after || "") && !!told && !!typed?.includes("학교에서 본 둘째") && !R.history.some((h) => /faraway/.test(h.url)), { mine, ...FAR });` },
  { js: `R.hideOverlay(); const t = R.newTab("data:text/html,x"); await sleep(400);
    const page = await R.tabs.find((x) => x.url.startsWith(AT)).view.webContents.executeJavaScript("typeof window.rove");
    const other = await t.view.webContents.executeJavaScript("fetch('" + AT + "/api/rove/me', { credentials: 'include', headers: { 'x-robin-rove': '1' } }).then((r) => 'read ' + r.status, () => 'refused')");
    R.closeTab(t);
    return CHECK("another site's page can not ask as Rove does, and no page hears of the account", page === "undefined" && other === "refused", { page, other });` },
  { js: `await R.robin.run(); const { v, ...b } = R.bookmarks[0];
    // the keys a person uses: Ctrl+D on a page, 이름 바꾸기 and × in the drawer's words
    const send = (name, ...a) => process.mainModule.require("electron").ipcMain.emit(name, { sender: R.win.webContents, senderFrame: R.win.webContents.mainFrame }, ...a);
    send("rove:bookmark-rename", b.url, "새 이름"); const dirty = R.bookmarks[0].d; const told = await UNTIL(() => !R.bookmarks[0].d && R.bookmarks[0].v !== v);
    send("rove:unstar", b.url); const written = R.robin.meta.gone.length; const went = await UNTIL(() => !R.robin.meta.gone.length);
    return CHECK("renamed and taken off here: told within a moment, by itself", dirty === 1 && !!told && written === 1 && !!went && !R.bookmarks.length, { dirty, told, written, went });` },
  { js: `const send = (name, ...a) => process.mainModule.require("electron").ipcMain.emit(name, { sender: R.win.webContents, senderFrame: R.win.webContents.mainFrame }, ...a);
    const h = { "x-robin-rove": "1", "content-type": "application/json" }, ses = R.session();
    // another PC of the same account: the tabs at the left, another search engine; and what no Rove knows
    const { id } = R.robin.meta.who, kept = R.robin.meta.kept;
    const r = await ses.fetch(AT + "/api/rove/sync", { method: "POST", headers: h, body: JSON.stringify({ account: id, since: 0, changes: [{ set: "vertical", value: true, v: kept.vertical.v }, { set: "engine", value: "naver", v: kept.engine.v }, { set: "suggestOff", value: "bad", v: kept.suggestOff.v }, { set: "later", value: 1 }] }) });
    await R.robin.run(); await sleep(600);
    const s = R.snapshot(), shown = await BAR("document.getElementById('side').hidden");
    const got = { status: r.status, vertical: s.vertical, engine: s.engine, shown, off: R.settings.suggestOff, later: R.settings.later };
    send("rove:vertical", false); send("rove:engine", "engine", "google"); await R.robin.run(); await sleep(300);
    return CHECK("settings of another PC are put on here at once, and only what a setting may be", got.vertical === true && got.engine === "Naver" && got.shown === false && Array.isArray(got.off) && got.later === undefined && R.robin.meta.kept.vertical.was === false, got);` },
  { js: `R.createWindow({ priv: true }); await UNTIL(() => R.cur.private && !R.win.webContents.isLoading()); await sleep(600);
    const hidden = await BAR("document.getElementById('account').hidden"), s = R.snapshot().account, pass = R.snapshot().pass.email; const face = await BAR("rove.ask('rove:face')");
    R.win.close(); await sleep(500); R.use(R.windows.find((w) => !w.gone)); await sleep(100);
    return CHECK("a private window has no account, not even its address", hidden === true && s === null && pass === "" && face === "" && R.snapshot().pass.email === "ann@yoonrobin.xyz", { hidden, s, pass, now: R.snapshot().pass.email });` },
  { js: `R.robin.tabs.on(); await UNTIL(() => R.robin.meta.tabs.kid); await R.robin.tabs.look(); globalThis.LEFT = R.robin.meta.tabs;
    STAR("https://made-up.example/2", "둘"); await R.robin.run(); await R.shot(process.env.ROVE_HOME + "/s.png");
    await BAR("document.getElementById('account').click(), 1"); await UNTIL(BOX); await PRESS("leave"); const ask = await BOX(), first = await POP("document.activeElement.dataset.do"); await sleep(300);
    await R.shot(process.env.SHOTS ? process.env.SHOTS + "/leave.png" : process.env.ROVE_HOME + "/s.png");
    await PRESS("leave-clear"); await UNTIL(async () => !(await R.session().cookies.get({ url: AT, name: "cloud_session" })).length); await sleep(400);
    const all = (await R.session().cookies.get({ url: AT })).map((c) => c.name).filter((n) => n === "cloud_session"), cookies = all.length, box = await BOX();
    const FS = process.mainModule.require("node:fs"), left = FS.readdirSync(process.env.ROVE_HOME).filter((f) => /^(account|visits)/.test(f));
    return CHECK("지우고 로그아웃: asked first, then no login, no bookmarks, no file of it", /지우고 로그아웃/.test(ask) && first === "leave-keep" && cookies === 0 && !R.bookmarks.length && !left.length && /로그인/.test(box) && R.settings.vertical === false, { ask, first, all, left, box });` },
  { js: `R.hideOverlay(); await SIGN("ann"); await UNTIL(() => R.robin.state().live === "in"); await sleep(200); const by = !!(await BOX()); R.robin.connect("join"); await R.robin.run(); const back = R.bookmarks.map((b) => b.title);
    const there = (await (await R.session().fetch(AT + "/api/rove/tabs", { method: "POST", headers: { "x-robin-rove": "1", "content-type": "application/json" }, body: JSON.stringify({ account: R.robin.meta.who.id, kid: LEFT.kid, device: "thirddevice" + 1 }) })).json()).boxes.map((x) => x.device);
    await R.session().cookies.remove(AT + "/", "cloud_session"); await UNTIL(() => R.robin.state().live === "out");
    const asks = await UNTIL(() => BAR("document.getElementById('account').classList.contains('asks')")); await BAR("document.getElementById('account').click(), 1"); await UNTIL(BOX); await sleep(300); const box = await BOX();
    await R.shot(process.env.SHOTS ? process.env.SHOTS + "/ended.png" : process.env.ROVE_HOME + "/s.png");
    return CHECK("signed out on the page: it waits, says so, keeps the bookmarks; the box does not come unasked, and 지우고 로그아웃 took this PC's tabs off the server", there.join() === "otherdevice1" && !by && back.join() === "둘" && !!asks && /다시 로그인/.test(box) && R.bookmarks.length === 1, { by, back, asks, box, there });` },
  { js: `await SIGN("bob"); await UNTIL(() => R.robin.state().other); R.showOverlay({ kind: "account" }); await UNTIL(BOX); await sleep(400); const box = await BOX();
    await R.shot(process.env.SHOTS ? process.env.SHOTS + "/other.png" : process.env.ROVE_HOME + "/s.png");
    // what is deleted here meanwhile is this PC's to lose, not that account's other Roves'
    const { ipcMain } = process.mainModule.require("electron"), e = { sender: R.win.webContents, senderFrame: R.win.webContents.mainFrame };
    R.robin.meta.visits = { device: "thisdevice00" }; const all = R.snapshot().allVisits; ipcMain.emit("rove:forget", e, "https://made-up.example/here"); ipcMain.emit("rove:forget-all", e); await sleep(300);
    const wrote = process.mainModule.require("node:fs").existsSync(process.env.ROVE_HOME + "/visits.json"), gone = R.history.length; delete R.robin.meta.visits;
    if (all || wrote || gone) return CHECK("another account signed in: what is deleted is deleted here only", false, { all, wrote, gone });
    return CHECK("another account signs in: nothing goes to it till it is chosen", /ann@yoonrobin\\.xyz 것이에요/.test(box) && /합치기/.test(box) && R.robin.meta.who.user === "ann@yoonrobin.xyz", box);` },
  // our other service alone knows this browser: as with Mail, where most sign in
  { js: `R.hideOverlay(); await R.robin.leave(false); await sleep(900); const out = R.robin.state().live; R.robin.meta.visits = { device: "thisdevice00" }; const all = R.snapshot().allVisits; delete R.robin.meta.visits; // (that other account gone again: still so)
    const status = await SIGN("ann", process.env.OTHER);
    const user = await UNTIL(() => R.robin.state().user), jar = (await R.session().cookies.get({})).filter((c) => /_session$/.test(c.name)).map((c) => c.name + "@" + c.domain).sort();
    await R.robin.leave(false); const rest = (await R.session().cookies.get({})).filter((c) => /_session$/.test(c.name)).length; await sleep(900); await R.robin.look(); const after = R.robin.state();
    const page = await R.active.view.webContents.executeJavaScript("fetch('/api/sso/note', { method: 'POST' }).then((r) => r.status)");
    return CHECK("signed in at another of our services only: signed in here too, and signed out stays so", out === "out" && status === 200 && user === "ann@yoonrobin.xyz" && jar.join() === "ai_session@ai.rove.localhost,cloud_session@cloud.rove.localhost" && !rest && !all && after.live === "out" && !after.user, { out, all, status, user, jar, rest, after: after.live, page });` },
  // what could not be matched is said once: by its own line, or by the one above when it is the same trouble
  { js: `R.showOverlay({ kind: "account" }); await UNTIL(BOX); const line = (fail) => POP("(() => { state.account = { ...state.account, user: 'ann@yoonrobin.xyz', display: 'ann', live: 'in', on: true, at: Date.now(), fail: '" + fail + "', tabs: { on: true, need: 'away' }, visits: { on: true, need: '' } }; drawAccount(); return [...document.querySelectorAll('.pop.account small.line')].map((l) => l.innerText).join(' | '); })()");
    const got = { "": await line(""), full: await line("full"), server: await line("server") };
    return CHECK("the open tabs could not be matched: said, once", got[""] === "방금 맞췄어요 | 맞추지 못했어요" && got.full === "계정이 가득 찼어요 | 맞추지 못했어요" && got.server === "맞추지 못했어요", got);` },
];
