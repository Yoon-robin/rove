// The Robin 계정 in Rove (docs/decisions ADR-008), as Chrome has the Google one: signed in on the web is signed in
// here, whichever of our services it was, and signed out here is signed out of them all. There is no second login: who
// it is, is asked of RobinCloud with this browser's own cookie, and a cookie that changes only makes it ask again.
// Bookmarks and settings go to the account when the user turns that on (sync.cjs works out what); passwords are
// RobinPass's own.
//
// account.json: { who: { id, user, display, photo }, on, stopped, since, gone, past, kept } — whose this PC's bookmarks
// are, and how far the two agree. It is written after bookmarks.json: cut off between, the same is only told again.
// When they become another account's or nobody's it goes last: whatever cannot be done, they are still known to be this one's.
// stopped: another account signed in meanwhile, so what was done here since may be somebody else's: it goes on when the
// user says so. past: the last deletions told, for a server that got an old backup back. clear: signed out, and they
// are to go from this PC. tabs, untold: open-tabs.cjs's; visits, untoldVisits: visits.cjs's.
const { createHash } = require("node:crypto");
const { name, changes, apply, fits } = require("./sync.cjs");
const { openTabs } = require("./open-tabs.cjs");
const { visits: madeVisits, VISITS } = require("./visits.cjs");

const NAME = "account.json";
const SOON = 2000; // a burst of changes is one request
const EVERY = 5 * 60e3;
const PAST = 300;
// the login of one of our services, by its cookie's name (server/member.mjs, mail.mjs); a second account's has more to it
const LOGIN = /^(?:__Host-(cloud|rmweb|ai|get)|(cloud|rmweb|ai|get)_session)$/;
const BACK = 10e3; // looked at again when the window comes to the front, at most this often

