// node test/open-tabs.mjs: the open tabs of the account's other Roves (open-tabs.cjs, sealed.cjs, vault.cjs keyFor)
// against RobinCloud's own server on this PC, without windows: what one has open the other finds, the server can not
// read it, another vault's key stops instead of wiping, and what was turned off does not come back. No network.
// Without that server beside (test/cloud.cjs) only the sealing and the vault are tried. Prints ok or FAIL.
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
const need = createRequire(import.meta.url);
const { cloud } = need("./cloud.cjs"), { openTabs } = need("../open-tabs.cjs"), { keyOf, kidOf, seal, unseal } = need("../sealed.cjs");
const { vault, masterKey, stretch, encrypt } = need("../vault.cjs");
const check = (name, ok, got) => console.log(`${ok ? "ok   " : "FAIL "} ${name}: ${JSON.stringify(got)}`);
const throws = (f) => { try { f(); return false; } catch { return true; } };
const dir = mkdtempSync(join(tmpdir(), "rove-open-tabs-"));
// Windows' own sealing, stood in for: not the key itself on the disk
const protect = { seal: (s) => `closed:${Buffer.from(s).toString("hex")}`, open: (s) => (s?.startsWith("closed:") ? Buffer.from(s.slice(7), "hex").toString() : null) };

{
  const root = randomBytes(64), key = keyOf(root, "tabs", "ann"), box = seal({ name: "집", tabs: [] }, key, ["ann", "tabs", "a", "1"]);
  const last = Buffer.from(box, "base64"); last[last.length - 1] ^= 1;
  const cut = Buffer.from(box, "base64").subarray(0, 20).toString("base64");
  check("sealed: opens with its key and its place only, whole only", unseal(box, key, ["ann", "tabs", "a", "1"]).name === "집"
    && [["bob", "tabs", "a", "1"], ["ann", "tabs", "b", "1"], ["ann", "tabs", "a", "2"]].every((about) => throws(() => unseal(box, key, about)))
    && throws(() => unseal(last.toString("base64"), key, ["ann", "tabs", "a", "1"])) && throws(() => unseal(cut, key, ["ann", "tabs", "a", "1"])), box.length);
  const kids = [key, keyOf(root, "history", "ann"), keyOf(root, "tabs", "bob"), keyOf(randomBytes(64), "tabs", "ann")].map(kidOf);
  check("a key for each use, account and vault", new Set(kids).size === 4 && kids.every((k) => /^[\w-]{16}$/.test(k)) && kidOf(keyOf(root, "tabs", "ann")) === kids[0], kids);
  const size = (n) => seal("x".repeat(n), key, []).length;
  check("a box's length says little", size(10) === size(3000) && size(3000) < size(5000), [size(10), size(3000), size(5000)]);
}

{
  // a vault of made-up keys, and the server's four answers
  const email = "rove@example.test", password = "made-up", kdf = { type: 0, iterations: 600000, memory: 0, parallelism: 0 }, user = randomBytes(64);
  const under = async (p) => encrypt(user, stretch(await masterKey(p, email, kdf)));
  let now = await under(password), down = false, synced = 0;
  const json = (o) => new Response(JSON.stringify(o));
  const v = vault({ file: join(dir, "pass.json"), protect, server: "https://pass.test", synced: () => { synced++; }, async fetch(url) {
    if (/prelogin/.test(url)) return json({ kdf: 0, kdfIterations: 600000 });
    if (/connect\/token/.test(url)) return json({ access_token: "t", refresh_token: "r", expires_in: 3600, key: now });
    if (down) throw new Error("offline");
    return json({ profile: { id: "me", key: now }, ciphers: [] });
  } });
  const has = () => v.keyFor("tabs", "ann")?.toString("hex") || null, want = keyOf(user, "tabs", "ann").toString("hex");
  const before = has(); await v.login(email, password); const open = has(); v.lock(); const locked = has();
  check("the vault gives a key while it is open only, and says when", before === null && open === want && locked === null && synced === 1, { synced });
  down = true; const r = await v.unlock(password), unseen = has(); down = false; await v.sync(); const seen = has();
  check("opened without the network: no key till the server was heard", r.ok && !!r.offline && unseen === null && seen === want, r);
  now = await under("changed elsewhere"); await v.sync(); const stale = has(); v.lock(); await v.unlock("changed elsewhere");
  check("its password changed elsewhere: no key of the old one, and again once it is opened anew", stale === null && has() === want, stale === null);
}

