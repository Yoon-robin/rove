// What this Rove tells the account's others, and what it takes from them: bookmarks and a few settings. Only the
// working out is here, nothing is read, written or sent (account.cjs does that). The rules are the server's
// (yoonrobin.xyz server/rove-sync.mjs); this side follows three:
//   what is not on the server is seen from the thing itself. A bookmark without a number (v) was never there; one
//   renamed since has d; a setting is compared with what the server last had (kept). So nothing changed is
//   forgotten, whichever file a power cut left older.
//   a deletion is the user's own: written down when it is made (gone), never read from what is missing.
//   an answer never undoes what was changed while it was on its way.
const { createHash, randomBytes } = require("node:crypto");

const MOST = 400; // changes at once (the server's own limit)
const idOf = (url) => createHash("sha256").update(url).digest("base64url").slice(0, 22);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fits = (b) => /^https?:\/\//.test(b.url) && b.url.length <= 4096;

// k: which making of this address it is (starred, taken off and starred again are two), the same in every Rove
const name = (list) => { for (const b of list) b.k ||= randomBytes(9).toString("base64url"); };

// gone: [{ url, k }]; settings: { key: value }; kept: { key: { v, was } }
function changes({ bookmarks, gone, settings, kept }, most = MOST) {
  const list = [];
  for (const [set, value] of Object.entries(settings)) if (!kept[set] || !same(kept[set].was, value)) list.push({ set, value, v: kept[set]?.v });
  for (const g of gone) list.push({ del: true, url: g.url, k: g.k });
  for (const b of bookmarks) if ((!b.v || b.d) && fits(b)) list.push({ url: b.url, title: b.title, at: b.at, k: b.k, v: b.v });
  return { list: list.slice(0, most), left: Math.max(0, list.length - most) };
}

// answer: { rev, items, whole } the server's, to sent (a list from changes()). Gives the new bookmarks, gone and kept, and the
// settings to set; what it is given stays as it is
function apply({ bookmarks, gone, settings, kept }, { rev, items, whole }, sent) {
  const asked = new Map(sent.map((c) => [c.set ? `s:${c.set}` : c.del ? `d:${c.url}:${c.k}` : `b:${c.url}`, c]));
  const out = bookmarks.map((b) => ({ ...b })), at = new Map(out.map((b) => [b.url, b])), taken = new Set(), set = {};
  const nowKept = { ...kept }, live = new Set();
  const stillGone = gone.filter((g) => !asked.has(`d:${g.url}:${g.k}`)).map((g) => ({ ...g }));
  let ids = null, changed = false;
  for (const it of [...items].sort((a, b) => (a.at || 0) - (b.at || 0))) {
    if (it.set) {
      if (!(it.set in settings)) continue; // a newer Rove's
      const known = asked.has(`s:${it.set}`) ? asked.get(`s:${it.set}`).value : kept[it.set]?.was;
      if (same(settings[it.set], known) && !same(known, it.value)) set[it.set] = it.value;
      nowKept[it.set] = { v: it.v, was: it.value };
    } else if (it.gone) {
      ids ??= new Map(out.map((b) => [idOf(b.url), b]));
      const b = ids.get(it.id);
      if (b && (b.v || b.k === it.k)) { taken.add(b); changed = true; }
    } else if (it.url) {
      live.add(it.url);
      const mine = stillGone.find((g) => g.url === it.url), b = at.get(it.url), told = asked.get(`b:${it.url}`);
      // deleted here meanwhile: told next. One never told before, that the server had already from another Rove, goes by
      // that one's name (one told before does not: another name there is one made anew since)
      if (mine && told?.k === mine.k && !told.v) mine.k = it.k;
      if (mine?.k === it.k) continue;
      if (!b) {
        const made = { url: it.url, title: it.title, at: it.at, k: it.k, v: it.v };
        let i = out.length;
        while (i && out[i - 1].at > made.at) i--;
        out.splice(i, 0, made);
        at.set(made.url, made);
        ids?.set(idOf(made.url), made);
        changed = true;
        continue;
      }
      if (b.d && b.v && !told) continue; // renamed, not told yet: the server says which stands
      const since = !!told && told.title !== b.title; // renamed again while this was on its way
      if (!since && b.title !== it.title) { b.title = it.title; changed = true; }
      b.v = it.v;
      b.at = it.at;
      b.k = it.k;
      if (since) b.d = 1; else delete b.d;
    }
  }
  // all there is: what the account had and has no more was deleted, longer ago than it remembers one by one
  if (whole) for (const b of out) if (b.v && b.v <= rev && !live.has(b.url)) taken.add(b);
  return { bookmarks: out.filter((b) => !taken.has(b)), gone: stillGone, kept: nowKept, set, deleted: taken.size > 0, changed: changed || taken.size > 0 };
}
module.exports = { name, changes, apply, fits };
