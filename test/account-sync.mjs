// node test/account-sync.mjs: two Roves on one account (account.cjs and sync.cjs with their own files on the disk, no
// windows) against RobinCloud's own server on this PC. What one does comes to the other, and nothing is lost or comes
// back from a power cut, a lost answer, a backup put back, a change of account or a full disk. No network.
// Without that server beside (test/cloud.cjs) it says so and ends. Prints ok or FAIL.
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const need = createRequire(import.meta.url);
const { cloud } = need("./cloud.cjs"), { account } = need("../account.cjs"), { files } = need("../files.cjs");

const check = (name, ok, got) => console.log(`${ok ? "ok   " : "FAIL "} ${name}: ${JSON.stringify(got)}`);
const c = await cloud();
if (!c) { console.log("ok    RobinCloud's server is not on this PC: not tried"); process.exit(0); }
const root = mkdtempSync(join(tmpdir(), "rove-account-"));
const page = (n) => `https://made-up.example/${n}`;
let clock = 1000;

// one Rove: started from what its folder has, with a browser's cookie jar
function rove(name, jar = { cookie: "" }) {
  const home = join(root, name);
  mkdirSync(home, { recursive: true });
  const array = (v) => v.every((x) => typeof x?.url === "string");
  const f = files({ home, copied: { "bookmarks.json": array, "settings.json": () => true, "account.json": (v) => typeof v.who?.id === "string" } });
  const r = { home, jar, files: f, bookmarks: f.load("bookmarks.json", []), settings: f.load("settings.json", { vertical: false, engine: null }), full: false, before: null, after: null, sent: [] };
  const ses = {
    async fetch(url, o) {
      const { signal, credentials, cache, ...rest } = o;
      if (r.before) await r.before(url);
      r.sent.push({ url, body: o.body?.[0] === "{" ? JSON.parse(o.body) : undefined, idle: !!o.headers["x-robin-idle"] });
      const res = await fetch(url, { ...rest, headers: { ...o.headers, cookie: [jar.cookie, jar.other].filter(Boolean).join("; "), "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/148" } });
      const set = res.headers.get("set-cookie");
      if (set) jar[/^ai/.test(set) ? "other" : "cookie"] = /Max-Age=0/.test(set) ? "" : set.split(";")[0];
      if (r.after) await r.after(url, res);
      return res;
    },
    cookies: { on() {}, async get() { return [jar.cookie, jar.other].filter(Boolean).map((x) => ({ name: x.split("=")[0], domain: "127.0.0.1", secure: false })); },
      async remove(_url, n) { for (const k of ["cookie", "other"]) if (jar[k]?.startsWith(`${n}=`)) jar[k] = ""; } },
  };
  r.a = account({ origin: c.origin, ses, files: f, lost: f.lost, tell() {}, log() {},
    bookmarks: { get: () => r.bookmarks, set(list, deleted) { r.bookmarks = list; if (r.full) { f.save("bookmarks.json", r.disk("bookmarks.json") || [], true); return false; } const ok = f.save("bookmarks.json", list, true); if (deleted) f.renewCopies("bookmarks.json"); return ok; } },
    settings: { get: () => ({ ...r.settings }), set(v) { Object.assign(r.settings, v); return f.save("settings.json", r.settings, true); } } });
  r.star = (n, title = `쪽 ${n}`) => { r.bookmarks.push({ url: page(n), title, at: ++clock, k: `made-${++clock}` }); f.save("bookmarks.json", r.bookmarks, true); };
  r.unstar = (n) => { r.a.removed(r.bookmarks.filter((b) => b.url === page(n))); r.bookmarks = r.bookmarks.filter((b) => b.url !== page(n)); f.save("bookmarks.json", r.bookmarks, true); f.renewCopies("bookmarks.json"); };
  r.rename = (n, title) => { const b = r.bookmarks.find((x) => x.url === page(n)); b.title = title; b.d = 1; f.save("bookmarks.json", r.bookmarks, true); };
  r.has = () => r.bookmarks.map((b) => b.title);
  r.disk = (n) => { try { return JSON.parse(readFileSync(join(home, n), "utf8")); } catch { return null; } };
  return r;
}
const join1 = async (name, jar, as = "join") => { const r = rove(name, jar); await r.a.look(); r.a.connect(as); await r.a.run(); return r; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fresh = async () => { await c.end().catch(() => {}); return Object.assign(c, await cloud()); }; // sign-ins are counted, and an empty account is wanted

try {
  {
    const A = rove("a", { cookie: await c.login("ann") }), B = rove("b", { cookie: await c.login("ann") });
    A.star(1); A.star(2); B.star(3);
    await A.a.look(); await B.a.look();
    check("signed in on the web is signed in here, and nothing is sent before it is turned on", A.a.state().user === "ann@yoonrobin.xyz" && !A.a.state().on && !A.sent.some((s) => s.body), A.a.state());
    A.settings.vertical = true;
    A.a.connect("join"); await A.a.run(); B.a.connect("join"); await B.a.run(); await A.a.run();
    check("turned on: both have all three in the same order, and the first one's settings", eq(A.has(), ["쪽 1", "쪽 2", "쪽 3"]) && eq(A.has(), B.has()) && B.settings.vertical === true, [A.has(), B.has(), B.settings]);

    // 1. deleted on A while B was off for long; B then starts, with changes of its own
    A.unstar(1); await A.a.run();
    B.star(4); B.rename(1, "B가 고친 이름");
    await B.a.run(); await A.a.run();
    check("1·4. deleted on A stays deleted, though B renamed it meanwhile; B's new one comes", eq(A.has(), ["쪽 2", "쪽 3", "쪽 4"]) && eq(B.has(), A.has()), [A.has(), B.has()]);

    // 3. different ones at the same time
    A.rename(2, "A의 둘"); B.rename(3, "B의 셋");
    await Promise.all([A.a.run(), B.a.run()]); await A.a.run(); await B.a.run();
    check("3. different ones changed at the same time: both kept", eq(A.has(), ["A의 둘", "B의 셋", "쪽 4"]) && eq(A.has(), B.has()), [A.has(), B.has()]);
    A.rename(4, "A의 넷"); B.rename(4, "B의 넷");
    await A.a.run(); await B.a.run(); await A.a.run();
    check("the same one changed in both: the first to arrive stands, in both", eq(A.has()[2], "A의 넷") && eq(A.has(), B.has()), [A.has(), B.has()]);

    // 5. the answer is lost on the way, and it is told again
    A.star(5);
    A.after = () => { A.after = null; throw new Error("끊김"); };
    await A.a.run();
    const failed = A.a.state();
    A.rename(5, "다섯을 또 고침");
    await A.a.run(); await A.a.run(); await B.a.run();
    check("5. a lost answer: said, told again, once only, with what changed since", failed.fail === "away" && failed.waiting === 1 && B.has().filter((t) => /다섯/.test(t)).length === 1 && eq(A.has(), B.has()), [failed, B.has()]);
    A.unstar(5);
    A.after = () => { A.after = null; throw new Error("끊김"); };
    await A.a.run(); await A.a.run(); await B.a.run();
    check("... a deletion's too", eq(A.has(), B.has()) && A.has().length === 3, B.has());

    // changed while the answer was on its way
    A.star(6);
    A.after = () => { A.after = null; A.rename(6, "가는 동안 고침"); A.unstar(2); A.star(7); };
    await A.a.run(); await A.a.run(); await B.a.run();
    check("changed while an answer was on its way: nothing of it undone", eq(A.has(), ["B의 셋", "A의 넷", "가는 동안 고침", "쪽 7"]) && eq(A.has(), B.has()), [A.has(), B.has()]);

    // taken off and put on again
    A.unstar(7); A.star(7, "다시 일곱"); await A.a.run(); await B.a.run();
    check("taken off and starred again: there, as the new one", eq(B.has().at(-1), "다시 일곱") && eq(A.has(), B.has()), B.has());

    // settings
    B.settings.vertical = false; await B.a.run(); await A.a.run();
    check("a setting changed on one is changed on the other", A.settings.vertical === false, A.settings);

    // 11. the clock's own asking says so
    B.sent.length = 0; await B.a.run(true); const quiet = B.sent.at(-1).idle; await B.a.run();
    check("11. the clock's own asking says it is, so the login is not made longer by it", quiet && !B.sent.at(-1).idle, B.sent.map((s) => s.idle));

    // 2. B's bookmarks.json is broken; its older copy lacks one and has one deleted since
    B.files.keepCopies();
    A.star(8); await A.a.run(); await B.a.run();
    writeFileSync(join(B.home, "bookmarks.json"), "{");
    const B2 = rove("b", B.jar);
    const old = B2.has();
    await B2.a.look(); await B2.a.run(); await A.a.run();
    check("2. an older copy after a power cut: it catches up, and A loses nothing", !old.includes("쪽 8") && eq(B2.has(), A.has()) && A.has().includes("쪽 8"), [old, B2.has()]);

    // cut off between the two files: the bookmarks are on the disk, the number is not
    const before = readFileSync(join(B2.home, "account.json"));
    A.star(9); A.unstar(8); await A.a.run(); await B2.a.run();
    writeFileSync(join(B2.home, "account.json"), before);
    const B3 = rove("b", B.jar);
    await B3.a.look(); await B3.a.run(); await A.a.run();
    check("cut off between its two files: told again, the same in the end", eq(B3.has(), A.has()) && A.has().includes("쪽 9") && !A.has().includes("쪽 8"), B3.has());

    // 12. the disk is full
    A.star(10); await A.a.run();
    B3.full = true; await B3.a.run();
    const said = B3.a.state().fail, since = B3.disk("account.json").since;
    const B4 = rove("b", B.jar);
    await B4.a.look(); await B4.a.run();
    check("12. a full disk is said, and is not taken for saved: the next start has it", said === "disk" && since < B4.disk("account.json").since && B4.has().includes("쪽 10"), [said, B4.has()]);

    // 7. an old backup put back on the server
    await c.stop(); cpSync(join(c.dir, "rove"), join(c.dir, "old"), { recursive: true }); await c.start();
    const told = async (r) => { await r.a.run(); if (r.a.state().fail) await r.a.run(); return !r.a.state().fail; }; // (the first asking after a restart may find its old connection shut)
    A.star(11); A.unstar(9); const went = await told(A) && A.a.meta.past.some((g) => g.url === page(9));
    await c.stop(); rmSync(join(c.dir, "rove"), { recursive: true }); cpSync(join(c.dir, "old"), join(c.dir, "rove"), { recursive: true }); await c.start();
    B4.star(12); await told(B4); await told(A); await told(B4);
    check("7. an old backup put back on the server: what each PC has is kept, nothing written over", went && eq(A.has(), B4.has()) && ["쪽 11", "쪽 12", "쪽 10"].every((t) => A.has().includes(t)) && !A.has().includes("쪽 9"), [A.has(), B4.has()]);

    // 9. the login ended elsewhere
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(join(c.dir, "devices.sqlite")); db.exec("PRAGMA busy_timeout=2000; UPDATE devices SET ended=1"); db.close();
    A.star(13); await A.a.run(); const n = A.sent.length; await A.a.run(); 
    check("9. the login ended elsewhere: it stops and says so, and keeps what waits", A.a.state().live === "out" && A.a.state().waiting === 1 && A.sent.length === n && A.a.state().user === "ann@yoonrobin.xyz", A.a.state());
    A.jar.cookie = await c.login("ann"); await A.a.look(); await A.a.run();
    check("... and goes on after signing in again", A.a.state().live === "in" && A.a.state().waiting === 0 && !A.a.state().fail, A.a.state());
  }
  await fresh();
  {
    // 6. another account signs in, just before what waits is sent
    const A = await join1("c", { cookie: await c.login("ann") });
    A.star(1); await A.a.run(); A.star(2);
    A.before = async (url) => { if (/sync/.test(url)) { A.before = null; A.jar.cookie = await c.login("bob"); } };
    await A.a.run();
    const B = await join1("d", { cookie: await c.login("bob") });
    check("6. another account just before sending: nothing of the first goes to it", eq(B.has(), []) && A.a.state().other === "ann@yoonrobin.xyz" && !A.a.state().on && eq(A.has(), ["쪽 1", "쪽 2"]), [A.a.state(), B.has()]);
    const n = A.sent.length; await A.a.run(); 
    check("... and it stays so till it is chosen", A.sent.length === n, A.sent.length - n);
    B.star(5); await B.a.run();
    A.a.connect("replace"); await A.a.run(); await B.a.run();
    check("this account's only: the other's are gone here, and not taken to it", eq(A.has(), ["쪽 5"]) && eq(B.has(), ["쪽 5"]), [A.has(), B.has()]);
    A.jar.cookie = await c.login("ann"); await A.a.look(); A.a.connect("join"); await A.a.run();
    check("together: both here, and the first account has them", eq(A.has().sort(), ["쪽 1", "쪽 5"]), A.has());

    // signed out: kept, then the same account again; what was deleted elsewhere meanwhile goes
    const C = await join1("e", { cookie: await c.login("ann") });
    await A.a.leave(true);
    check("signed out, kept: no login here or on the server, the bookmarks stay", eq(A.jar.cookie, "") && A.a.state().live === "out" && !A.a.state().user && A.has().length === 2, [A.a.state(), A.has()]);
    C.unstar(5); await C.a.run();
    A.star(6);
    A.jar.cookie = await c.login("ann"); await A.a.look(); A.a.connect("join"); await A.a.run(); await C.a.run();
    check("... the same account again: goes on from there", eq(A.has(), ["쪽 1", "쪽 6"]) && eq(C.has(), A.has()), [A.has(), C.has()]);

    // 8. signed out with everything of it taken off this PC, killed right after
    A.files.keepCopies();
    let there = null;
    A.before = async () => { A.before = null; there = [A.disk("bookmarks.json"), existsSync(join(A.home, "account.json")), existsSync(join(A.home, "account.json.bak"))]; };
    await A.a.leave(false);
    const again = rove("c", { cookie: "" });
    check("8. signed out and cleared: gone from the disk with its copies before anything is sent", eq(there, [[], false, false]) && eq(again.has(), []) && again.a.meta === null, [there, again.has()]);
    await C.a.run();
    check("... and the account still has it all", eq(C.has(), ["쪽 1", "쪽 6"]), C.has());
  }
  await fresh();
  {
    // what Astra found reading the first version, 2026-12-28
    const ann = await c.login("ann"), bob = await c.login("bob");
    const A = await join1("h", { cookie: ann });
    A.star(1); A.star(2); await A.a.run();
    // bob signs in for a while, and stars and takes off things in the same Rove
    A.jar.cookie = bob; await A.a.look(); A.star(3); A.unstar(1); await A.a.run();
    A.jar.cookie = ann; await A.a.look(); const n = A.sent.length; await A.a.run();
    const B = await join1("i", { cookie: await c.login("ann") });
    check("another account was signed in meanwhile: nothing done then goes to the first by itself, also after a start", A.sent.length === n && A.a.state().stopped && !A.a.state().on && rove("h", A.jar).a.state().stopped && eq(B.has(), ["쪽 1", "쪽 2"]), [A.a.state(), B.has()]);
    A.a.connect("join"); await A.a.run(); await B.a.run();
    check("... and goes on when it is turned on again", !A.a.state().stopped && eq(A.has(), ["쪽 2", "쪽 3"]) && eq(B.has(), A.has()), [A.has(), B.has()]);

    // bob takes this Rove over; then account.json breaks, and its older copy is looked for
    A.files.keepCopies();
    A.jar.cookie = bob; await A.a.look(); A.a.connect("replace"); await A.a.run(); A.star(4);
    writeFileSync(join(A.home, "account.json"), "{");
    A.jar.cookie = ann; const A2 = rove("h", A.jar); await A2.a.look(); await A2.a.run(); await B.a.run();
    check("no older copy says this PC's bookmarks are the first account's still", A2.a.meta?.who.user !== "ann@yoonrobin.xyz" && !B.has().includes("쪽 4"), [A2.a.meta?.who.user, B.has()]);

    // taken off here while the answer brings the same address, made anew elsewhere
    const D = await join1("j", { cookie: await c.login("ann") });
    B.unstar(2); B.star(2, "새로 만든 둘"); await B.a.run();
    D.after = () => { D.after = null; D.unstar(2); };
    await D.a.run(); await D.a.run(); await B.a.run();
    check("an old one taken off does not take off the one made anew elsewhere", B.has().includes("새로 만든 둘") && eq(B.has(), D.has()), [B.has(), D.has()]);
    // made with the same time twice (an import): two makings all the same
    B.bookmarks.unshift({ url: page(30), title: "가져옴", at: 1 }); await B.a.run(); B.unstar(30); await B.a.run();
    B.bookmarks.unshift({ url: page(30), title: "또 가져옴", at: 1 }); await B.a.run(); await D.a.run();
    check("brought in again after it was taken off: it stays", B.has()[0] === "또 가져옴" && D.has()[0] === "또 가져옴", D.has());

    // too long for the account, then taken off
    B.bookmarks.push({ url: page("x".repeat(5000)), title: "긴 주소", at: ++clock }); await B.a.run(); const long = B.has().length;
    B.a.removed(B.bookmarks.filter((b) => b.title === "긴 주소")); B.bookmarks = B.bookmarks.filter((b) => b.title !== "긴 주소"); B.star(5); await B.a.run(); await D.a.run();
    check("an address too long for it stays here, and taking it off stops nothing", long === 4 && !B.a.state().fail && D.has().includes("쪽 5"), [long, B.a.state().fail, D.has()]);

    // turned off while one is on its way and another waits
    B.after = () => { B.after = null; B.a.run(); B.a.off(); B.star(6); };
    B.star(7); await B.a.run(); await D.a.run();
    check("turned off while telling: what is made after is not told", D.has().includes("쪽 7") && !D.has().includes("쪽 6"), D.has());
    B.a.connect("join"); await B.a.run(); await D.a.run();

    // a full disk, tried again with nothing new, ended before the disk has it
    D.star(8); await D.a.run(); B.full = true; await B.a.run(); await B.a.run(); await B.a.run();
    const B2 = rove("i", B.jar); await B2.a.look(); await B2.a.run();
    check("a full disk tried again and again: never taken for saved", B2.has().includes("쪽 8") && B.a.state().fail === "disk", [B2.has(), B.a.state().fail]);

    // signed out, and it can not be taken off the disk
    B2.full = true; await B2.a.leave(false); const said = B2.a.state().fail;
    B2.full = false; B2.a.clear();
    check("signed out but not cleared: said till it is", said === "clear" && B2.a.state().fail === "" && eq(B2.disk("bookmarks.json"), []), [said, B2.a.state().fail]);
  }
  await fresh();
  {
    // ... and the second
    const ann = await c.login("ann"), bob = await c.login("bob");
    const A = await join1("k", { cookie: ann }), B = await join1("l", { cookie: await c.login("ann") });
    A.star(1); await A.a.run(); await B.a.run();
    // renamed on A, taken off before the answer; made anew on B before the renaming arrives
    A.rename(1, "고친 하나");
    A.before = async () => { A.before = null; A.unstar(1); B.unstar(1); B.star(1, "새 하나"); await B.a.run(); };
    await A.a.run(); await A.a.run(); await B.a.run();
    check("taken off while its new name was on the way: the one made anew elsewhere stays", eq(B.has(), ["새 하나"]) && eq(A.has(), B.has()), [A.has(), B.has()]);

    // made, told, and Rove ends before it has the answer; taken off elsewhere
    A.bookmarks.push({ url: page(2), title: "쪽 2", at: ++clock }); A.files.save("bookmarks.json", A.bookmarks, true);
    let kept = null; A.after = (url) => { if (!/sync/.test(url)) return; A.after = null; kept = [readFileSync(join(A.home, "bookmarks.json")), readFileSync(join(A.home, "account.json"))]; };
    await A.a.run(); await B.a.run(); B.unstar(2); await B.a.run();
    writeFileSync(join(A.home, "bookmarks.json"), kept[0]); writeFileSync(join(A.home, "account.json"), kept[1]);
    const A2 = rove("k", A.jar); await A2.a.look(); await A2.a.run(); await B.a.run();
    check("ended before the answer, and taken off elsewhere: it does not come back under a new name", eq(A2.has(), ["새 하나"]) && eq(B.has(), A2.has()), [A2.has(), B.has()]);

    // an older copy, then a start with no network, then one with
    A2.files.keepCopies(); A2.star(3); await A2.a.run(); await B.a.run();
    writeFileSync(join(A2.home, "bookmarks.json"), "{");
    rove("k", { cookie: "" }); const A3 = rove("k", A.jar), was = A3.has(); await A3.a.look(); await A3.a.run();
    check("an older copy, and Rove ended before it had caught up: it does at the next start", !was.includes("쪽 3") && A3.has().includes("쪽 3"), [was, A3.has()]);

    // an old backup is back on the server, and longer ago than it remembers
    await c.stop(); cpSync(join(c.dir, "rove"), join(c.dir, "old"), { recursive: true }); await c.start();
    const told = async (r) => { await r.a.run(); if (r.a.state().fail) await r.a.run(); return !r.a.state().fail; };
    A3.unstar(3); const went = await told(A3) && A3.a.meta.past.some((g) => g.url === page(3));
    await c.stop(); rmSync(join(c.dir, "rove"), { recursive: true }); cpSync(join(c.dir, "old"), join(c.dir, "rove"), { recursive: true }); await c.start();
    await told(B); const real = globalThis.fetch;
    globalThis.fetch = (url, o) => real(url, /sync/.test(url) ? { ...o, body: JSON.stringify({ ...JSON.parse(o.body), since: 0 }) } : o); // (a server that has forgotten so far back says all there is)
    await told(A3); globalThis.fetch = real; await told(B);
    check("an old backup back, told as all there is: what was taken off stays off, in both", went && !A3.has().includes("쪽 3") && eq(B.has(), A3.has()), [A3.has(), B.has()]);

    // this account's only, and account.json is held by something
    A3.jar.cookie = bob; await A3.a.look(); const drop = A3.files.drop; A3.files.drop = () => false;
    A3.a.connect("replace"); const said = A3.a.state(); A3.files.drop = drop;
    const n = A3.sent.length; A3.a.connect("replace"); await A3.a.run();
    check("this account's only, and it can not be done: still said to be the other's, then done", said.fail === "disk" && said.other === "ann@yoonrobin.xyz" && !said.on && A3.sent.length > n && eq(A3.has(), []) && A3.a.state().on, [said, A3.has(), A3.a.state()]);

    // signed out and cleared, but the disk is full, and Rove ends
    B.full = true; await B.a.leave(false); const left = B.a.state().fail;
    const B2 = rove("l", { cookie: "" });
    check("signed out but not cleared, and Rove ended: the next start clears it", left === "clear" && eq(B2.has(), []) && !B2.a.meta && !existsSync(join(B.home, "account.json")), [left, B2.has(), B2.a.meta]);
  }
  await fresh();
  {
    // signed in at another of our services only, as at Mail; Astra on that, 2026-12-28
    const ai = await c.login("ann", c.other), offline = async () => { throw new Error("no network"); };
    const A = rove("n", { cookie: "", other: ai }); await A.a.look(true);
    check("signed in at another service only: let in, and asked by the clock it is not taken for use at Cloud", A.a.state().user === "ann@yoonrobin.xyz" && A.jar.cookie !== "" && A.sent.length > 3 && A.sent.every((s) => s.idle === s.url.startsWith(c.origin)), A.sent.map((s) => [new URL(s.url).pathname, s.idle]));
    await A.a.leave(true); await A.a.look();
    check("... signed out here: of that one too, and it stays so", !A.jar.cookie && !A.jar.other && A.a.state().live === "out", [A.jar, A.a.state().live]);

    const B = rove("o", { cookie: "", other: await c.login("ann", c.other) });
    let going = null;
    B.after = async (url) => { if (url.endsWith("/api/sso")) { B.after = null; going = B.a.leave(true); await new Promise((r) => setTimeout(r, 100)); } };
    const first = B.a.look(); B.a.look(); await first; await going; await B.a.look();
    check("signed out while it is being let in: signed out", !!going && !B.jar.cookie && !B.jar.other && B.a.state().live === "out" && !B.a.state().user, [!!going, B.jar, B.a.state().live]);

    const D = rove("p", { cookie: await c.login("ann"), other: await c.login("ann", c.other) }); await D.a.look();
    D.before = offline; await D.a.leave(true); const off = D.a.state().live;
    const E = rove("p", D.jar); await E.a.look();
    check("signed out with no network, and Rove started again: signed out", off === "away" && E.a.state().live === "out" && !E.jar.other, [off, E.a.state().live, E.jar]);

    const F = rove("q", { cookie: "", other: "ai_session-0123456789abcdef=x" }); await F.a.look();
    check("a second account's cookie alone is no login of this one", F.a.state().live === "out" && F.sent.length === 1, F.sent.map((s) => s.url));
  }
  await fresh();
  {
    // many at once
    const A = rove("f", { cookie: await c.login("ann") });
    for (let i = 0; i < 1500; i++) A.bookmarks.push({ url: page(i), title: `쪽 ${i}`, at: ++clock });
    await A.a.look(); A.a.connect("join");
    const t = performance.now(); await A.a.run(); const up = Math.round(performance.now() - t);
    const B = await join1("g", { cookie: await c.login("ann") });
    check("1,500 at once: all there, in order", eq(A.has(), B.has()) && B.has().length === 1500, { up, sends: A.sent.length, down: B.has().length });
  }
} finally { await c.end().catch(() => {}); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
