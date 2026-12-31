// The tabs open in the account's other Roves, and this one's for them (ADR-008; the server's half is in
// yoonrobin.xyz server/rove-sync.mjs). Each Rove has one sealed box there (boxes.cjs), written over a moment after
// its tabs change; the others' are fetched when somebody looks. A closed Rove's stays, so that what was open on the
// PC at home is found at school. Nothing of a private window, and only web addresses.
const { seal, unseal } = require("./sealed.cjs");
const { boxes, within } = require("./boxes.cjs");

const SOON = 2000; // a burst of changes is one box
const MOST = 200, LONG = 2048; // tabs, and an address's length: the server takes 96 KB
const FRESH = 10e3;
const TITLES = 5 * 60e3; // only a title changed (a page may do that every second)
const AGAIN = 864e5; // told again though nothing changed: the server lets go of what is a month old
const isWeb = (t) => typeof t?.url === "string" && /^https?:\/\//.test(t.url) && t.url.length <= LONG;

// list(): this Rove's tabs [{ url, title }], those it had last when there is no window, null when none was there yet. The others: boxes.cjs
function openTabs({ of, ask, save, vaultKey, protect, list, name, tell, log }) {
  let told = "", names = "", toldAt = 0, soon = 0, at = 0, others = [];
  const about = (account, device, n) => [account, "tabs", device, String(n)];
  const box = boxes({ use: "tabs", path: "tabs", owed: "untold", title: "열린 탭을", of, ask, save, vaultKey, protect, tell, log, push: () => push(),
    anew() { told = ""; others = []; at = 0; } });

  // begin: the user said that the boxes in the way may go for this key to begin anew
  const push = (begin) => box.inTurn(async () => {
    const m = of(), tabs = m?.tabs;
    if (!tabs || !box.hasKey(tabs)) return;
    if (begin ? !box.begins(begin) : box.need === "other") return;
    const mine = list()?.filter(isWeb).slice(0, MOST).map((t) => ({ url: t.url, title: String(t.title || "").slice(0, 120) }));
    if (!mine) return;
    while (mine.length && Buffer.byteLength(JSON.stringify(mine)) > 60e3) mine.pop();
    const now = JSON.stringify(mine.map((t) => t.url)), titles = JSON.stringify(mine.map((t) => t.title)), k = box.key, { kid } = tabs;
    if (!begin && now === told && within(toldAt, titles === names ? AGAIN : TITLES)) return;
    told = ""; // till the answer: it may be there though the answer was lost
    const still = () => box.mine() === tabs && box.key === k;
    const r = await box.send(m.who, tabs.device, (n) => ({ kid, box: seal({ name, tabs: mine }, k, about(m.who.id, tabs.device, n)), ...(begin ? { over: begin.over } : {}) }), still);
    if (!still()) return; // turned off, or another key, meanwhile
    if (!r) return box.says("away");
    if (r.other) return box.says("other", r.other);
    told = now; names = titles; toldAt = Date.now();
    box.says("");
  });
  const { state, on, settle, vaultOpened, forget } = box;
  return {
    state, on, settle, vaultOpened, forget,
    off(m) { clearTimeout(soon); soon = 0; return box.off(m); },
    start: () => push(box.begin),
    // Rove ends: what waited, now
    ending() { clearTimeout(soon); soon = 0; return push(); },
    // (other: only asked whether that key is still there)
    again() { if (box.need === "other") this.look(); else push(); },
    changed() {
      if (soon || !box.mine()) return;
      soon = setTimeout(() => { soon = 0; push(); }, SOON);
      soon.unref?.();
    },
    // the others', newest first: [{ name, at, tabs }]
    look(mine = box.mine()) { return box.inTurn(async () => {
      const m = of(), tabs = m?.tabs;
      if (!tabs || tabs !== mine || !box.hasKey(tabs) || within(at, FRESH)) return;
      others = []; at = 0; // till the answer: signed out meanwhile, there is none
      const k = box.key, r = await ask("tabs", { account: m.who.id, kid: tabs.kid, device: tabs.device });
      if (box.mine() !== tabs || box.key !== k) return;
      if (r.status !== 200) return box.says("away");
      if (r.body.other) return box.says("other", r.body.other);
      at = Date.now();
      if (box.need) { box.says(""); push(); } // reached, or the other key is not there any more
      others = r.body.boxes.flatMap((b) => {
        try {
          const it = unseal(b.box, k, about(m.who.id, b.device, b.seq));
          return [{ name: String(it.name).slice(0, 60), at: b.at, tabs: it.tabs.filter(isWeb).map((t) => ({ url: t.url, title: String(t.title || "") })) }];
        } catch (e) { log(`다른 기기의 탭을 못 엶: ${e.message}`); return []; }
      }).filter((b) => b.tabs.length).sort((a, b) => b.at - a.at);
    }).then(() => (mine && box.whose === mine && box.mine() === mine ? others : [])); },
  };
}
module.exports = { openTabs };
