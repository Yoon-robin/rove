// Scripts an extension puts by hand into a page it may read only since the user pressed it there ("activeTab") or
// allowed that site later (chrome.permissions.request): extension-api.cjs starts it. Electron's own chrome.scripting
// knows the sites of the manifest only, and nothing can be added to those while it runs. So for the rest Rove puts the
// script there: into a world of that extension's in the page (extension.preload.cjs, page()), with a chrome.* there as
// a content script has (content(), below): it talks with the extension's pages and worker, and has its storage.
//
// A page is trusted with no more than what was put in it: it speaks only for the extensions whose script it has.
const { ipcMain } = require("electron");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { readFile, realpath } = require("node:fs/promises");
const { join, sep } = require("node:path");

const CANNOT = "Cannot access contents of the page. Extension manifest must request permission to access the respective host.";
const NOBODY = "Could not establish connection. Receiving end does not exist.";
const FIRST_WORLD = 2000; // (Rove's own are up to 1005)

// can(ext, wc, url): may it touch that page of that tab; tabFor(ext, wc): the tab as it may know it
function start({ handle, router, ses, can, tabFor, wcOf }) {
  const worlds = new Map(); // extension → its world's number
  const worldOf = (id) => { if (!worlds.has(id)) worlds.set(id, FIRST_WORLD + worlds.size); return worlds.get(id); };
  const inside = new Map(); // page (a frame's document) → { wc, exts: the extensions with a script there }
  const forget = (wc, frame) => {
    for (const [f, at] of inside) if (at.wc === wc && (!frame || f === frame)) inside.delete(f);
    for (const t of [...turns.values()]) if (t.wc === wc && (!frame || t.frame === frame)) t.end({ error: "The frame was removed." });
  };
  // Electron does not say when a page takes a frame out: looked at while there are some with a script in
  const isGone = (f) => f.isDestroyed() || f.detached;
  let looking = null;
  const look = () => {
    for (const [f, at] of [...inside]) if (isGone(f)) forget(at.wc, f);
    for (const t of [...turns.values()]) for (const f of t.frames || []) if (isGone(f)) { t.frames.delete(f); t.hear({}); }
    if (![...inside].some(([f, at]) => f !== at.wc.mainFrame)) { clearInterval(looking); looking = null; }
  };
  const watched = new WeakSet();
  const watch = (wc) => {
    if (watched.has(wc)) return;
    watched.add(wc);
    wc.on("did-navigate", () => forget(wc));
    wc.on("did-frame-navigate", (_e, _url, _code, _text, isMain, pid, rid) => { if (!isMain) for (const f of [...inside.keys()]) if (!isGone(f) && f.processId === pid && f.routingId === rid) forget(wc, f); look(); });
    wc.on("render-process-gone", () => forget(wc));
    wc.once("destroyed", () => forget(wc));
  };

  // ---- a question on its way: how many are to answer, and whose word counts (the first that has one)
  const turns = new Map();
  function ask(count, more, send) {
    return new Promise((done, fail) => {
      const id = randomUUID();
      let left = count, silent = true;
      const end = (r) => { turns.delete(id); if ("error" in r) fail(new Error(r.error)); else done(r.value); };
      turns.set(id, { ...more, end, hear(r) {
        if ("value" in r || "error" in r) return end(r);
        silent &&= !!r.nobody;
        if (--left <= 0) end(silent ? { error: NOBODY } : { value: undefined });
      } });
      try { send(id); } catch (e) { end({ error: e.message }); } // (that frame went as it was asked)
    });
  }

  // ---- into the pages
  const frameId = (frame) => (frame === frame.top ? 0 : frame.frameTreeNodeId);
  // the frames it means, those it may touch. One of another site inside the pressed page is not that page
  function framesFor(ext, { tabId, frameIds, allFrames, documentIds } = {}) {
    if (documentIds) throw new Error("Rove finds no page by its documentId");
    const wc = wcOf(tabId), all = wc.mainFrame.framesInSubtree;
    if (frameIds) return frameIds.map((id) => { const f = all.find((x) => frameId(x) === id); if (!f) throw new Error(`No frame with id ${id} in tab with id ${tabId}`); if (!can(ext, wc, f.url)) throw new Error(CANNOT); return [wc, f]; });
    const may = (allFrames ? all : [wc.mainFrame]).filter((f) => can(ext, wc, f === wc.mainFrame ? wc.getURL() : f.url));
    if (!may.length) throw new Error(CANNOT);
    return may.map((f) => [wc, f]);
  }
  // Rove's preload is in a tab's own page, and in its frames only in a tab made for that (main.cjs pagePrefs)
  const reached = (wc, frame) => frame === wc.mainFrame || !!wc.getLastWebPreferences()?.nodeIntegrationInSubFrames;
  // a frame asked for by its id that cannot be reached is said so; of all frames, those that can
  const those = (target, frames) => frames.filter((at) => { const ok = reached(...at); if (!ok && target.frameIds) throw new Error("Rove cannot reach that frame in this tab"); return ok; });
  const send = (ext, [wc, frame], job) => {
    watch(wc);
    if (!inside.has(frame)) inside.set(frame, { wc, exts: new Set() });
    inside.get(frame).exts.add(ext.id);
    if (frame !== wc.mainFrame) looking ??= setInterval(look, 1000);
    // origin: the page may have gone elsewhere by the time this is there
    return ask(1, { wc, frame }, (turn) => frame.send("rove-put", turn, { ext: ext.id, world: worldOf(ext.id), name: ext.name, origin: new URL(frame.url).origin, setup: `(${content})(${JSON.stringify(about(ext))})`, ...job }));
  };
  const file = async (ext, name) => {
    try {
      const root = await realpath(ext.path), at = await realpath(join(root, String(name)));
      if (at.startsWith(root + sep)) return await readFile(at, "utf8");
    } catch { /* below */ }
    throw new Error(`Could not load file: '${name}'.`);
  };
  const sources = async (ext, files) => { const all = []; for (const f of files) all.push({ code: await file(ext, f), url: `chrome-extension://${ext.id}/${String(f).replace(/^\//, "")}` }); return all; };

  handle("scripting.executeScript", async ({ extension: ext }, { target, files, func, args = [], code, world = "ISOLATED" } = {}) => {
    const run = files ? await sources(ext, files) : [{ code: func ? `(${func})(...${JSON.stringify(args)})` : String(code) }];
    let frames = framesFor(ext, target); // (looked at after the files are read)
    if (world !== "MAIN") frames = those(target, frames);
    const all = await Promise.allSettled(frames.map(async (at) => {
      let result;
      if (world === "MAIN") for (const s of run) result = await at[1].executeJavaScript(s.code, true); else result = await send(ext, at, { run });
      return { frameId: frameId(at[1]), documentId: "", result: result ?? null };
    }));
    const bad = all.find((r) => r.status === "rejected");
    if (bad && (all.length === 1 || all.every((r) => r.status === "rejected"))) throw bad.reason;
    return all.filter((r) => r.status === "fulfilled").map((r) => r.value);
  });
  for (const [name, put] of [["insertCSS", true], ["removeCSS", false]]) handle(`scripting.${name}`, async ({ extension: ext }, { target, files, css, origin } = {}) => {
    const texts = files ? (await sources(ext, files)).map((s) => s.code) : [String(css ?? "")];
    for (const at of those(target, framesFor(ext, target))) for (const text of texts) await send(ext, at, { css: { text, put, user: origin === "USER" } });
  });

  // ---- between those scripts and the extension's own pages and worker (extension.preload.cjs answers "rove.ask")
  const listeners = () => router.listeners.get("rove.ask") || [];
  const asked = (ext, kind, more, ...args) => {
    const to = new Set(listeners().filter((l) => l.extensionId === ext.id));
    if (!to.size) throw new Error(NOBODY);
    return ask(to.size, { ...more, ext: ext.id, to }, (turn) => router.sendEvent(ext.id, "rove.ask", turn, kind, ...args));
  };
  handle("rove.answer", ({ type, sender, extension }, turn, r) => {
    const t = turns.get(turn);
    if (t?.ext !== extension.id) return;
    for (const l of t.to) if (l.type === type && (type !== "frame" || l.host === sender || l.host.wc === sender)) { t.to.delete(l); break; }
    t.hear(r);
  });
  // a page that shut before it answered (a popup) will not
  const sift = router.filterListeners.bind(router);
  router.filterListeners = (keep) => {
    sift(keep);
    const left = new Set(listeners());
    for (const t of [...turns.values()]) for (const l of t.to || []) if (!left.has(l)) { t.to.delete(l); t.hear({}); }
  };
  handle("rove.take", (_e, turn) => { const t = turns.get(turn); return !!t && !t.taken && (t.taken = true); }); // one of them does it
  handle("rove.tell", ({ extension: ext }, tabId, message, { frameId: only } = {}) => {
    const wc = wcOf(tabId), to = [...inside].filter(([f, at]) => at.wc === wc && at.exts.has(ext.id) && !isGone(f) && (only == null || frameId(f) === only)).map(([f]) => f);
    if (!to.length) throw new Error(NOBODY);
    return ask(to.length, { wc, frames: new Set(to) }, (turn) => { for (const f of to) f.send("rove-told", turn, ext.id, message, { id: ext.id, origin: `chrome-extension://${ext.id}` }); });
  });
  const speaks = (event, id) => event.sender.session === ses && inside.get(event.senderFrame)?.exts.has(id) && (ses.extensions || ses).getExtension(id);
  ipcMain.handle("rove-say", (event, id, kind, ...args) => {
    const ext = speaks(event, id), frame = event.senderFrame, wc = event.sender;
    if (!ext) throw new Error(NOBODY);
    if (kind === "message") return asked(ext, kind, { wc, frame }, args[0], { id, url: frame.url, origin: frame.origin, frameId: frameId(frame), tab: tabFor(ext, wc) });
    if (kind === "storage" && ext.manifest.permissions?.includes("storage")) return asked(ext, kind, { wc, frame }, ...args);
    throw new Error("Rove has no such thing in a page");
  });
  ipcMain.on("rove-answer", (event, turn, r) => { const t = turns.get(turn); if (t?.wc === event.sender && (t.frames ? t.frames.delete(event.senderFrame) : t.frame === event.senderFrame)) t.hear(r); });

  // what its world in a page knows of it: its manifest, and its words in the language it is shown in
  const known = new Map();
  (ses.extensions || ses).on("extension-unloaded", (_e, ext) => { known.delete(ext.id); for (const t of [...turns.values()]) if (t.ext === ext.id) t.end({ error: NOBODY }); for (const at of inside.values()) at.exts.delete(ext.id); });
  function about(ext) {
    if (known.has(ext.id)) return known.get(ext.id);
    const words = {}, own = ext.manifest.default_locale, lang = require("electron").app.getLocale().replace("-", "_");
    if (own) for (const l of new Set([own, lang.split("_")[0], lang])) try {
      for (const [k, m] of Object.entries(JSON.parse(readFileSync(join(ext.path, "_locales", l, "messages.json"), "utf8").replace(/^\ufeff/, "")))) words[k.toLowerCase()] = m;
    } catch { /* it has not that language */ }
    known.set(ext.id, { id: ext.id, manifest: ext.manifest, words, lang: lang.replace("_", "-") });
    return known.get(ext.id);
  }
}

