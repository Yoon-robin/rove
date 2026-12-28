// The tabs open in the account's other Roves, and this one's for them (ADR-008; the server's half is in
// yoonrobin.xyz server/rove-sync.mjs). Each Rove has one sealed box there (sealed.cjs), written over a moment after
// its tabs change; the others' are fetched when somebody looks. A closed Rove's stays, so that what was open on the
// PC at home is found at school. Nothing of a private window, and only web addresses.
//
// Kept in account.json, tabs: { device, kid, key } — there while it is on. key: out of the vault once it was opened, and
// closed again with Windows' own (protect), so that a locked vault stops nothing. untold: [device], turned off while the
// server could not be told: its box is taken away when it can.
const { randomBytes } = require("node:crypto");
const { kidOf, seal, unseal } = require("./sealed.cjs");

const SOON = 2000; // a burst of changes is one box
const MOST = 200, LONG = 2048; // tabs, and an address's length: the server takes 96 KB
const FRESH = 10e3;
const TITLES = 5 * 60e3; // only a title changed (a page may do that every second)
const AGAIN = 864e5; // told again though nothing changed: the server lets go of what is a month old
const within = (at, ms) => { const d = Date.now() - at; return d >= 0 && d < ms; }; // (a clock may go back)
const isWeb = (t) => typeof t?.url === "string" && /^https?:\/\//.test(t.url) && t.url.length <= LONG;

