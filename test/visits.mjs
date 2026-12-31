// node test/visits.mjs: the visits of the account's other Roves (visits.cjs) against RobinCloud's own server on this PC,
// without windows: what one visited the other lists, the server can not read it, and what is deleted on one is deleted on
// all, whoever was away, signed out or locked meanwhile. No network. Without that server beside (test/cloud.cjs) nothing
// is tried. Prints ok or FAIL.
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
const need = createRequire(import.meta.url);
const { cloud } = need("./cloud.cjs"), { visits } = need("../visits.cjs"), { files } = need("../files.cjs"), { keyOf, seal, unseal } = need("../sealed.cjs");
const check = (name, ok, got) => console.log(`${ok ? "ok   " : "FAIL "} ${name}: ${JSON.stringify(got)}`);
const protect = { seal: (s) => `closed:${Buffer.from(s).toString("hex")}`, open: (s) => (s?.startsWith("closed:") ? Buffer.from(s.slice(7), "hex").toString() : null) };

const c = await cloud();
if (!c) { console.log("ok    RobinCloud's server is not on this PC: not tried"); process.exit(0); }
const dir = mkdtempSync(join(tmpdir(), "rove-visits-"));
try {
  const user = randomBytes(64), t0 = Date.now() - 3600e3;
  let id = "";
  const cookie = await c.login("ann");
  const v = (n, at = t0 + n * 1000) => ({ url: `https://made-up.example/${n}`, title: `쪽 ${n}`, at });
  // one Rove
  async function rove(name, list, root = user) {
    const home = mkdtempSync(join(dir, "r-")), r = { home, list, root, sent: [], saved: null, taken: 0, down: false, on: true };
    const ask = async (path, body) => {
      if (r.down || body?.account === "-") return { status: 0, body: null };
      r.sent.push(body);
      const res = await fetch(`${c.origin}/api/rove/${path}`, { method: body ? "POST" : "GET", body: body && JSON.stringify(body), headers: { cookie, "x-robin-rove": "1", "content-type": "application/json" } });
      if (r.lose) { r.lose = false; return { status: 0, body: null }; }
      const got = res.status === 200 ? await res.json() : null;
      if (r.late) await r.late;
      if (r.heard) setImmediate(r.heard); // (the boxes are being unpacked)
      if (!got) r.refused = await res.text().catch(() => res.status);
      return { status: res.status, body: got };
    };
    id ||= (await ask("me")).body.id;
    r.meta = { who: { id }, on: true };
    r.start = () => { r.files?.flush(); r.files = files({ home }); r.t = visits({ of: () => (r.on ? r.meta : null), ask, save() { r.saved = JSON.parse(JSON.stringify(r.meta)); return true; }, protect, name, tell() {}, log(m) { r.log = m; },
      vaultKey: (use, account) => (r.root ? keyOf(r.root, use, account) : null), files: r.files, own: { get() { const got = r.got; r.got = null; got?.(); return r.list; }, keep(f) { r.list = r.list.filter(f); } }, taken() { r.taken++; } }); };
    r.start();
    r.turn = () => r.t.settle({ who: { id: "-" }, untoldVisits: ["-"] }); // everything before it is over
    r.sync = async () => { r.t.vaultOpened(); r.start(); r.t.again(); await r.turn(); }; // as at a start: what is new is told
    r.sees = () => [...r.t.newest()].map((x) => x.title.replace("쪽 ", "")).join();
    r.forget = (n) => { const { url } = v(n); r.list = r.list.filter((x) => x.url !== url); r.t.gone(r.meta, url); };
    r.wipe = () => { r.list = []; r.t.wipe(r.meta); };
    r.disk = () => (existsSync(join(home, "visits.json")) ? readFileSync(join(home, "visits.json"), "utf8") : "");
    return r;
  }
  const all = async (...roves) => { for (const r of roves) await r.sync(); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const A = await rove("집", [v(1), v(2), { url: "file:///C:/secret.txt", title: "쪽 파일", at: t0 + 2500 }, v(4)]), B = await rove("학교", [v(3), v(5)]);

  A.sent.length = 0; A.t.again(); A.t.changed(); A.forget(99); await A.turn();
  check("off till it is turned on: nothing is sent or kept, and the list is this one's own", !A.sent.length && !A.t.state(A.meta).on && !A.disk() && A.sees() === "4,파일,2,1", A.sees());
  A.t.on(); await A.turn(); A.files.flush(); const joined = JSON.parse(A.disk() || "{}").joined; B.t.on(); await B.turn(); await all(A);
  check("turned on is written down, with nothing there yet", joined === true, joined);
  check("turned on: each lists the other's among its own, newest first; files stay here", A.sees() === "5,4,3,파일,2,1" && B.sees() === "5,4,3,2,1", { A: A.sees(), B: B.sees() });
  check("its own list is still its own", A.list.length === 4 && B.list.length === 2, [A.list.length, B.list.length]);
  const server = () => readdirSync(join(c.dir, "rove")).filter((f) => /\.history\.sealed$/.test(f)).map((f) => readFileSync(join(c.dir, "rove", f), "latin1")).join("");
  check("what is sent, and what the server keeps, has no address, title or name", !/made-up|쪽|집|학교/.test(JSON.stringify(A.sent) + server()) && server().length > 100, server().length);

  { const n = A.sent.length; A.t.again(); await A.turn(); const fresh = A.sent.length - n; A.start(); A.t.again(); await A.turn(); const seen = A.taken; await A.sync(); await A.sync();
    check("asked again at once: not asked; nothing new: not drawn again", fresh === 0 && A.taken - seen <= 2 && A.sees() === "5,4,3,파일,2,1", { fresh }); }
  { A.list.push(v(6)); A.t.changed(); await A.turn(); const soon = A.sent.filter((s) => s.box).length; A.t.again(); await A.turn(); check("a visit alone does not send it all at once", A.sent.filter((s) => s.box).length === soon, soon); }
  await all(A, B);
  { const n = A.sent.length; A.start(); let let_go; A.late = new Promise((r) => { let_go = r; }); for (let i = 0; i < 6; i++) { A.t.again(); await wait(20); } A.late = null; let_go(); await A.turn(); await wait(50); await A.turn();
    check("looked at again and again while the server is slow: asked once", A.sent.length - n <= 2, A.sent.length - n); }

  // one address deleted
  A.t.again(); A.forget(3); const here = A.sees(); await wait(2300); await A.turn(); const urls = A.disk(); await all(B);
  check("another one's visit deleted here: gone here at once, and from the one that made it", !/3/.test(here) && !B.list.some((x) => x.title === "쪽 3") && B.sees() === "6,5,4,2,1", { here, B: B.sees() });
  check("what is kept of a deletion does not say the address", !/example\/3"/.test(urls) && Object.keys(JSON.parse(urls).gone).length === 1, Object.keys(JSON.parse(urls).gone));
  B.list.push(v(3, Date.now())); await all(B, A); check("visited again after that: it is there", B.list.some((x) => x.title === "쪽 3") && A.sees().startsWith("3,"), A.sees());

  // both delete without knowing of each other
  A.down = B.down = true; A.forget(1); B.forget(5); await A.turn(); await B.turn(); A.start(); B.start(); A.down = B.down = false; await all(A, B, A);
  check("both deleted something while away: both are gone from both", [A, B].every((r) => !/1|5/.test(r.sees())) && A.sees() === "3,6,4,파일,2" && B.sees() === "3,6,4,2", { A: A.sees(), B: B.sees() });

  { // deleted while RobinPass is signed out, and while the account is
    A.t.forget(A.meta); const none = A.sees(), left = Object.keys(JSON.parse(A.disk()).boxes).length; A.root = null; A.forget(4); const plain = /example\/4/.test(A.disk()); A.start(); A.root = user; await all(A, B);
    check("RobinPass signed out: the others' are not here, and what is deleted then is told later", none === "6,4,파일,2" && left === 0 && !plain && !/4/.test(B.sees()) && A.sees() === "3,6,파일,2", { none, left, plain, B: B.sees() });
    A.on = false; const out = A.sees(); A.forget(6); A.start(); A.on = true; await all(A, B);
    check("the account signed out: the same", !/3/.test(out) && !/6/.test(B.sees()) && B.sees() === "3,2", { out, B: B.sees() }); }

  { // everything deleted on one, while the other is away
    B.down = true; const C = await rove("셋째", [v(7)]); C.t.on(); await C.turn(); C.wipe(); const at = C.sees(); C.lose = true; await wait(2300); await C.turn(); const lost = JSON.parse(C.disk()).wipe;
    C.list.push(v(8, Date.now())); await all(C); B.list.push(v(9, Date.now())); B.down = false; const before = B.list.length; await all(B, A, C);
    check("everything deleted, its answer lost: once, and what came after stays", at === "" && lost > 0 && JSON.parse(C.disk()).wipe === 0 && [A, B, C].every((r) => r.sees() === "9,8"), { at, A: A.sees(), B: B.sees(), C: C.sees(), before });
    // everything deleted while nothing can be sealed
    C.t.forget(C.meta); C.root = null; await wait(5); C.wipe(); C.start(); C.root = user; await all(C, A, B);
    check("everything deleted with RobinPass signed out: gone from all when it is back", [A, B, C].every((r) => r.sees() === ""), [A.sees(), B.sees(), C.sees()]);
    A.list = [v(1, Date.now())]; B.list = [v(2, Date.now() + 1)]; await all(A, B, A); await C.t.off(C.meta);
    check("turned off: nothing of the others' stays here", C.disk() === "" && C.sees() === "" && !C.meta.visits && !C.meta.untoldVisits.length, C.meta); }

  { // one that had visits before it was turned on keeps them; of those deleted elsewhere it does not tell
    A.forget(2); await wait(2300); await A.turn(); await all(B); const D = await rove("넷째", [v(2), v(7), v(1, Date.now())]); D.t.on(); await D.turn(); await all(A);
    check("turned on later: its own stay as they were, and what was deleted does not come back to the others", D.list.length === 3 && !/2|7/.test(A.sees()) && A.sees() === "1,1", { D: D.sees(), A: A.sees() });
    await D.t.off(D.meta); await all(A); check("turned off there: gone from the others", A.sees() === "1", A.sees()); }

  { // the server's disk goes back
    const f = readdirSync(join(c.dir, "rove")).find((x) => /\.history\.sealed$/.test(x)), old = readFileSync(join(c.dir, "rove", f));
    A.list.push(v(3, Date.now())); B.list.push(v(4, Date.now())); await all(A, B, A); A.forget(4); await wait(2300); await A.turn(); await all(B); writeFileSync(join(c.dir, "rove", f), old);
    B.list.push(v(5, Date.now())); await all(A); const F = await rove("여섯째", [v(4, Date.now() - 60e3)]); F.t.on(); await F.turn(); await all(B, A, B);
    check("an old copy of the server's file: what was deleted since stays deleted", [A, B].every((r) => !/4/.test(r.sees())) && /5/.test(A.sees()), { A: A.sees(), B: B.sees() });
    await F.t.off(F.meta); }

  const E = await rove("다섯째", [v(6, Date.now())], randomBytes(64)); { // another vault
    E.t.on(); await E.turn(); const { need: first } = E.t.state(E.meta), sent = E.sent.filter((s) => s.box).length;
    await all(E, A); check("another vault's key: stops and says so, and sends nothing", first === "other" && sent === 0 && E.t.state(E.meta).need === "other" && A.t.state(A.meta).need === "", { first, sent });
    await E.t.start(); await all(E, A); check("새로 시작: only that key's there, and the others stop, their own lists whole", E.t.state(E.meta).need === "" && E.sees() === "6" && A.t.state(A.meta).need === "other" && A.list.length > 0, { E: E.sees(), A: A.t.state(A.meta) });
    A.wipe(); await A.turn(); A.root = B.root = E.root; await all(A, B); await all(E, B);
    check("everything deleted while another key was in the way: it goes when the right vault is open", E.sees() === "" && B.sees() === "", { E: E.sees(), B: B.sees() });
    A.list = [v(1, Date.now())]; await all(A, E); }

  { // everything deleted long ago by one that was away: what others deleted since stays deleted, and what they visited is there
    const G = await rove("일곱째", [v(1, Date.now())], A.root); A.list = []; B.list = []; for (const r of [G]) { r.t.on(); await r.turn(); } await all(A, B, G); G.down = true; G.wipe(); await wait(20);
    const C = await rove("여덟째", [v(3, Date.now()), v(4, Date.now())], A.root); C.t.on(); await C.turn(); C.down = true; await all(B); B.forget(3); B.list.push(v(5, Date.now())); await wait(2300); await B.turn(); await all(A); const disk = (A.files.flush(), A.disk());
    G.down = false; await all(G); await all(B); C.down = false; await all(C, A, G); await all(B);
    check("everything deleted long ago is told only now: what was deleted and visited since stays so", [A, B, C, G].every((r) => r.sees() === "5,4"), [A, B, C, G].map((r) => r.sees()));
    check("one deleted elsewhere is not left in what is kept of the others' here", /example\/4"/.test(disk) && !/example\/3"/.test(disk), disk.length);
    // deleted, and turned off before it was told: with the network, without it, and everything
    G.forget(4); await G.t.off(G.meta); await all(A, C); const one = [A.sees(), C.sees()]; G.t.on(); await G.turn(); await all(G); G.down = true; G.forget(5); await G.t.off(G.meta); const owed = G.saved.untoldVisits.length, words = JSON.stringify(G.saved); G.down = false; await G.t.settle(G.meta); await all(A, B); const two = [A.sees(), B.sees()];
    check("deleted and then turned off: told all the same, also when it could not be then", one.join() === "5,5" && owed === 1 && !/made-up/.test(words) && two.join() === "," && !G.saved.untoldVisits.length && G.disk() === "", { one, owed, two });
    C.list = [v(6, Date.now()), v(7, Date.now())]; await all(C, A); G.t.on(); await G.turn(); G.t.forget(G.meta); G.wipe(); await G.t.off(G.meta); await all(A, C);
    check("everything deleted and then turned off, RobinPass signed out: told", A.sees() === "" && C.sees() === "", [A.sees(), C.sees()]);
    // deleted while away and turned off, and everything was deleted elsewhere before it could be told
    C.list = [v(8, Date.now())]; await all(C, A); G.t.on(); await G.turn(); await all(G); G.down = true; G.forget(8); await G.t.off(G.meta); await wait(5); A.wipe(); await wait(2300); await A.turn(); G.down = false; await G.t.settle(G.meta);
    check("and everything deleted elsewhere before it was told: nothing is owed for ever", !G.saved.untoldVisits.length, G.saved.untoldVisits.length);
    { // an old copy from before anything was deleted
      const f = join(c.dir, "rove", readdirSync(join(c.dir, "rove")).find((x) => /\.history\.sealed$/.test(x))); C.list = [v(9, Date.now())]; await all(C, A); const old = readFileSync(f); A.forget(9); await wait(2300); await A.turn(); writeFileSync(f, old); await all(A, C);
      check("a server's copy from before any deletion: told again", C.sees() === "" && A.sees() === "", { A: A.sees(), C: C.sees() }); }
    { // everything deleted while an answer with the others' is on its way
      C.list = [v(10, Date.now())]; await all(C); let open; A.late = new Promise((r) => { open = r; }); A.start(); A.t.again(); await wait(150); A.wipe(); A.down = true; open(); A.late = null; await A.turn(); A.files.flush();
      check("everything deleted while an answer was on its way: it does not bring the others' back", A.sees() === "" && !/example\/10/.test(A.disk()), A.sees()); A.down = false; await all(A, C); }
    { // everything deleted in the account under another vault's key
      C.list = [v(11, Date.now())]; await all(C, A); const had = A.sees(); C.root = randomBytes(64); C.t.vaultOpened(); await C.turn(); await C.t.start(); await C.turn(); await wait(5); C.wipe(); C.list = [v(12, Date.now() + 5)]; await wait(2300); await C.turn(); await all(C);
      A.start(); A.t.again(); await A.turn(); A.files.flush(); check("everything deleted under another vault's key: the others' go from here too, at once", had === "11" && A.t.state(A.meta).need === "other" && A.sees() === "" && !/example/.test(A.disk()), { had, A: A.sees(), need: A.t.state(A.meta).need }); }
    // deleted while away, and the vault got a new key before it was told
    C.list = [v(8, Date.now())]; await all(C, A); A.down = true; A.forget(8); const root = randomBytes(64); A.root = B.root = C.root = E.root = root; A.t.vaultOpened(); A.down = false; await all(A); if (A.t.state(A.meta).need === "other") await A.t.start(); await all(C, A);
    check("a new key for the vault meanwhile: still told", C.sees() === "" && A.sees() === "", { A: A.sees(), C: C.sees(), need: A.t.state(A.meta).need });
    await C.t.off(C.meta); await all(A, B); A.list = [v(1, Date.now())]; await all(A); }

  { // turned off while a box is on its way
    let open; A.late = new Promise((r) => { open = r; }); A.start(); A.t.again(); await wait(100); const off = A.t.off(A.meta); open(); await off; A.late = null; await A.turn(); await all(B);
    check("turned off while it is telling: gone for the others, and nothing is left here", !A.meta.visits && A.disk() === "" && B.sees() === "", { B: B.sees() }); }

  { // what another Rove says is not taken at its word; and much of it
    A.t.on(); await A.turn(); const { device, kid } = A.meta.visits, key = Buffer.from(protect.open(A.meta.visits.key), "base64"), zlib = need("node:zlib"); let n = Date.now() + 1000; A.files.flush(); const { wiped } = JSON.parse(A.disk());
    const put = async (list, k = key, raw) => { const seq = ++n, z = zlib.brotliCompressSync(raw || JSON.stringify(list), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1 } }).toString("base64");
      return (await fetch(`${c.origin}/api/rove/history`, { method: "POST", headers: { cookie, "x-robin-rove": "1", "content-type": "application/json" }, body: JSON.stringify({ account: id, kid, device, wiped, seq, box: seal({ name: "x", z }, k, [id, "visits", device, String(seq)]) }) })).status; };
    const now = Date.now(), s1 = await put([["javascript:alert(1)", "x", now], ["file:///C:/x", "x", now], ["https://ok.example/", "쪽 내일", now + 9e8], ["https://no.example/", "x", "어제"], ["https://t.example/", null, now - 5]]); await all(B); const web = [...B.t.newest()];
    check("only web addresses with a time come out of a box, none in the future", s1 === 200 && web.length === 2 && web.every((x) => /^https:/.test(x.url) && x.at <= Date.now() && typeof x.title === "string"), web);
    await put([["https://no.example/", "x", now]], randomBytes(32)); await all(B); const wrong = B.sees(), said = B.log; await put(null, key, Buffer.alloc(20e6, " ")); B.log = ""; await all(B);
    check("one that does not open, or unpacks to too much, is left out", wrong === "" && /못 엶/.test(said) && B.sees() === "" && /못 엶/.test(B.log), { said, big: B.log });
    // five thousand visits with long names
    A.list = Array.from({ length: 5000 }, (_, i) => ({ url: `https://made-up.example/${i}/${randomBytes(120).toString("hex")}`, title: `쪽 ${i} ${randomBytes(40).toString("hex")}`, at: now + i })); A.refused = ""; await all(A, B);
    const got = [...B.t.newest()]; check("more than a box holds: the newest of them", A.t.state(A.meta).need === "" && !A.refused && got.length > 800 && got.some((x) => x.url === A.list.at(-1).url) && !got.some((x) => x.url === A.list[0].url), { got: got.length, refused: A.refused }); }
  { // the marks of many visits are made some at a time: what is pressed in between counts
    const many = (from) => Array.from({ length: 4900 }, (_, i) => v(from + i)), K = await rove("열째", many(10_000), A.root); A.list = many(20_000); K.t.on(); await K.turn(); if (K.t.state(K.meta).need) { await K.t.start(); await K.turn(); } await all(A, K);
    const full = [...K.t.newest()].length; K.forget(20_001); const had = full - [...K.t.newest()].length; await wait(2300); await K.turn(); A.list = [...A.list.slice(3), v(30_000)]; await all(A); K.start(); let between = 0; K.got = () => setImmediate(() => { between = [...K.t.newest()].some((x) => x.title === "쪽 30000") ? 0 : 1; K.forget(20_500); K.t.gone(K.meta, v(30_000).url); }); K.t.again(); await K.turn(); K.files.flush(); const there = (n) => [...K.t.newest()].some((x) => x.title === `쪽 ${n}`);
    check("deleted while others' are looked through: gone from them, the rest is there", had === 1 && between === 1 && !there(20_500) && !there(30_000) && !/example\/20500"/.test(K.disk()) && !/example\/30000"/.test(K.disk()) && there(20_501) && there(24_899), { had, between });
    for (const when of ["heard", "got"]) { A.list.push(v(30_001 + A.list.length)); await all(A); K.start(); let off; K.log = ""; const go = () => { K.heard = null; off = K.t.off(K.meta); }; if (when === "heard") K.heard = go; else K.got = () => setImmediate(go); K.t.again(); await K.turn(); await off; await K.turn();
    check(`turned off then (${when}): nothing of the others' is here`, !!off && !K.meta.visits && K.disk() === "" && [...K.t.newest()].length === 4900 && !/못 맞춤/.test(K.log), { left: [...K.t.newest()].length, log: K.log }); K.t.on(); await K.turn(); await all(K); } }
  { // the user goes to another program, and Rove's end (last: the clock is set forward)
    const Z = await rove("끝", [v(1, Date.now())], A.root), boxes = () => Z.sent.filter((s) => s?.box).length, real = Date.now; Z.t.on(); await Z.turn(); if (Z.t.state(Z.meta).need) { await Z.t.start(); await Z.turn(); }
    const visit = (n) => { Z.list.push(v(n, Date.now())); Z.t.changed(); }, n = boxes(); visit(2); await Z.t.away(); const soon = boxes() - n; Date.now = () => real() + 130e3; await Z.t.away(); const later = boxes() - n; await Z.t.away(); await Z.t.away(true); const none = boxes() - n; visit(3); await Z.t.away(true); Date.now = real;
    check("gone to another program: told, every two minutes at most and only what is new; at Rove's end at once", n > 0 && soon === 0 && later === 1 && none === 1 && boxes() - n === 2, { n, soon, later, none, end: boxes() - n });
    let open; Z.late = new Promise((r) => { open = r; }); visit(4); const one = Z.t.away(true); await wait(200); visit(5); const two = Z.t.away(true); open(); Z.late = null; await one; await two; await all(A); const far = (t) => [...A.t.newest()].some((x) => x.title === t); check("a page seen while the last ones were on their way: told too at Rove's end", ["쪽 4", "쪽 5"].every((t) => far(t)), [far("쪽 4"), far("쪽 5")]);
    Z.late = new Promise((r) => { open = r; }); A.list.unshift(v(77)); visit(7); const was = Z.t.away(true); await wait(200); Z.wipe(); open(); Z.late = null; await was; const left = JSON.parse(Z.disk() || "{}").wipe; await Z.t.away(true); await all(A); check("everything deleted while the last ones were on their way: told at Rove's end", left > 0 && !far("쪽 77") && !far("쪽 5"), { left, there: [far("쪽 77"), far("쪽 5")] });
    Z.down = true; visit(6); Date.now = () => real() + 300e3; await Z.t.away(); const at1 = Z.t.state(Z.meta).need; Z.down = false; const m = Z.sent.length; for (let i = 0; i < 5; i++) await Z.t.away(); const asks = Z.sent.length - m; Date.now = real; check("to and fro while the server cannot be reached: not asked each time", asks === 0 && at1 === "away", { asks, at1 }); }
} finally { await c.end().catch(() => {}); rmSync(dir, { recursive: true, force: true }); }
process.exit(0);
