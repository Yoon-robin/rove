// Rove's own small files (history.json, tabs.json, settings.json …): read at the start, written whole.
// A file is written beside itself, put on the disk (fsync) and only then given its name — without the
// fsync a power cut leaves the right name on a file of zeros. One that cannot be read is put aside
// (<name>.broken, for a look by hand), never written over as if it had been empty, and the last start's
// good copy (<name>.bak) is used. `copied`: which names have one → what a right one looks like. What the
// user deletes must not live on in those: renewCopies().
const { closeSync, copyFileSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeSync } = require("node:fs");
const { open } = require("node:fs/promises");
const { join } = require("node:path");

const WAIT = 800; // a burst of changes is one write
const RETRY = [1, 2, 5, 15, 60, 60, 60].map((s) => s * 1000); // a write that failed: a full disk, a virus checker holding the file
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const gone = (path) => { try { rmSync(path, { force: true }); } catch { /* held, or not a file */ } };

// at once, on this thread; a virus checker holds a new file for a moment, so a few tries
function putNow(path, text) {
  for (let i = 0; ; i++) {
    try {
      const fd = openSync(path + ".new", "w");
      try { const b = Buffer.from(text); for (let at = 0; at < b.length;) at += writeSync(fd, b, at); fsyncSync(fd); } finally { closeSync(fd); }
      return renameSync(path + ".new", path);
    } catch (e) { if (i === 3) { gone(path + ".new"); throw e; } pause(40); }
  }
}

function files({ home, copied = {}, log = () => {} }) {
  const at = (name) => join(home, name);
  const good = new Set(); // what is on the disk is what Rove has: may become the copy
  const lost = new Set(); // could not be read at this start: Rove has an older copy of it, or none
  const unread = new Set(); // there, but held by something: put aside before it is written over
  const waiting = new Map(); // name → { value, timer (null: gave up till the next change), tries }
  const writing = new Map(); // name → { value }: being written now

  function read(path, right) {
    for (let i = 0; ; i++) {
      try {
        const v = JSON.parse(readFileSync(path, "utf8"));
        if (!right(v)) throw new Error("not what is kept there");
        return v;
      } catch (e) { if (!["EBUSY", "EPERM", "EACCES"].includes(e.code) || i === 20) throw e; pause(50); }
    }
  }
  function aside(name) {
    try { renameSync(at(name), at(name) + ".broken"); } catch (e) { if (e.code !== "ENOENT") { unread.add(name); throw e; } }
    unread.delete(name);
  }
  function load(name, fallback) {
    const right = (v) => !!v && typeof v === "object" && (!fallback || Array.isArray(v) === Array.isArray(fallback)) && (!copied[name] || copied[name](v));
    try { const v = read(at(name), right); good.add(name); return v; } catch (e) {
      lost.add(name);
      if (e.code !== "ENOENT") {
        log(`${name} 못 읽음: ${e.code || e.name}`); // not e.message: JSON's quotes what is in the file
        try { aside(name); } catch { /* before the first write, then */ }
      }
    }
    if (!copied[name]) return fallback;
    // (also with no file at all: Rove ended after putting it aside, before the copy was written back)
    try { const v = read(at(name) + ".bak", right); log(`${name} 지난번 것으로 되살림`); save(name, v, true); return v; } catch { return fallback; }
  }

  // now: true when it is on the disk
  function save(name, value, now) {
    const w = waiting.get(name);
    if (now) {
      clearTimeout(w?.timer);
      waiting.delete(name);
      if (writing.has(name)) writing.get(name).old = true; // on its way: does not come after this one
      try { if (unread.has(name)) aside(name); putNow(at(name), JSON.stringify(value)); good.add(name); return true; } catch (e) { later(name, value, 0, e); return false; }
    } else if (w) { // the clock already runs: a page changing its title all the time must not put it off
      w.value = value;
      if (!w.timer) { w.tries = 0; w.timer = setTimeout(write, WAIT, name); }
    } else waiting.set(name, { value, tries: 0, timer: setTimeout(write, WAIT, name) });
  }
  function later(name, value, tries, e) {
    good.delete(name);
    if (!tries) log(`${name} 저장 못 함: ${e.code || e.name}`);
    const w = waiting.get(name); // changed meanwhile: that one, on this clock
    clearTimeout(w?.timer);
    waiting.set(name, { value: w ? w.value : value, tries: tries + 1, timer: tries < RETRY.length ? setTimeout(write, RETRY[tries], name) : null });
  }
  // off this thread: an fsync is tens of ms on a slow disk
  async function write(name) {
    const w = waiting.get(name);
    if (writing.has(name)) { w.timer = setTimeout(write, WAIT, name); return; }
    waiting.delete(name);
    writing.set(name, w);
    try {
      if (unread.has(name)) aside(name);
      const f = await open(at(name) + ".tmp", "w");
      try { await f.writeFile(JSON.stringify(w.value)); await f.sync(); } finally { await f.close(); }
      if (!w.old) { renameSync(at(name) + ".tmp", at(name)); good.add(name); }
    } catch (e) { if (!w.old) later(name, w.value, w.tries, e); }
    gone(at(name) + ".tmp"); // not left with what the user may delete next
    writing.delete(name);
  }
  // Rove ends: what waits and what is on its way, now
  function flush() {
    for (const [name, w] of new Map([...writing, ...waiting])) if (!w.old) save(name, w.value, true); // both: the waiting one is newer
  }

  // what is on the disk now, for a start that cannot read it
  function keepCopies(names = Object.keys(copied)) {
    for (const name of names) if (good.has(name)) try { copyFileSync(at(name), at(name) + ".bak.new"); renameSync(at(name) + ".bak.new", at(name) + ".bak"); } catch (e) { log(`${name} 사본 못 만듦: ${e.code}`); }
  }
  // the user deleted something of these: every older copy goes, and one without it takes their place. True: none is left
  function renewCopies(...names) {
    const old = names.flatMap((name) => [".bak", ".bak.new", ".broken", ".tmp"].map((end) => at(name) + end));
    old.forEach(gone);
    const clean = !old.some((path) => existsSync(path));
    keepCopies(names.filter((n) => copied[n]));
    return clean;
  }
  // not kept any more: it and every copy. True: nothing of it is left
  function drop(name) {
    clearTimeout(waiting.get(name)?.timer);
    waiting.delete(name);
    if (writing.has(name)) writing.get(name).old = true;
    good.delete(name);
    const all = ["", ".new", ".bak", ".bak.new", ".broken", ".tmp"].map((end) => at(name) + end);
    all.forEach(gone);
    return !all.some((path) => existsSync(path));
  }
  return { load, save, flush, keepCopies, renewCopies, drop, lost };
}
module.exports = { files, putNow, gone };