// of(): account.json while the account goes, else null; ask, save: account.cjs's (save(true): no older copy either).
// vaultKey(use, account): from the open vault, null when it is locked. list(): this Rove's tabs [{ url, title }], null
// when there is no window to say. m, below: account.json, also where the account is not going
function openTabs({ of, ask, save, vaultKey, protect, list, name, tell, log }) {
  let told = "", names = "", toldAt = 0, soon = 0, seq = 0, at = 0, others = [], key = null, whose = null;
  let need = ""; // vault: to be opened first | other: what is there was sealed with another vault's key | away
  let there = ""; // other: that key's kid
  let line = Promise.resolve(); // one thing after another
  const inTurn = (f) => (line = line.then(f).catch((e) => log(`열린 탭을 못 맞춤: ${e.message}`)));
  const says = (what) => { if (need !== what) { need = what; tell(); } };
  const about = (account, device, n) => [account, "tabs", device, String(n)];
  const next = () => (seq = Math.max(seq + 1, Date.now()));
  const anew = () => { told = ""; need = ""; others = []; at = 0; };

  function hasKey(tabs) {
    if (whose !== tabs) { whose = tabs; key = null; anew(); } // turned on anew, or another account's
    if (!key && tabs.key) { const k = protect.open(tabs.key); if (k) key = Buffer.from(k, "base64"); }
    if (!key) says("vault");
    return !!key;
  }
  // body(seq): what is told; still(): it is still to be. The server's answer, null: none. It is no use of the login (true)
  async function tellServer(who, device, body, still = () => true) {
    for (let i = 0; i < 2 && still(); i++) {
      const n = next(), r = await ask("tabs", { account: who.id, device, seq: n, ...body(n) }, true);
      if (r.status !== 200) return null;
      if (!r.body.late) return r.body;
      seq = r.body.late; // this PC's clock went back
    }
    return null;
  }
  // begin: { tabs, key, over }: the user said that the boxes of over, a kid, may go for this key to begin anew
  const push = (begin) => inTurn(async () => {
    const m = of(), tabs = m?.tabs;
    if (!tabs || !hasKey(tabs)) return;
    if (begin ? need !== "other" || there !== begin.over || tabs !== begin.tabs || key !== begin.key : need === "other") return;
    const mine = list()?.filter(isWeb).slice(0, MOST).map((t) => ({ url: t.url, title: String(t.title || "").slice(0, 120) }));
    if (!mine) return;
    while (mine.length && Buffer.byteLength(JSON.stringify(mine)) > 60e3) mine.pop();
    const now = JSON.stringify(mine.map((t) => t.url)), titles = JSON.stringify(mine.map((t) => t.title)), k = key, { kid } = tabs;
    if (!begin && now === told && within(toldAt, titles === names ? AGAIN : TITLES)) return;
    told = ""; // till the answer: it may be there though the answer was lost
    const still = () => of()?.tabs === tabs && key === k;
    const r = await tellServer(m.who, tabs.device, (n) => ({ kid, box: seal({ name, tabs: mine }, k, about(m.who.id, tabs.device, n)), ...(begin ? { over: begin.over } : {}) }), still);
    if (!still()) return; // turned off, or another key, meanwhile
    if (!r) return says("away");
    if (r.other) { there = r.other; return says("other"); }
    told = now; names = titles; toldAt = Date.now();
    says("");
  });
  // the vault was opened: its key, where one is missing or the vault has a new one
  function vaultOpened() {
    const m = of(), tabs = m?.tabs;
    if (!tabs) return;
    const has = hasKey(tabs), k = vaultKey("tabs", m.who.id);
    if (!k || (has && k.equals(key))) return;
    key = k;
    Object.assign(tabs, { kid: kidOf(k), key: protect.seal(k.toString("base64")) });
    save(true);
    anew();
    push(); tell();
  }
  // the boxes that are to go, as far as the server can be told
  function settle({ who, untold }) {
    if (!untold?.length) return Promise.resolve();
    const all = [...untold]; // (signed out, account.json forgets them before their turn comes)
    return inTurn(async () => {
      for (const device of all) {
        if (!await tellServer(who, device, () => ({ box: null }))) return;
        untold.splice(untold.indexOf(device) >>> 0, 1); // the list itself: a copy of account.json has the same one
        save();
      }
    });
  }
  function off(m) {
    if (!m?.tabs) return Promise.resolve();
    m.untold = [...(m.untold || []), m.tabs.device];
    delete m.tabs;
    clearTimeout(soon); soon = 0;
    whose = null; key = null; anew();
    save(true);
    return settle(m);
  }
  return {
    state: (m) => ({ on: !!m?.tabs, need: of()?.tabs ? need : "" }),
    on() {
      const m = of();
      if (!m || m.tabs) return;
      m.tabs = { device: randomBytes(9).toString("base64url") };
      save();
      vaultOpened(); tell();
    },
    off, settle, vaultOpened,
    // this Rove is signed out of RobinPass
    forget(m) {
      if (!m?.tabs) return;
      key = null;
      m.tabs.key = null;
      save(true);
      anew(); says("vault");
    },
    start: () => push({ tabs: whose, key, over: there }),
    // (other: only asked whether that key is still there)
    again() { if (need === "other") this.look(); else push(); },
    changed() {
      if (soon || !of()?.tabs) return;
      soon = setTimeout(() => { soon = 0; push(); }, SOON);
      soon.unref?.();
    },
    // the others', newest first: [{ name, at, tabs }]
    look(mine = of()?.tabs) { return inTurn(async () => {
      const m = of(), tabs = m?.tabs;
      if (!tabs || tabs !== mine || !hasKey(tabs) || within(at, FRESH)) return;
      others = []; at = 0; // till the answer: signed out meanwhile, there is none
      const k = key, r = await ask("tabs", { account: m.who.id, kid: tabs.kid, device: tabs.device });
      if (of()?.tabs !== tabs || key !== k) return;
      if (r.status !== 200) return says("away");
      if (r.body.other) { there = r.body.other; return says("other"); }
      at = Date.now();
      if (need) { says(""); push(); } // reached, or the other key is not there any more
      others = r.body.boxes.flatMap((b) => {
        try {
          const it = unseal(b.box, k, about(m.who.id, b.device, b.seq));
          return [{ name: String(it.name).slice(0, 60), at: b.at, tabs: it.tabs.filter(isWeb).map((t) => ({ url: t.url, title: String(t.title || "") })) }];
        } catch (e) { log(`다른 기기의 탭을 못 엶: ${e.message}`); return []; }
      }).filter((b) => b.tabs.length).sort((a, b) => b.at - a.at);
    }).then(() => (mine && whose === mine && of()?.tabs === mine ? others : [])); },
  };
}
module.exports = { openTabs };
