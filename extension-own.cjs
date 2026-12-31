// Rove's own bookmarks, visits, downloads, closed tabs and tab groups, as chrome.* has them (extension-api.cjs starts it;
// main.cjs keeps them and gives `own`, below). Rove's are simpler than Chrome's: bookmarks are one list with no folders, a
// group has one of four colours. A call that needs more is refused, not half done.
//
// The user is asked before an extension has any of ASK: as it is added (extensions.cjs), else when it first calls for one
// (it was here before Rove had these, a new version or permissions.request() wants one more). Till then it hears nothing.
const { createHash } = require("node:crypto");
const { extname } = require("node:path");

const ASK = ["history", "topSites", "bookmarks", "downloads"];
const wants = (manifest) => ASK.filter((n) => manifest.permissions?.includes(n));

// Chrome's nine colours and Rove's four (main.cjs COLORS), each way
const TO_ROVE = { grey: "grey", blue: "blue", cyan: "blue", green: "blue", purple: "blue", orange: "apricot", red: "apricot", pink: "apricot", yellow: "white" };
const TO_CHROME = { grey: "grey", blue: "blue", apricot: "orange", white: "yellow" };
const BAR = "1", OTHER = "2"; // Chrome's bookmark bar, where all of Rove's are, and its other folder, empty

// a number for an address, the same at every start, with nothing to keep: a bookmark and a history item have one each
const numbers = new Map();
function idOf(url) {
  let id = numbers.get(url);
  if (!id) { if (numbers.size > 20_000) numbers.clear(); numbers.set(url, (id = String(parseInt(createHash("sha256").update(url).digest("hex").slice(0, 12), 16)))); }
  return id;
}
const some = (x) => (x == null ? [] : [].concat(x));
const web = (url) => { let u; try { u = new URL(url); } catch { /* below */ } if (!/^https?:$/.test(u?.protocol)) throw new Error(`Invalid URL: "${url}".`); return u.href; };
const inWords = (text) => { const all = String(text || "").toLowerCase().split(/\s+/).filter(Boolean); return (of) => { const low = of.toLowerCase(); return all.every((w) => low.includes(w)); }; };
const when = (t) => (typeof t === "string" && !/^\d+(\.\d+)?$/.test(t) ? Date.parse(t) : Number(t));