// bookmarks, settings: { get(), set(v) }; settings' get gives { key: value } of those kept alike; both have it on the
// disk when they return (and no older copy of what was deleted), false when they could not. lost: names of files whose last writing could not be read
function account({ origin, ses, files, lost, bookmarks, settings, sealed, tabs, visits, tell, signedIn = () => {}, log }) {
  let meta = files.load(NAME, null);
  let live = "asking"; // asking | in | out | away (no network)
  let who = null; // signed in on the web now
  const owed = new Set(); // what could not be put on the disk: the next time it is, whatever is new
  let letting = Promise.resolve(false); // being let in with another service's login: every one on its way
  let leaving = null; // a signing out on its way
  let busy = null, again = false, fail = "", at = 0, looked = 0, soon = 0, asked = 0, wanted = 0;
  const save = (clean) => { const ok = files.save(NAME, meta, true); if (clean) files.renewCopies(NAME); return ok; };
  const strip = (list) => list.map(({ v, d, ...b }) => b);
  const put = (what, name, ...how) => { const ok = what.set(...how); if (ok) owed.delete(name); else owed.add(name); return ok; };
  if (!meta && bookmarks.get().some((b) => b.v)) bookmarks.set(strip(bookmarks.get()));
  // an older copy of any: all of it again, nothing taken for deleted. Kept, for a start that ends before it is
  if (meta && ["bookmarks.json", "settings.json", NAME].some((n) => lost.has(n))) { Object.assign(meta, { since: 0, kept: {} }); save(); }

  const local = () => ({ bookmarks: bookmarks.get(), gone: meta.gone, settings: settings.get(), kept: meta.kept });
  const mine = () => !!meta && (!who || who.id === meta.who.id);
  const going = () => !!meta?.on && live !== "out" && mine();
  const boxed = { ...sealed, of: () => (going() ? meta : null), ask, save: (clean) => !!meta && save(clean), tell, log };
  const others = openTabs({ ...boxed, ...tabs }), far = madeVisits({ ...boxed, ...visits, files });
  // → { status, body }; status 0: not reached
  async function ask(path, body, idle) {
    try {
      const r = await ses.fetch(`${origin}/api/rove/${path}`, {
        method: body ? "POST" : "GET", body: body && JSON.stringify(body), credentials: "include", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20e3),
        headers: { "x-robin-rove": "1", ...(idle ? { "x-robin-idle": "1" } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      });
      return { status: r.status, body: r.status === 200 ? await r.json() : null };
    } catch { return { status: 0, body: null }; }
  }

  const home = new URL(origin).hostname, ours = /^[\d.]+$/.test(home) ? home : home.split(".").slice(1).join(".");
  const isLogin = (c) => LOGIN.test(c.name) && `.${c.domain?.replace(/^\./, "")}`.endsWith(`.${ours}`);
  const logins = async () => (await ses.cookies.get({})).filter(isLogin); // ({ domain } leaves out those of one name under it)

  // signed in at another of our services only (Mail, first of all): that one gives a note, good once, that lets the
  // member in at RobinCloud, as it does for their pages (yoonrobin.xyz assets/sso.js). True: let in.
  // wanted: false when somebody signed out meanwhile
  async function letIn(idle, wanted) {
    const say = async (url, body, method = "POST") => {
      if (!wanted()) return null;
      const r = await ses.fetch(url, { method, body, credentials: "include", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8e3),
        headers: { origin, ...(idle && url.startsWith(`${origin}/`) ? { "x-robin-idle": "1" } : {}) } }); // (to another origin Chromium asks leave for it first)
      return r.ok ? r.json() : null;
    };
    try {
      const at = new Set((await logins()).filter((c) => !/cloud/.test(c.name)).map((c) => c.domain.replace(/^\./, "")));
      for (const peer of at.size ? (await say(`${origin}/api/me`, undefined, "GET"))?.peers || [] : []) {
        if (!at.has(new URL(peer).hostname)) continue;
        const got = await say(`${peer}/api/sso/note`).catch((e) => log(`${peer}의 로그인을 못 이어받음: ${e.message}`));
        if (typeof got?.note === "string" && await say(`${origin}/api/sso`, got.note)) return true;
      }
    } catch { /* not reached: signed out, till it is asked again */ }
    return false;
  }

  // who is signed in on the web now. idle: nobody asked, so the login is not made longer
  async function look(idle) {
    let came = false;
    const turn = ++asked;
    looked = Date.now();
    let r = await ask("me", null, idle);
    if (r.status === 401 && turn === asked) {
      const pass = letIn(idle, () => turn === asked);
      letting = Promise.all([letting, pass]);
      if (await pass) r = await ask("me", null, idle);
    }
    if (turn !== asked) return; // asked again since
    if (r.status === 200 && r.body?.id) {
      const { id, user, display, photo } = r.body;
      came = live !== "in" || who?.id !== id;
      who = { id: String(id), user: String(user), display: String(display || ""), photo: typeof photo === "string" && photo.length === 36864 ? photo : "" };
      live = "in";
      if (mine() && JSON.stringify(meta.who) !== JSON.stringify(who)) { meta.who = who; save(); }
      if (meta?.on && !mine()) { Object.assign(meta, { on: false, stopped: true }); save(); }
    } else if (r.status === 401) { live = "out"; who = null; } else live = "away";
    tell();
    if (came && wanted > Date.now() - 15 * 60e3) { wanted = 0; signedIn(); } // (its box is drawn from what was just told)
  }

  // tells what changed here and takes what changed elsewhere, till there is nothing more
  function run(idle) {
    if (!going()) return Promise.resolve();
    if (busy) { again = true; return busy; }
    clearTimeout(soon); soon = 0;
    busy = (async () => {
      do { again = false; } while ((await once(idle) || again) && going());
    })().catch((e) => { fail = "server"; log(`계정과 맞추지 못함: ${e.message}`); }).finally(() => { busy = null; tell(); });
    tell();
    return busy;
  }
  // true: there is more
  async function once(idle) {
    const at0 = meta;
    name(bookmarks.get());
    const { list, left } = changes(local());
    // one never told is on the disk under its name first: told and then forgotten here, it would be made a second time
    if (list.some((c) => c.url && !c.del && !c.v) && !put(bookmarks, "bookmarks", bookmarks.get())) { fail = "disk"; return false; }
    const r = await ask("sync", { account: at0.who.id, since: at0.since, changes: list }, idle && !list.length);
    if (meta !== at0 || !meta.on) return false; // signed out, or another account's, meanwhile: this answer is nobody's
    if (r.status === 401 || r.status === 409) { await look(idle); return false; }
    if (r.status !== 200) { fail = r.status ? "server" : "away"; if (!r.status) live = "away"; return false; }
    live = "in";
    if (r.body.back) { // the server has an older copy back: joined again as for the first time, nothing of it written over
      if (!at0.since) throw new Error("처음부터도 안 됨");
      if (!put(bookmarks, "bookmarks", strip(bookmarks.get()))) { fail = "disk"; return false; }
      Object.assign(meta, { since: 0, kept: {} });
      save();
      return true;
    }
    // told as deleted once, and there again: an old backup is back. Told again
    const there = new Set(r.body.items.map((it) => `${it.k} ${it.url}`)), undone = meta.past.filter((g) => there.has(`${g.k} ${g.url}`));
    meta.gone.push(...undone);
    const got = apply(local(), r.body, list);
    // the number goes on only with what it stands for on the disk
    if ((got.changed || owed.has("bookmarks") || list.some((c) => c.url)) && !put(bookmarks, "bookmarks", got.bookmarks, got.deleted || owed.has("bookmarks"))) { fail = "disk"; return false; }
    if ((Object.keys(got.set).length || owed.has("settings")) && !put(settings, "settings", got.set)) { fail = "disk"; return false; }
    const told = list.filter((c) => c.del).map(({ url, k }) => ({ url, k }));
    Object.assign(meta, { since: r.body.rev, gone: got.gone, kept: got.kept, past: [...meta.past.filter((g) => !undone.includes(g)), ...told].slice(-PAST) });
    if (!save()) { fail = "disk"; return false; }
    fail = r.body.full ? "full" : "";
    at = Date.now();
    return !fail && (left > 0 || undone.length > 0);
  }

  // something was saved: told in a moment, if it is anything the account has
  function changed() {
    if (!meta?.on || soon) return;
    soon = setTimeout(() => { soon = 0; if (meta?.on && changes(local(), 1).list.length) { if (busy) again = true; else run(); } }, SOON);
    soon.unref?.();
  }
  // a bookmark the user took off: written down before it is gone from bookmarks.json
  function removed(list) {
    if (!meta) return;
    meta.gone = [...meta.gone, ...list.filter((b) => b.k && fits(b)).map(({ url, k }) => ({ url, k }))].slice(-10000);
    save();
  }
  // this PC's bookmarks stop being that account's: list is what stays of them. Whose they are goes last, so that what
  // fails on the way is only tried again, and never joined to the next account's. True: done
  function release(list, deleted, more) {
    Object.assign(meta, { on: false, since: 0, gone: [], past: [], kept: {}, tabs: undefined, untold: undefined, visits: undefined, untoldVisits: undefined }, more);
    if (!files.drop(VISITS) || !save() || !put(bookmarks, "bookmarks", list, deleted) || !files.drop(NAME)) return false;
    meta = null;
    return true;
  }
  // turned on. as: "join" (this PC's and the account's together) or "replace" (the account's only)
  function connect(as) {
    if (live !== "in" || !who) return;
    if (meta?.who.id !== who.id) {
      const only = as === "replace", list = only ? [] : strip(bookmarks.get());
      if (!(meta ? release(list, only) : put(bookmarks, "bookmarks", list, only))) { fail = "disk"; return tell(); }
      meta = { who, on: true, since: 0, gone: [], past: [], kept: {} };
    } else Object.assign(meta, { on: true, stopped: false, clear: false });
    fail = "";
    save();
    run();
  }
  function off() {
    if (!meta) return;
    others.off(meta); far.off(meta);
    meta.on = false; again = false;
    clearTimeout(soon); soon = 0;
    save(); tell();
  }
  // the account's bookmarks off this PC. What could not be taken off is said, and tried again from the box
  function clear() {
    if (meta) fail = release([], true, { clear: true }) ? "" : "clear";
  }
  if (meta?.clear) clear(); // could not be, before Rove ended
  // signed out here: what this PC has first, so that it is so whatever comes next. The login ends on the server too
  // (in Mail, AI and Get with it), and the cookies of all of them go even when the server cannot be reached: one left
  // would sign in again
  function leave(keep) {
    const on = (leaving = left(keep).finally(() => { if (leaving === on) leaving = null; }));
    return on;
  }
  async function dropLogins() {
    for (const c of await logins().catch(() => [])) await ses.cookies.remove(`http${c.secure ? "s" : ""}://${c.domain.replace(/^\./, "")}/`, c.name).catch(() => {});
  }
  async function left(keep) {
    const gone = mine() && Promise.all([others.off(meta), far.off(meta)]);
    if (!mine()) { /* what is here is another account's: it stays that one's */ }
    else if (keep) { meta = { ...meta, on: false }; save(); }
    else clear();
    who = null; live = "out"; asked++;
    if (keep) fail = "";
    tell();
    await letting; // one on its way would leave a cookie behind
    await gone;
    const r = await ask("logout", {});
    if (r.status !== 200) log("로그아웃을 서버에 못 알림: 이 PC에서만 나옴");
    await dropLogins();
    await look(true);
  }

  function othersAgain() {
    for (const o of [others, far]) { if (live === "in" && mine()) o.settle(meta); o.again(); }
  }

  // Rove ends: what waited for its moment goes now, or the other PCs would have it only after the next start here.
  // cut: no longer than this; a signing out that the server has not heard of by then still ends here
  function ending(cut) {
    clearTimeout(soon); soon = 0;
    const told = going() && (busy || changes(local(), 1).list.length) ? run() : null;
    return Promise.all([Promise.race([cut, Promise.allSettled([told, others.ending(), far.away(true)])]), leaving && Promise.race([leaving, cut.then(dropLogins)])]);
  }

  let stirred = 0;
  function watch() {
    ses.cookies.on("changed", (_e, c) => {
      if (!isLogin(c)) return;
      clearTimeout(stirred);
      stirred = setTimeout(() => look(true).then(() => { othersAgain(); return run(true); }), 700); // (a cookie renewed is nobody's use of it)
    });
    look().then(() => { othersAgain(); return run(); });
    setInterval(() => { if (meta?.on) { run(true); othersAgain(); } }, EVERY).unref?.();
  }
  let drawn = "", face = ""; // the picture's name: the screens ask for it again only when this changes
  // counting: the box is open, or something is wrong: how much is not in the account yet
  function state(counting) {
    const shown = who || (meta && (meta.on || live !== "out") ? meta.who : null), photo = shown?.photo || "";
    if (photo !== drawn) { drawn = photo; face = photo && createHash("sha256").update(photo).digest("base64url").slice(0, 10); }
    const other = !!who && !!meta && who.id !== meta.who.id;
    const waiting = meta && (counting || (meta.on && (fail || live !== "in"))) ? changes(local(), 1e6).list.length : 0;
    return { live, user: shown?.user || "", display: shown?.display || "", face, on: !!meta?.on && !other, bound: !!meta && !other && !!shown,
      stopped: !!meta?.stopped && !!shown && !other, busy: !!busy, at, fail, waiting, other: other ? meta.who.user : "", tabs: others.state(other ? null : meta), visits: far.state(other ? null : meta) };
  }
  return { state, look, run, changed, removed, connect, off, leave, ending, away() { far.away(); }, watch, clear() { clear(); tell(); },
    tabs: { ...others, off() { others.off(meta); tell(); } },
    visits: { ...far, off() { far.off(meta); tell(); },
      // (another account signed in, now or since: what is deleted here is not deleted for this one's other Roves)
      gone(url) { if (this.all) far.gone(meta, url); }, wipe() { if (this.all) far.wipe(meta); }, get all() { return !!meta?.on && !!meta.visits && mine(); } },
    // RobinPass was opened, or signed out of
    vaultOpened() { others.vaultOpened(); far.vaultOpened(); },
    forget() { others.forget(meta); far.forget(meta); },
    want() { wanted = Date.now(); },
    // the window is in front again, or the panel open
    back(now) { if (now || Date.now() - looked > BACK) return look().then(() => { othersAgain(); return run(); }); },
    photo: () => (state(), drawn), get meta() { return meta; } };
}
module.exports = { account };