// runs in the extension's world of a page, ahead of the first script put there: nothing from outside but `own` and the
// bridge the preload has put there (roveBridge)
function content({ id, manifest, words, lang }) {
  if (globalThis.chrome?.runtime?.id === id) return;
  const bridge = globalThis.roveBridge, runtime = { id };
  const asking = (f) => (...args) => { // a promise, or a callback with runtime.lastError while it runs
    const done = typeof args.at(-1) === "function" ? args.pop() : null, asked = (async () => f(...args))();
    if (!done) return asked;
    asked.then((v) => { done(v); }, (e) => { runtime.lastError = { message: e.message }; try { done(); } finally { delete runtime.lastError; } });
  };
  const say = async (...args) => { const r = await bridge.say(...args); if ("error" in r) throw new Error(r.error); return r.value; };
  const event = () => { const all = new Set(); return { all, addListener(f) { all.add(f); }, removeListener(f) { all.delete(f); }, hasListener: (f) => all.has(f), hasListeners: () => all.size > 0 }; };
  const heard = event(), out = ({ all, ...rest }) => rest, never = () => out(event());
  bridge.hear((turn, message, from) => {
    if (!heard.all.size) return bridge.answer(turn, { nobody: true });
    let open = false, over = false;
    const answer = (value) => { if (!over) { over = true; bridge.answer(turn, { value: value ?? null }); } };
    for (const f of [...heard.all]) try {
      const r = f(message, from, answer);
      if (r === true) open = true; else if (typeof r?.then === "function") { open = true; r.then(answer, (e) => { if (!over) { over = true; bridge.answer(turn, { error: String(e?.message || e) }); } }); }
    } catch (e) { reportError(e); }
    if (!open && !over) bridge.answer(turn, {});
  });
  const getURL = (path = "") => new URL(path, `chrome-extension://${id}/`).href;
  Object.assign(runtime, {
    getManifest: () => structuredClone(manifest), getURL, onMessage: out(heard), onConnect: never(),
    // (sendMessage(message, options): the options are for other extensions)
    sendMessage: asking((...a) => { const other = a.length > 1 && typeof a[0] === "string" && !(a.length === 2 && a[1] && typeof a[1] === "object" && "includeTlsChannelId" in a[1]); if (other && a[0] !== id) throw new Error("Could not establish connection. Receiving end does not exist."); return say("message", other ? a[1] : a[0]); }),
    connect() { throw new Error("chrome.runtime.connect is not available in a script Rove put in a page"); },
  });
  const area = (name) => ({ ...Object.fromEntries(["get", "set", "remove", "clear", "getBytesInUse"].map((k) => [k, asking((...a) => say("storage", name, k, a))])), onChanged: never() });
  const getMessage = (name, subs = []) => {
    if (name === "@@extension_id") return id;
    if (name === "@@ui_locale") return lang.replace("-", "_");
    const m = words[String(name).toLowerCase()], given = [].concat(subs), put = (s) => s.replace(/\$(\d)/g, (_, n) => given[n - 1] ?? "");
    const holders = Object.fromEntries(Object.entries(m?.placeholders || {}).map(([k, p]) => [k.toLowerCase(), p.content]));
    return m ? m.message.replace(/\$\$|\$(\w+)\$|\$(\d)/g, (all, k, n) => (all === "$$" ? "$" : n ? given[n - 1] ?? "" : put(holders[k.toLowerCase()] ?? ""))) : "";
  };
  globalThis.chrome = globalThis.browser = {
    runtime, extension: { getURL, inIncognitoContext: false },
    i18n: { getMessage, getUILanguage: () => lang },
    ...(manifest.permissions?.includes("storage") && { storage: { local: area("local"), sync: area("sync"), onChanged: never() } }),
  };
}

module.exports = { start };
