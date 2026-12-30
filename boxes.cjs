// What this Rove has for the account's other ones, in sealed boxes at the server (ADR-008): the open tabs
// (open-tabs.cjs) and the visits (visits.cjs), each turned on by itself. Here is what the two have alike: the key,
// turning it on and off, and one thing after another. What is in a box and when it goes is theirs.
//
// Kept in account.json, under use: { device, kid, key } — there while it is on. key: out of the vault once it was opened,
// and closed again with Windows' own (protect), so that a locked vault stops nothing. Under owed: [device], turned off
// while the server could not be told: its box is taken away when it can. ({ device, ... }: last(who, it) goes first.)
const { randomBytes } = require("node:crypto");
const { kidOf } = require("./sealed.cjs");

// of(): account.json while the account goes, else null; ask, save: account.cjs's (save(true): no older copy either).
// vaultKey(use, account): from the open vault, null when it is locked. anew(): another key or account, or turned on anew:
// what was known goes. push(): this one's is told. m, below: account.json, also where the account is not going
function boxes({ use, path, owed, title, of, ask, save, vaultKey, protect, tell, log, anew, push, last = async () => true }) {
  let key = null, whose = null, seq = 0;
  let need = ""; // vault: to be opened first | other: what is there was sealed with another vault's key | away
  let there = ""; // other: that key's kid
  let line = Promise.resolve();
  const inTurn = (f) => (line = line.then(f).catch((e) => log(`${title} 못 맞춤: ${e.message}`)));
  const says = (what, kid) => { if (kid) there = kid; if (need !== what) { need = what; tell(); } };
  const mine = () => of()?.[use];
  const reset = () => { need = ""; anew(); };

  function hasKey(at) {
    if (whose !== at) { whose = at; key = null; reset(); }
    if (!key && at.key) { const k = protect.open(at.key); if (k) key = Buffer.from(k, "base64"); }
    if (!key) says("vault");
    return !!key;
  }
  // body(seq): what is told; still(): it is still to be. The server's answer, null: none. It is no use of the login (true)
  async function send(who, device, body, still = () => true) {
    for (let i = 0; i < 2 && still(); i++) {
      const n = (seq = Math.max(seq + 1, Date.now())), r = await ask(path, { account: who.id, device, seq: n, ...body(n) }, true);
      if (r.status !== 200) return null;
      const last = r.body.late || (r.body.took === false && r.body.seq) || 0;
      if (last < n) return r.body;
      seq = last; // this PC's clock went back
    }
    return null;
  }
  // the vault was opened: its key, where one is missing or the vault has a new one
  function vaultOpened() {
    const m = of(), at = m?.[use];
    if (!at) return;
    const has = hasKey(at), k = vaultKey(use, m.who.id);
    if (!k || (has && k.equals(key))) return;
    key = k;
    Object.assign(at, { kid: kidOf(k), key: protect.seal(k.toString("base64")) });
    save(true);
    reset();
    push(); tell();
  }
  // the boxes that are to go, as far as the server can be told
  function settle(m) {
    const list = m[owed];
    if (!list?.length) return Promise.resolve();
    const all = [...list]; // (signed out, account.json forgets them before their turn comes)
    return inTurn(async () => {
      for (const it of all) {
        if (it.device && !await last(m.who, it) || !await send(m.who, it.device || it, () => ({ box: null }))) return;
        list.splice(list.indexOf(it) >>> 0, 1); // the list itself: a copy of account.json has the same one
        save();
      }
    });
  }
  function off(m, more) {
    if (!m?.[use]) return Promise.resolve();
    m[owed] = [...(m[owed] || []), more ? { ...m[use], ...more } : m[use].device];
    delete m[use];
    whose = null; key = null; reset();
    save(true);
    return settle(m);
  }
  function on() {
    const m = of();
    if (!m || m[use]) return;
    m[use] = { device: randomBytes(9).toString("base64url") };
    save();
    vaultOpened(); tell();
  }
  // this Rove is signed out of RobinPass
  function forget(m) {
    if (!m?.[use]) return;
    key = null;
    m[use].key = null;
    save(true);
    reset(); says("vault");
  }
  return { on, off, settle, vaultOpened, forget, hasKey, send, inTurn, says, mine,
    state: (m) => ({ on: !!m?.[use], need: mine() ? need : "" }),
    get key() { return key; }, get need() { return need; }, get whose() { return whose; },
    // what the user says may go: the boxes of the key that is in the way, for this one's
    get begin() { return { at: whose, key, over: there }; },
    begins: (b) => need === "other" && there === b.over && whose === b.at && key === b.key };
}
const within = (at, ms) => { const d = Date.now() - at; return d >= 0 && d < ms; }; // (a clock may go back)
module.exports = { boxes, within };
