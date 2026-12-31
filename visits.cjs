// What was visited in the account's other Roves (ADR-008; the server's half is in yoonrobin.xyz server/rove-sync.mjs).
// Each tells its own visits only, those of the last ninety days, whole, in one sealed box (boxes.cjs); history.json stays
// this Rove's own, and the lists show the two together (newest()). So no visit is ever joined to another one's, and one
// Rove's never push another's out.
//
// What is deleted is for the whole account:
//   one address: gone, { mark: when }, one sealed list for all, each Rove with a copy. A visit until then is deleted. The
//     mark is made with the key, so that neither this file nor the server has the address that was to go.
//   everything: wiped, when it was pressed. What was visited until then goes, everywhere.
// It is asked for before this one's visits are told, and goes for what comes from the others too. A Rove that is turned
// on (joined: not yet) keeps what it had here, and tells of it only what nobody deleted.
//
// visits.json, there while it is on: { device, kid, joined, wiped, wipe, goneRev, gone, owes, waits, boxes }. boxes: the
// others', { device: { seq, name, list } }. wipe, owes: pressed, and what was deleted, that the server does not know yet.
// waits: the addresses deleted that the server does not know yet, sealed by Windows (protect): there may be no key to
// mark them with, or another one tomorrow.
const { createHmac } = require("node:crypto");
const { promisify } = require("node:util");
const zlib = require("node:zlib");
const { seal, unseal } = require("./sealed.cjs");
const { boxes, within } = require("./boxes.cjs");
const squeeze = promisify(zlib.brotliCompress), unsqueeze = promisify(zlib.brotliDecompress);

const NAME = "visits.json";
const DAYS = 90 * 864e5;
const MOST = 5000, LONG = 2048, OTHERS = 10_000, MARKS = 8000; // (the server takes 512 KB of either)
const EVERY = 10 * 60e3; // this one's visits are told, at most
const SOON = 2000; // something was deleted
const AWAY = 2 * 60e3; // told as soon as the user goes to another program, at most
const FRESH = 10e3;
const BOX = 512 * 1024, OPEN = 8 * 1024 * 1024; // the server's most; a box unpacked
const isWeb = (v) => typeof v?.url === "string" && /^https?:\/\//.test(v.url) && v.url.length <= LONG;