// A.tabs, tell(event name, ...args), tabFor(ext, tab), wcOf(id), winOf(id, event), currentOf(event): extension-api.cjs's.
// own: marks { list, add, set, drop }, visits { list, add, drop, between, clear }, sites(), files { list, get, retry, clear,
// show, dir, look }, closed { list, open }, groups { list, of, put, out, set, fold, move }, search(words, where, wc), ask(ext, names),
// unask(extension)
// may: { extension: { history: true, ... } }, as extensions.json has it; keep() saves it; ids: below
function start({ handle, tell, heard, A, has, may, ids, keep, free, own, tabFor, wcOf, winOf, currentOf, told }) {
  // ---- who may
  const asking = new Map(); // extension → the answer to come
  const mayUse = (ext, name) => !ASK.includes(name) || free(ext) || !!may[ext.id]?.[name];
  async function allow(ext, name) {
    if (mayUse(ext, name)) return;
    const no = () => { throw new Error(`chrome.${name}: the user has not allowed it`); };
    if (may[ext.id]?.[name] === false) no();
    if (!asking.has(ext.id)) {
      const names = ASK.filter((n) => has(ext, n) && may[ext.id]?.[n] === undefined);
      asking.set(ext.id, Promise.resolve(own.ask(ext, names)).then((yes) => {
        if (yes == null) return; // (it was turned off or taken out while asked about)
        may[ext.id] = { ...may[ext.id], ...Object.fromEntries(names.map((n) => [n, yes])) };
        keep();
      }).finally(() => asking.delete(ext.id)));
    }
    await asking.get(ext.id);
    if (!mayUse(ext, name)) no();
  }

  // ---- bookmarks: one list, in the bar
  const { marks } = own;
  // ids: { address: id }: one whose address an extension changed keeps the id it had, and no other is given that
  const markId = (url) => { if (ids[url]) return ids[url]; const taken = Object.values(ids); let of = url; while (taken.includes(idOf(of))) of += " "; return idOf(of); };
  const node = (b, index) => ({ id: markId(b.url), parentId: BAR, index, title: b.title, url: b.url, dateAdded: b.at, syncing: false });
  const all = () => marks.list().map(node);
  const folder = (id, title, index, children) => ({ id, parentId: "0", index, title, folderType: id === BAR ? "bookmarks-bar" : "other", syncing: false, ...(children && { children }) });
  const roots = (deep) => [folder(BAR, "북마크바", 0, deep && all()), folder(OTHER, "기타 북마크", 1, deep && [])];
  const mark = (id) => { const b = marks.list().find((x) => markId(x.url) === String(id)); if (!b) throw new Error("Can't find bookmark for id."); return b; };
  const nodeOf = (b) => node(b, marks.list().indexOf(b));
  const isRoot = (id) => ["0", BAR, OTHER].includes(String(id));
  const tree = () => ({ id: "0", title: "", syncing: false, children: roots(true) });
  handle("bookmarks.getTree", () => [tree()]);
  handle("bookmarks.getSubTree", (_e, id) => (String(id) === "0" ? [tree()] : isRoot(id) ? roots(true).filter((r) => r.id === String(id)) : [nodeOf(mark(id))]));
  handle("bookmarks.getChildren", (_e, id) => (String(id) === "0" ? roots() : String(id) === BAR ? all() : (isRoot(id) || mark(id), [])));
  handle("bookmarks.get", (_e, ids) => some(ids).map((id) => (String(id) === "0" ? { id: "0", title: "", syncing: false } : isRoot(id) ? roots().find((r) => r.id === String(id)) : nodeOf(mark(id)))));
  handle("bookmarks.getRecent", (_e, n) => all().sort((a, b) => b.dateAdded - a.dateAdded).slice(0, n));
  handle("bookmarks.search", (_e, q) => {
    const { query, url, title } = typeof q === "string" ? { query: q } : q || {}, has = inWords(query);
    return all().filter((b) => (!query || has(`${b.title} ${b.url}`)) && (url == null || b.url === web(url)) && (title == null || b.title === title));
  });
  const place = (parentId) => { if (parentId != null && ![BAR, OTHER].includes(String(parentId))) throw new Error("Can't find parent bookmark for id."); };
  handle("bookmarks.create", (_e, { parentId, title, url } = {}) => {
    place(parentId);
    if (url == null) throw new Error("Rove has no bookmark folders");
    return nodeOf(marks.add(web(url), title)); // (one there already: that one, as it is)
  });
  handle("bookmarks.update", (_e, id, { title, url } = {}) => {
    if (isRoot(id)) throw new Error("Can't modify the root bookmark folders.");
    const b = mark(id), to = url == null ? b.url : web(url);
    if (to !== b.url && marks.list().some((x) => x.url === to)) throw new Error("There is a bookmark of that address already");
    if (to !== b.url) { const had = markId(b.url); delete ids[b.url]; ids[to] = had; keep(); }
    return nodeOf(marks.set(b, { title, url: to }));
  });
  handle("bookmarks.move", () => { throw new Error("Rove has no bookmark folders, and keeps its bookmarks in the order they came"); });
  for (const name of ["remove", "removeTree"]) handle(`bookmarks.${name}`, (_e, id) => { if (isRoot(id)) throw new Error("Can't modify the root bookmark folders."); marks.drop(mark(id).url); });

  // ---- history: this Rove's own visits, not those of the account's others
  const { visits } = own;
  const pages = (list) => { // newest first, one for each address
    const by = new Map();
    for (const v of list) { const p = by.get(v.url); if (p) { p.visitCount++; if (v.at >= p.lastVisitTime) Object.assign(p, { lastVisitTime: v.at, title: v.title }); } else by.set(v.url, { id: idOf(v.url), url: v.url, title: v.title, lastVisitTime: v.at, visitCount: 1, typedCount: 0 }); }
    return [...by.values()].sort((a, b) => b.lastVisitTime - a.lastVisitTime);
  };
  handle("history.search", (_e, { text = "", startTime = Date.now() - 864e5, endTime = Infinity, maxResults = 100 } = {}) => {
    const has = inWords(text), from = when(startTime), to = when(endTime);
    // by the visits of that time; what is said of a page is of all its visits, as in Chrome
    const all = new Map(pages(visits.list()).map((p) => [p.url, p]));
    return pages(visits.list().filter((v) => v.at >= from && v.at < to)).map((p) => all.get(p.url)).filter((p) => has(`${p.title} ${p.url}`)).slice(0, maxResults || undefined);
  });
  handle("history.getVisits", (_e, { url } = {}) => { const at = web(url); return visits.list().filter((v) => v.url === at).map((v) => ({ id: idOf(at), visitId: String(v.at), visitTime: v.at, referringVisitId: "0", transition: "link", isLocal: true })); });
  handle("history.addUrl", (_e, { url, title } = {}) => { visits.add(web(url), title); });
  handle("history.deleteUrl", (_e, { url } = {}) => { visits.drop(web(url)); });
  handle("history.deleteRange", (_e, { startTime, endTime } = {}) => {
    const from = when(startTime), to = when(endTime);
    if (Number.isNaN(from) || Number.isNaN(to)) throw new Error("startTime and endTime are needed");
    visits.between(from, to);
  });
  handle("history.deleteAll", () => { visits.clear(); });
  handle("topSites.get", () => own.sites().map(({ url, title }) => ({ url, title })));

  // ---- downloads (a private window's are not among them)
  const { files } = own;
  const STATE = { progressing: "in_progress", completed: "complete" };
  const iso = (t) => (t ? new Date(t).toISOString() : undefined);
  const about = (d) => {
    const going = d.state === "progressing", done = d.state === "completed", total = d.total || -1;
    return { id: d.id, url: d.first || d.item?.getURLChain()[0] || d.url, finalUrl: d.url, referrer: "", filename: d.path, incognito: false, danger: d.asking ? "file" : "safe", mime: d.mime || "", startTime: iso(d.at), endTime: iso(d.end),
      state: STATE[d.state] || "interrupted", paused: !!d.item?.isPaused?.(), canResume: going ? !!d.item?.isPaused?.() : !done && !!(d.rest || d.item?.canResume?.()), ...(!going && !done && { error: d.state === "cancelled" ? "USER_CANCELED" : "NETWORK_FAILED" }),
      bytesReceived: d.received, totalBytes: done ? d.received : total, fileSize: done ? d.received : total, exists: !done || !files.isGone(d), ...(d.by && { byExtensionId: d.by.id, byExtensionName: d.by.name }) };
  };
  const file = (id) => { const d = files.list().find((x) => x.id === id); if (!d) throw new Error("Invalid download id"); return d; };
  const matching = (q = {}) => {
    const has = some(q.query).flatMap((t) => String(t).split(/\s+/)).filter(Boolean).map((t) => (t[0] === "-" && t.length > 1 ? (of) => !inWords(t.slice(1))(of) : inWords(t)));
    const same = ["id", "url", "finalUrl", "filename", "danger", "mime", "startTime", "endTime", "state", "paused", "error", "bytesReceived", "totalBytes", "fileSize", "exists"].filter((k) => q[k] != null);
    const like = [["filenameRegex", "filename"], ["urlRegex", "url"], ["finalUrlRegex", "finalUrl"]].filter(([k]) => q[k] != null).map(([k, of]) => [new RegExp(q[k]), of]);
    const than = [["startedBefore", "startTime", -1], ["startedAfter", "startTime", 1], ["endedBefore", "endTime", -1], ["endedAfter", "endTime", 1], ["totalBytesGreater", "totalBytes", 1], ["totalBytesLess", "totalBytes", -1]].filter(([k]) => q[k] != null);
    const list = files.list().map(about).filter((d) => has.every((f) => f(`${d.filename} ${d.url} ${d.finalUrl}`)) && same.every((k) => d[k] === q[k]) && like.every(([re, of]) => re.test(d[of] || ""))
      && than.every(([k, of, way]) => d[of] != null && (when(d[of]) - when(q[k])) * way > 0));
    const by = some(q.orderBy).map((k) => (k[0] === "-" ? [k.slice(1), -1] : [k, 1]));
    if (by.length) list.sort((a, b) => { for (const [k, way] of by) if (a[k] !== b[k]) return ((a[k] ?? "") < (b[k] ?? "") ? -1 : 1) * way; return 0; });
    return list.slice(0, q.limit === 0 ? undefined : q.limit ?? 1000);
  };
  // a name under the download folder, as Windows would have it: none that leads out of it, and no dot or space at its
  // end, which Windows drops ("tool.exe." would be a program that nobody was asked about)
  const named = (name) => {
    const parts = String(name).split(/[\\/]/);
    if (/^[a-z]:|^[\\/]/i.test(name) || parts.some((p) => !p.trim() || /^\.+$/.test(p.trim()))) throw new Error("Invalid filename");
    return parts.map((p) => { const own = p.replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/^\s+|[. ]+$/g, "") || "_"; return (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(own) ? `_${own}` : own).slice(-200); });
  };
  handle("downloads.download", async (event, { url, filename, conflictAction = "uniquify", saveAs, method, body, headers } = {}) => {
    let u; try { u = new URL(url, `chrome-extension://${event.extension.id}/`); } catch { throw new Error("Invalid URL"); }
    if (!/^(https?|data|chrome-extension):$/.test(u.protocol) && !u.href.startsWith(`blob:chrome-extension://${event.extension.id}/`)) throw new Error("Invalid URL");
    if (u.protocol === "chrome-extension:" && u.hostname !== event.extension.id) throw new Error("Invalid URL");
    if ((method && method !== "GET") || body != null) throw new Error("Rove downloads with GET only");
    const d = await files.get({ url: u.href, name: filename == null ? null : named(filename), over: conflictAction, saveAs: !!saveAs, by: { id: event.extension.id, name: event.extension.name },
      headers: Object.fromEntries(some(headers).map(({ name, value }) => [String(name), String(value ?? "")])) });
    return d.id;
  });
  handle("downloads.search", (_e, q) => { files.look(); return matching(q); });
  const going = (id) => { const d = file(id); if (d.state !== "progressing" || !d.item) throw new Error("Download must be in progress"); return d; };
  handle("downloads.pause", (_e, id) => { going(id).item.pause(); });
  handle("downloads.resume", (_e, id) => {
    const d = file(id);
    if (d.state === "progressing" && d.item) d.item.resume();
    else if (about(d).canResume) files.retry(d);
    else throw new Error("Download cannot be resumed");
  });
  handle("downloads.cancel", (_e, id) => { file(id).item?.cancel(); });
  handle("downloads.erase", (_e, q) => { const ids = matching({ ...q, limit: q?.limit ?? 0 }).filter((d) => d.state !== "in_progress").map((d) => d.id); files.clear(ids); return ids; }); // (off the list; a file that came stays)
  handle("downloads.removeFile", async (_e, id) => { const d = file(id); if (d.state !== "completed") throw new Error("Download must be complete"); await files.drop(d); });
  handle("downloads.show", (_e, id) => { files.show(file(id)); });
  handle("downloads.showDefaultFolder", () => { files.dir(); });
  handle("downloads.getFileIcon", (_e, id, { size = 32 } = {}) => files.icon(file(id), size));

  // ---- closed tabs and windows, newest first
  const names = new WeakMap(); // a closed one → its id
  let next = 0;
  const nameOf = (x) => { if (!names.has(x)) names.set(x, String(++next)); return names.get(x); };
  const tabNames = new WeakMap(); // a closed window → its tabs' ids
  const tabsOf = (x) => { if (!tabNames.has(x)) tabNames.set(x, x.urls.map(() => String(++next))); return tabNames.get(x); };
  const session = (ext, x) => {
    const tab = (url, title, index, pinned, active) => tabFor(ext, { index, windowId: -1, active, highlighted: active, selected: active, pinned: !!pinned, incognito: false, url, title: title || url, sessionId: x.urls ? tabsOf(x)[index] : nameOf(x), groupId: -1 });
    return { lastModified: Math.floor((x.when || 0) / 1000), ...(x.urls ? { window: { focused: false, incognito: false, alwaysOnTop: false, state: "normal", type: "normal", sessionId: nameOf(x), tabs: x.urls.map((u, i) => tab(u, x.titles?.[i], i, x.pinned?.[i], i === x.active)) } }
      : { tab: tab(x.url, x.title, x.from?.at ?? 0, x.from?.pinned, false) }) };
  };
  handle("sessions.getRecentlyClosed", ({ extension }, { maxResults = 25 } = {}) => own.closed.list().toReversed().slice(0, maxResults).map((x) => session(extension, x)));
  handle("sessions.restore", (event, id) => {
    const all = own.closed.list(), of = (y) => (y.urls ? tabsOf(y).indexOf(String(id)) : -1);
    const x = id == null ? all.at(-1) : all.find((y) => nameOf(y) === String(id) || of(y) >= 0), nth = x && of(x) >= 0 ? of(x) : null;
    if (!x) throw new Error(id == null ? "There are no recently closed sessions." : `Invalid session id: "${id}".`);
    const at = Math.floor(Date.now() / 1000), { wc, win } = own.closed.open(x, nth);
    if (nth != null) tabsOf(x).splice(nth, 1);
    return { lastModified: at, ...(wc ? { tab: told(event, wc) } : { window: { id: win.id, focused: win.isFocused(), incognito: false, alwaysOnTop: false, state: "normal", type: "normal" } }) };
  });

  // ---- tab groups
  const { groups } = own;
  const asChrome = ({ id, windowId, name, color, collapsed }) => ({ id, windowId, title: name || "", color: TO_CHROME[color] || "grey", collapsed: !!collapsed, shared: false });
  const group = (id) => { const g = groups.list().find((x) => x.id === id); if (!g) throw new Error(`No group with id: ${id}.`); return g; };
  handle("tabGroups.get", (_e, id) => asChrome(group(id)));
  handle("tabGroups.query", (event, { windowId, title, color, collapsed } = {}) => groups.list().map(asChrome).filter((g) => (windowId == null || g.windowId === (windowId === -2 ? currentOf(event) : windowId))
    && (title == null || g.title === title) && (color == null || g.color === TO_CHROME[TO_ROVE[color]]) && (collapsed == null || g.collapsed === collapsed)));
  handle("tabGroups.update", (_e, id, { title, color, collapsed } = {}) => {
    group(id);
    if (color != null && !TO_ROVE[color]) throw new Error(`Invalid color: "${color}".`);
    groups.set(id, { name: title, color: TO_ROVE[color] });
    if (typeof collapsed === "boolean") groups.fold(id, collapsed);
    return asChrome(group(id));
  });
  handle("tabGroups.move", (_e, id, { index = -1, windowId } = {}) => {
    const g = group(id);
    if (windowId != null && windowId !== g.windowId) throw new Error("Rove moves a group in its own window only");
    if (groups.move(id, index)) tell("tabGroups.onMoved", asChrome(group(id))); // (only an extension moves a whole group)
    return asChrome(group(id));
  });
  handle("tabs.group", (event, { tabIds, groupId, createProperties } = {}) => {
    const wcs = some(tabIds).map(wcOf);
    if (!wcs.length) throw new Error("tabIds is needed");
    if (groupId != null) group(groupId);
    return groups.put(wcs, groupId ?? null, groupId != null ? null : winOf(createProperties?.windowId, event));
  });
  handle("tabs.ungroup", (_e, ids) => { groups.out(some(ids).map(wcOf)); });

  handle("search.query", (event, { text, disposition = "CURRENT_TAB", tabId } = {}) => {
    if (!text) throw new Error("Empty text parameter.");
    own.search(String(text), tabId == null ? disposition : "CURRENT_TAB", tabId == null ? null : wcOf(tabId));
  });

  // ---- what changed: told from what is there now and what was at the last look (main.cjs looks as it tells its screens),
  // so that it is the same whoever changed it. Kept only while some extension listens
  const was = {};
  const by = (list, key) => new Map(list.map((x) => [key(x), x]));
  const KINDS = {
    bookmarks: { now: () => { const list = marks.list(); return was.bookmarks?.from === list && was.bookmarks.times === marks.times() ? null : Object.assign(by(list.map((b, i) => node({ ...b }, i)), (n) => n.id), { from: list, times: marks.times() }); },
      tell(old, now) {
        for (const [id, n] of old) if (!now.has(id)) tell("bookmarks.onRemoved", id, { parentId: BAR, index: n.index, node: n });
        for (const [id, n] of now) { const o = old.get(id); if (!o) tell("bookmarks.onCreated", id, n); else if (o.title !== n.title || o.url !== n.url) tell("bookmarks.onChanged", id, { title: n.title, url: n.url }); }
      } },
    downloads: { now: () => by(files.list().map(about), (d) => d.id),
      tell(old, now) {
        for (const id of old.keys()) if (!now.has(id)) tell("downloads.onErased", id);
        for (const [id, d] of now) {
          const o = old.get(id);
          if (!o) { tell("downloads.onCreated", d); continue; }
          const change = Object.fromEntries(["url", "finalUrl", "filename", "danger", "mime", "startTime", "endTime", "state", "canResume", "paused", "error", "totalBytes", "fileSize", "exists"]
            .filter((k) => o[k] !== d[k]).map((k) => [k, { ...(o[k] !== undefined && { previous: o[k] }), ...(d[k] !== undefined && { current: d[k] }) }]));
          if (Object.keys(change).length) tell("downloads.onChanged", { id, ...change });
        }
      } },
    tabGroups: { now: () => by(groups.list().map(asChrome), (g) => g.id),
      tell(old, now) {
        for (const [id, g] of old) if (!now.has(id)) tell("tabGroups.onRemoved", g);
        for (const [id, g] of now) { const o = old.get(id); if (!o) tell("tabGroups.onCreated", g); else if (["title", "color", "collapsed", "windowId"].some((k) => o[k] !== g[k])) tell("tabGroups.onUpdated", g); }
      } },
    sessions: { now: () => ({ last: own.closed.list().at(-1), many: own.closed.list().reduce((n, x) => n + (x.urls?.length ?? 1), 0) }), tell(old, now) { if (old.last !== now.last || old.many !== now.many) tell("sessions.onChanged"); } },
    // a tab's group, which the library compares when it is told to look at that tab
    tabs: { now: () => groups.of(), tell(old, now) { for (const [tab, g] of now) if ((old.get(tab) ?? null) !== g) A.tabs.onUpdated(tab); } },
  };
  function look(...kinds) {
    for (const k of kinds.length ? kinds : Object.keys(KINDS)) {
      if (!KINDS[k] || !heard(k)) { delete was[k]; continue; }
      const now = KINDS[k].now(), old = was[k];
      if (!now) continue;
      was[k] = now;
      if (old) KINDS[k].tell(old, now);
    }
  }
  return {
    allow, mayUse, look, gone: own.unask,
    // the first to listen: what is there now is not news, nor what changed since the last one stopped
    base(kind) { delete was[kind]; look(kind); },
    // turned off and on again: what was refused may be asked anew
    again(id) { if (may[id]) { for (const n in may[id]) if (!may[id][n]) delete may[id][n]; keep(); } },
    visited(v) { if (heard("history")) tell("history.onVisited", pages(visits.list().filter((x) => x.url === v.url))[0]); },
    unvisited(before, after) { if (!heard("history") || before.length === after.length) return; const left = new Set(after.map((v) => v.url)); tell("history.onVisitRemoved", { allHistory: !after.length, urls: after.length ? [...new Set(before.map((v) => v.url))].filter((u) => !left.has(u)) : [] }); },
  };
}

module.exports = { start, wants, ASK };