const c = await cloud();
if (!c) { console.log("ok    RobinCloud's server is not on this PC: not tried"); rmSync(dir, { recursive: true, force: true }); process.exit(0); }
try {
  const user = randomBytes(64);
  let id = "";
  // one Rove
  async function rove(name, tabs, root = user) {
    const cookie = await c.login("ann"), r = { tabs, root, sent: [], saved: null, told: 0, down: false, on: true };
    const ask = async (path, body) => {
      if (r.down) return { status: 0, body: null };
      r.sent.push(body);
      const res = await fetch(`${c.origin}/api/rove/${path}`, { method: body ? "POST" : "GET", body: body && JSON.stringify(body), headers: { cookie, "x-robin-rove": "1", "content-type": "application/json" } });
      if (r.late) { await r.late; }
      return { status: res.status, body: res.status === 200 ? await res.json() : null };
    };
    id ||= (await ask("me")).body.id;
    r.meta = { who: { id }, on: true };
    r.start = () => { r.t = openTabs({ of: () => (r.on ? r.meta : null), ask, save() { r.saved = JSON.parse(JSON.stringify(r.meta)); return true; }, protect, name, tell() { r.told++; }, log(m) { r.log = m; },
      vaultKey: (use, account) => (r.root ? keyOf(r.root, use, account) : null), list: () => r.tabs }); };
    r.start();
    r.sees = async () => (await r.t.look()).map((o) => `${o.name}: ${o.tabs.map((t) => t.title).join()}`);
    r.done = () => r.t.look(); // everything before it is over
    return r;
  }
  const tab = (n) => ({ url: `https://made-up.example/${n}`, title: `쪽 ${n}` });
  const files = () => readdirSync(join(c.dir, "rove")).filter((f) => /\.tabs\.sealed$/.test(f));

  const A = await rove("집", [tab(1), { url: "file:///C:/secret.txt", title: "파일" }, { url: "rove://home", title: "새 탭" }, tab(2)]), B = await rove("학교", [tab(3)]);
  A.sent.length = 0; A.t.again(); A.t.changed(); await A.done();
  check("off till it is turned on: nothing is sent", !A.sent.length && !A.t.state(A.meta).on, A.t.state(A.meta));
  A.t.on(); await A.done(); B.t.on(); await B.done();
  const seenB = await B.sees();
  check("turned on: the other finds its web pages, and not its own", seenB.join("|") === "집: 쪽 1,쪽 2" && A.t.state(A.meta).need === "", seenB);
  const wire = JSON.stringify(A.sent), disk = JSON.stringify(A.saved);
  check("neither what is sent nor what is kept here has an address, a name or the key", [wire, disk].every((s) => !/made-up|쪽|집/.test(s) && !s.includes(keyOf(user, "tabs", id).toString("base64"))) && /closed:/.test(disk), A.sent[0] && Object.keys(A.sent[0]));

  const box1 = A.sent.find((s) => s.box), urls = unseal(box1.box, keyOf(user, "tabs", id), [id, "tabs", box1.device, String(box1.seq)]).tabs.map((t) => t.url);
  check("files and Rove's own pages are not even sent", urls.length === 2 && urls.every((u) => /^https:/.test(u)), urls);
  B.on = false; const nobody = await B.sees(); B.on = true; const again = await B.sees(), gone = B.t.look(); B.on = false; const during = await gone; B.on = true;
  check("signed out: nothing of the others' is given out, nor to who asked before", !nobody.length && again.length === 1 && !during.length, { nobody, again, during });
  { // a page that changes its title all the time
    const count = () => A.sent.filter((s) => s.box).length, n = count(); A.tabs[0].title = "(1) 쪽 1"; A.t.again(); await A.done(); const same = count() === n; A.tabs[0].title = "쪽 1";
    check("a title alone does not send it at once", same, count() - n);
  }

  // turned back on at the next start, with the vault locked
  A.root = null; A.start(); A.tabs = [tab(4)]; A.t.again(); await A.done();
  B.start(); const next = await B.sees();
  check("started again with the vault locked: goes on", next.join("|") === "집: 쪽 4" && A.t.state(A.meta).need === "", next);
  const n = A.sent.filter((s) => s.box).length; A.t.again(); await A.done();
  check("nothing changed: not sent again", A.sent.filter((s) => s.box).length === n, n);
  A.tabs = null; A.t.again(); await A.done(); B.start(); const kept = await B.sees();
  check("no window left to say: what it had stays there", kept.join("|") === "집: 쪽 4", kept);
  A.tabs = [tab(4)];

  // without the network, and back
  A.down = true; A.tabs = [tab(5)]; A.t.again(); await A.done(); const away = A.t.state(A.meta).need;
  A.down = false; A.t.again(); await A.done(); B.start(); const back = await B.sees();
  check("no network: tried again later", away === "away" && A.t.state(A.meta).need === "" && back.join("|") === "집: 쪽 5", { away, back });

  // this PC's clock put back by years: still taken
  const real = Date.now; A.start(); Date.now = () => real() - 9e10; A.tabs = [tab(6)]; A.t.again(); await A.done(); Date.now = real; B.start(); const clock = await B.sees();
  check("a clock gone back does not stop it", clock.join("|") === "집: 쪽 6", clock);

  // a third one, whose vault is another
  const C = await rove("셋째", [tab(9)], randomBytes(64)); C.t.on(); await C.done();
  B.start(); const safe = await B.sees(), sees = await C.sees();
  check("another vault's key: stops and says so, and the others' stay", C.t.state(C.meta).need === "other" && !sees.length && safe.join("|") === "집: 쪽 6", { need: C.t.state(C.meta).need, safe });
  const boxes = () => C.sent.filter((s) => s.box).length, count = boxes(); C.tabs = [tab(10)]; C.t.changed(); C.t.again(); await new Promise((r) => setTimeout(r, 2200)); await C.done();
  check("and sends no more by itself", boxes() === count && C.t.state(C.meta).need === "other", boxes() - count);
  C.root = user; C.t.vaultOpened(); await C.done(); const joined = await C.sees();
  check("the right vault opened: goes on with them", C.t.state(C.meta).need === "" && joined.length === 2, joined);
  C.root = randomBytes(64); C.t.forget(C.meta); const forgot = { need: C.t.state(C.meta).need, key: C.saved.tabs.key };
  C.t.vaultOpened(); await C.done(); const stopped = C.t.state(C.meta).need; await C.t.start(); C.start(); const alone = await C.sees(); A.tabs = [tab(7)]; A.t.again(); await A.done(); const halted = A.t.state(A.meta).need;
  { // told already as they are, when another began anew: 새로 시작 sends them all the same
    A.root = B.root = randomBytes(64); A.t.vaultOpened(); await A.done(); const need = A.t.state(A.meta).need; await A.t.start(); const mine = A.t.state(A.meta).need, k = A.root;
    C.root = randomBytes(64); C.t.forget(C.meta); C.t.vaultOpened(); await C.done(); await C.t.start(); A.t.look(); await A.done(); const lost = A.t.state(A.meta).need; await A.t.start(); C.start(); await C.sees();
    check("새로 시작 with nothing changed here since: begins anew all the same", need === "other" && mine === "" && lost === "other" && A.t.state(A.meta).need === "" && C.t.state(C.meta).need === "other", { need, mine, lost });
    C.root = k; C.t.vaultOpened(); await C.done();
  }
  check("signed out of RobinPass the key is gone from here", forgot.need === "vault" && forgot.key === null, forgot);
  check("새로 시작: only what is sealed with the new one is there, and the others stop", stopped === "other" && C.t.state(C.meta).need === "" && !alone.length && halted === "other", { stopped, halted, alone });
  B.start(); await B.done(); B.t.vaultOpened(); await B.done();

  // turned off while a box is on its way, and one sent before comes after
  let open; A.late = new Promise((r) => { open = r; }); A.tabs = [tab(8)]; A.t.again(); await new Promise((r) => setTimeout(r, 100));
  const was = A.meta.tabs, off = A.t.off(A.meta); A.on = false; open(); await off; A.late = null;
  const last = A.sent.filter((s) => s.box).at(-1), r = await fetch(`${c.origin}/api/rove/tabs`, { method: "POST", body: JSON.stringify(last), headers: { cookie: await c.login("ann"), "x-robin-rove": "1", "content-type": "application/json" } });
  const late = await r.json(); C.start(); const left = await C.sees();
  check("turned off: gone for the others, and what was sent before does not bring it back", !A.meta.tabs && !!was && late.late > 0 && !left.some((s) => /집/.test(s)), { late, left });
  check("the server's file is one, apart from the bookmarks', and has none of it", files().length === 1 && !/made-up|쪽/.test(readFileSync(join(c.dir, "rove", files()[0]), "latin1")), files());

  { // two on the same new key, when a third began anew with it: goes on by itself. And a vault given a new key
    const root = randomBytes(64); A.on = true; A.meta.tabs = undefined; A.root = root; A.t.on(); await A.done(); const need = A.t.state(A.meta).need;
    const F = await rove("여섯째", [tab(6)], root); F.t.on(); await F.done(); await F.t.start(); A.t.again(); await new Promise((r) => setTimeout(r, 400)); const goes = A.t.state(A.meta).need, both = await F.sees();
    check("the key that was in the way is gone: goes on by itself", need === "other" && goes === "" && both.length === 1, { need, goes, both });
    const before = A.meta.tabs.kid; A.root = randomBytes(64); A.t.vaultOpened(); await A.done();
    check("the vault got a new key: the old one is used no more, and it asks", A.meta.tabs.kid !== before && A.t.state(A.meta).need === "other", A.t.state(A.meta));
    A.root = F.root = C.root; for (const r of [A, F]) { r.t.vaultOpened(); await r.done(); } await F.t.start(); for (const r of [C, B]) { r.start(); r.t.again(); await r.done(); } await A.t.off(A.meta); A.on = false; await F.t.off(F.meta); F.on = false;
  }
  { // 새로 시작 pressed, and another vault opened before its turn came: it was not said for that one's key
    const E = await rove("다섯째", [tab(1)], randomBytes(64)); E.t.on(); await E.done(); const need = E.t.state(E.meta).need;
    E.t.look(); const said = E.t.start(); E.root = randomBytes(64); E.t.forget(E.meta); E.t.vaultOpened(); await said; await E.done(); C.start(); const left = await C.sees();
    check("새로 시작 does not go over to another key", need === "other" && E.t.state(E.meta).need === "other" && left.length === 1 && !E.sent.some((s) => s.over), { need, left });
    // two boxes owed at once
    E.root = C.root; E.t.vaultOpened(); await E.done(); E.down = true; await E.t.off(E.meta); E.down = false; E.t.on(); await E.done(); E.down = true; await E.t.off(E.meta); E.down = false; const owed = E.saved.untold.length;
    await E.t.settle(E.meta); C.start(); const after = await C.sees();
    check("turned off twice without the network: both boxes go", owed === 2 && !E.saved.untold.length && after.length === 1, { owed, after });
  }
  // turned off without the network: taken away when there is one again
  B.start(); B.down = true; await B.t.off(B.meta); const owed = B.saved.untold?.length; B.down = false; C.start(); const still = (await C.sees()).length; await B.t.settle(B.meta); C.start(); const over = (await C.sees()).length;
  check("turned off while the server can not be told: its box goes later", owed === 1 && still === 1 && over === 0 && !B.meta.untold.length && !B.saved.untold.length, { owed, still, over });
  // what another Rove says is not taken at its word
  const D = await rove("넷째", [], C.root); D.tabs = [tab(1)]; D.t.on(); await D.done();
  const { device, kid } = D.meta.tabs, key = Buffer.from(protect.open(D.meta.tabs.key), "base64"), seq = Date.now() + 1000;
  const put = async (value, k = key) => fetch(`${c.origin}/api/rove/tabs`, { method: "POST", headers: { cookie: await c.login("ann"), "x-robin-rove": "1", "content-type": "application/json" },
    body: JSON.stringify({ account: id, kid, device, seq: seq + (put.n = (put.n || 0) + 1), box: seal(value, k, [id, "tabs", device, String(seq + put.n)]) }) });
  await put({ name: "넷째", tabs: [{ url: "javascript:alert(1)", title: "x" }, { url: "file:///C:/x", title: "x" }, { url: "https://ok.example/", title: "ok" }] });
  C.start(); const web = await C.t.look();
  await put({ name: "넷째", tabs: [tab(1)] }, randomBytes(32)); C.start(); const broken = await C.sees();
  check("only web addresses come out of a box; one that does not open is left out", web.flatMap((o) => o.tabs).filter((t) => !/^https:/.test(t.url)).length === 0 && web.some((o) => o.tabs[0]?.title === "ok") && !broken.some((s) => /넷째/.test(s)) && /못 엶/.test(C.log), { web, broken });
} finally { await c.end().catch(() => {}); rmSync(dir, { recursive: true, force: true }); }
process.exit(0);