// own: { get(): history.json's [{ url, title, at }], newest last; keep(f): only those stay }. files: files.cjs.
// taken(): the others' changed. The others: boxes.cjs
function visits({ of, ask, save, vaultKey, protect, files, own, name, taken, tell, log }) {
  let kept = null, others = [], at = 0, toldAt = 0, news = true, soon = 0, changes = 0, looking = false, asked = false;
  let due = false, leftAt = 0; // due: told now, however short it is since the last time; leftAt: the user went to another program
  let unmarked = true; // waits has some without a mark yet
  let marks = new WeakMap(); // visit → its mark
  const box = boxes({ use: "visits", path: "history", owed: "untoldVisits", title: "방문 기록을", of, ask, save, vaultKey, protect, tell, log, last, push: () => sync(),
    anew() { const had = others.length; kept = null; others = []; at = toldAt = 0; news = unmarked = true; marks = new WeakMap(); if (had) taken(); } });
  const about = (account, what, n) => [account, "visits", what, String(n)];
  const markOf = (url) => createHmac("sha256", box.key).update(url).digest("base64url").slice(0, 22);
  // deleted here, [[url, when]]: they go from the others' too, by their address (a mark for each of theirs takes 40 ms)
  function mark(those) {
    for (const [url, when] of those) { const m = markOf(url); if (when > (kept.gone[m] || 0)) { kept.gone[m] = when; kept.owes = true; } }
    const until = new Map([...those].sort((a, b) => a[1] - b[1]));
    for (const b of Object.values(kept.boxes)) b.list = b.list.filter((v) => !(v.at <= until.get(v.url)));
  }
  const isGone = (v, gone = kept.gone) => { let m = marks.get(v); if (!m) marks.set(v, (m = markOf(v.url))); return v.at <= (gone[m] || 0); };
  const anyGone = () => Object.keys(kept.gone).length > 0;
  // the marks of these, some at a time: 15,000 at once and a press waits for 40-90 ms
  async function ready(lists, still) {
    let from = performance.now();
    for (const v of lists.flat()) {
      if (marks.has(v)) continue;
      if (performance.now() - from > 4) { await new Promise((go) => setImmediate(go)); if (!still()) return; from = performance.now(); }
      marks.set(v, markOf(v.url));
    }
  }
  // those that nobody deleted (wipe: an answer on its way when it was pressed still has them)
  function living(list) { const any = anyGone(), from = Math.max(kept.wiped, kept.wipe); return list.filter((v) => v.at > from && !(any && isGone(v))); }

  // (another key: nothing there can be read with it, but when everything went, and what is still to be said, stays)
  function open({ device, kid = "" }) {
    if (kept?.device !== device || kept.kid !== kid) {
      const was = files.load(NAME, null), ours = was?.device === device && !!was.gone && !!was.boxes;
      kept = ours && was.kid === kid ? was : { device, kid, joined: ours && was.joined, wiped: ours ? was.wiped : 0, wipe: ours ? was.wipe : 0, goneRev: 0, gone: {}, owes: false, waits: ours ? was.waits : [], boxes: {} };
      unmarked = true;
      if (box.key) gather();
    }
    if (!box.key || !unmarked) return;
    unmarked = false;
    if (!kept.waits.length) return;
    mark(kept.waits.map((s) => protect.open(s)).filter(Boolean).map((said) => JSON.parse(said)));
    gather(); write(true);
  }
  const write = (now) => files.save(NAME, kept, now);
  function trim(gone) { const all = Object.entries(gone); return all.length > MARKS ? Object.fromEntries(all.sort((a, b) => b[1] - a[1]).slice(0, MARKS)) : gone; }
  // (what was deleted goes from the boxes themselves, before they are written down)
  function sift() { for (const b of Object.values(kept.boxes)) b.list = living(b.list); gather(); }
  function gather() {
    others = Object.values(kept.boxes).flatMap((b) => b.list).sort((a, b) => a.at - b.at).slice(-OTHERS);
    taken();
  }

  async function read(b, account) {
    const { name: from, z } = unseal(b.box, box.key, about(account, b.device, b.seq));
    const list = JSON.parse((await unsqueeze(Buffer.from(z, "base64"), { maxOutputLength: OPEN })).toString("utf8")), now = Date.now();
    return { seq: b.seq, name: String(from).slice(0, 60), list: list.slice(-MOST).map(([url, title, when]) => ({ url, title: String(title || url).slice(0, 300), at: Math.min(when, now) })).filter((v) => isWeb(v) && v.at > 0) };
  }
  const after = (gone, at) => Object.fromEntries(Object.entries(gone).filter(([, when]) => when > at));
  // the server's answer: what it says was deleted, and the others' boxes
  async function take(body, account, still) {
    const was = kept, got = {};
    for (const b of body.boxes || []) got[b.device] = await read(b, account).catch((e) => { log(`다른 기기의 방문 기록을 못 엶: ${e.message}`); return { seq: b.seq, name: "", list: [] }; });
    if (!still() || kept !== was) return false;
    if (body.gone || anyGone()) await ready([own.get(), ...[kept.boxes, got].flatMap((l) => Object.values(l).map((b) => b.list))], still);
    if (!still() || kept !== was) return false;
    let fresh = Object.keys(got).length > 0;
    if (body.wiped > kept.wiped) {
      Object.assign(kept, { wiped: body.wiped, goneRev: 0, boxes: {} });
      kept.gone = after(kept.gone, body.wiped);
      kept.owes = Object.keys(kept.gone).length > 0; // that went there with the rest
      toldAt = 0;
      if (kept.joined) own.keep((v) => v.at > body.wiped);
      fresh = true;
    }
    if (body.other) { if (fresh) { sift(); write(); } return true; }
    if (body.gone) {
      const said = unseal(body.gone, box.key, about(account, "gone", "")), add = {};
      for (const [m, when] of Object.entries(said)) if (when > (kept.gone[m] || 0)) add[m] = Math.min(when, Date.now());
      kept.gone = trim(Object.assign(kept.gone, add));
      kept.owes = Object.entries(kept.gone).some(([m, when]) => when > (said[m] || 0));
      if (Object.keys(add).length) { fresh = true; if (kept.joined) own.keep((v) => !isGone(v, add)); }
    } else if (!body.goneRev && kept.goneRev) kept.owes = Object.keys(kept.gone).length > 0; // its disk went back to before
    const wrote = kept.joined && kept.goneRev === body.goneRev;
    kept.goneRev = body.goneRev;
    kept.joined = true;
    for (const d of Object.keys(kept.boxes)) if (!body.there[d]) { delete kept.boxes[d]; fresh = true; }
    Object.assign(kept.boxes, got);
    if (fresh) sift();
    if (fresh || !wrote) write();
    return true;
  }

  // begin: the user said that the boxes in the way may go for this key to begin anew
  const sync = (begin) => box.inTurn(async () => {
    const m = of(), me = m?.visits;
    if (!me || !box.hasKey(me) || (begin && !box.begins(begin))) return;
    open(me);
    const k = box.key, { id } = m.who, still = () => box.mine() === me && box.key === k;
    const known = () => ({ kid: me.kid, wiped: kept.wiped, goneRev: kept.goneRev, have: Object.fromEntries(Object.entries(kept.boxes).map(([d, b]) => [d, b.seq])) });
    // → the answer, null: it ends here
    const heard = async (body) => {
      if (!still()) return null;
      if (!body) { box.says("away"); return null; }
      if (!await take(body, id, still)) return null;
      if (body.other) { box.says("other", body.other); return null; }
      return body;
    };
    const talk = async (more) => { const r = await ask("history", { account: id, device: me.device, ...known(), ...more }, true); return heard(r.status === 200 ? r.body : null); };

    let r = null;
    if (!begin) {
      const { wipe } = kept;
      if (!(r = await talk(wipe ? { wipe } : {}))) return;
      if (wipe && kept.wipe === wipe) { kept.wipe = 0; write(); } // (not taken: somebody's later one has it all)
      at = Date.now();
    }
    for (let i = 0; i < 4; i++) {
      if (r && kept.owes) {
        const n = changes;
        kept.gone = trim(kept.gone);
        if (!(r = await talk({ gone: seal(kept.gone, k, about(id, "gone", "")) }))) return;
        if (r.took && n === changes) { kept.owes = false; kept.waits = []; write(); }
        continue;
      }
      // (its box not there: somebody deleted everything, or there are too many of them)
      if (r && ((within(toldAt, EVERY) && !due) || (r.there[me.device] && !news))) break;
      const n = changes, z = await pack();
      if (!still()) return;
      r = await heard(await box.send(m.who, me.device, (seq) => ({ ...known(), box: seal({ name, z }, k, about(id, me.device, seq)), ...(begin ? { over: begin.over } : {}) }), still));
      if (!r) return;
      if (r.took) { toldAt = Date.now(); if (n === changes) news = due = false; if (!kept.owes) break; }
    }
    box.says("");
  });
  // this one's visits, packed so that the box fits
  async function pack() {
    const since = Date.now() - DAYS;
    for (let list = living(own.get().filter((v) => v.at > since && isWeb(v))).slice(-MOST); ; list = list.slice(Math.ceil(list.length / 4))) {
      const z = (await squeeze(JSON.stringify(list.map((v) => [v.url, String(v.title || "").slice(0, 300), v.at])), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })).toString("base64");
      if (!list.length || (z.length * 4 / 3 + 8192 < BOX && list.reduce((n, v) => n + v.url.length + 330, 0) * 3 < OPEN)) return z;
    }
  }

  // turned off with something deleted that nobody was told: it: { device, kid, key, wiped, wipe, goneRev, gone }. False: later
  async function last({ id }, it) {
    const key = Buffer.from(protect.open(it.key) || "", "base64");
    let { wiped, goneRev, gone } = it, r = null;
    const talk = async (more) => { const got = await ask("history", { account: id, device: it.device, kid: it.kid, wiped, goneRev, ...more }, true); r = got.status === 200 ? got.body : null; return !!r; };
    if (!await talk(it.wipe ? { wipe: it.wipe } : {})) return false;
    for (let i = 0; i < 4 && !r.other; i++) {
      if (r.wiped > wiped) { wiped = r.wiped; gone = after(gone, wiped); }
      if (!Object.keys(gone).length) return true;
      goneRev = r.goneRev;
      if (r.gone) for (const [m, when] of Object.entries(unseal(r.gone, key, about(id, "gone", "")))) gone[m] = Math.max(when, gone[m] || 0);
      if (!await talk({ gone: seal(trim(gone), key, about(id, "gone", "")) })) return false;
      if (r.took) return true;
    }
    return !!r.other;
  }

  function later(ms) {
    if (soon) return;
    soon = setTimeout(() => { soon = 0; sync(); }, ms);
    soon.unref?.();
  }
  // the user deleted something: written down whether or not it can be told now
  function deleted(m, f) {
    if (!m?.visits) return;
    box.hasKey(m.visits); open(m.visits);
    f(); news = true; changes++;
    if (box.key) gather();
    write(true);
    clearTimeout(soon); soon = 0; toldAt = 0;
    later(SOON);
  }
  const { state, on, settle, vaultOpened } = box;
  return {
    state, on, settle, vaultOpened,
    off(m) {
      clearTimeout(soon); soon = 0;
      if (!m?.visits) return Promise.resolve();
      box.hasKey(m.visits); open(m.visits);
      const { wiped, wipe, goneRev, gone } = kept, owes = box.key && kept.owes;
      files.drop(NAME);
      return box.off(m, wipe || owes ? { wiped, wipe, goneRev, gone: owes ? gone : {} } : null);
    },
    // signed out of RobinPass: what came sealed does not stay open here
    forget(m) { if (m?.visits) { open(m.visits); kept.boxes = {}; write(true); } box.forget(m); },
    start: () => sync(box.begin),
    // looked at (at each letter looked for in the list), or the window came to the front
    again() {
      if (looking) { asked = true; return; }
      if (!box.mine() || (within(at, FRESH) && box.need !== "away")) return;
      looking = true; asked = false;
      sync().finally(() => { looking = false; if (asked && box.need === "away") this.again(); }); // (the login came back while that one failed)
    },
    // a page was visited here
    changed() { if (!box.mine()) return; news = true; changes++; later(Math.max(SOON, toldAt + EVERY - Date.now())); },
    // the user went to another program (the PC may be turned off next), or Rove ends (now): what waited is told
    away(now) {
      if (!box.mine() || !(news || kept?.wipe || kept?.owes) || (!now && (within(toldAt, AWAY) || within(leftAt, AWAY)))) return box.inTurn(() => {});
      clearTimeout(soon); soon = 0; due = true; leftAt = Date.now();
      return sync();
    },
    // the user deletes an address, or everything: here (own) it is gone already. m: account.json, signed out as well
    gone(m, url) { deleted(m, () => {
      const when = Date.now(), s = protect.seal(JSON.stringify([url, when]));
      if (s) kept.waits.push(s);
      if (box.key) mark([[url, when]]); else unmarked = true;
    }); },
    wipe(m) { deleted(m, () => Object.assign(kept, { wipe: Date.now(), gone: {}, owes: false, waits: [], boxes: {} })); },
    // every visit of the account, newest first: own ones and the others'
    *newest() {
      const mine = own.get(), far = box.mine() && box.whose === box.mine() ? others : [];
      for (let i = mine.length - 1, j = far.length - 1; i >= 0 || j >= 0;) yield j < 0 || (i >= 0 && mine[i].at >= far[j].at) ? mine[i--] : far[j--];
    },
  };
}
module.exports = { visits, VISITS: NAME };
