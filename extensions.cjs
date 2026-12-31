// Chrome extensions (1.2, robin 2026-11-26 "chrome 확장기능 rove에서 쓸수있게해줘야지 왜안돼").
// electron-chrome-extensions gives extensions the chrome.* API (tabs, windows,
// the toolbar button and its popup, context menus) and electron-chrome-web-store
// lets chromewebstore.google.com install into Rove ("Chrome에 추가"), keeps the
// installed ones up to date and loads them at start.
//
// Only the normal session (persist:rove): Electron has no extensions in an
// in-memory one, so a private window has none (as Chrome's default).
// Pages of that session get two preloads: chrome.* for the extensions' own pages
// and workers (extension.preload.cjs, with extension-api.cjs behind it), and the
// web store's install API (on chromewebstore.google.com only).
//
// Electron's own webRequest (our ad blocking, blocker.cjs) takes the place of
// an extension's chrome.webRequest, and declarativeNetRequest is not there:
// an ad blocking extension does nothing here, Rove's own blocking does that.
// So the ask before such an install says so (blocksRequests).
const { app, nativeImage, session, webContents } = require("electron");
const { existsSync, readdirSync, readFileSync } = require("node:fs");
const { rm } = require("node:fs/promises");
const { isAbsolute, join, relative } = require("node:path");
const { ElectronChromeExtensions } = require("electron-chrome-extensions");
const extensionApi = require("./extension-api.cjs");
const { wants } = require("./extension-own.cjs");
const webStore = require("electron-chrome-web-store");

const STORE = "https://chromewebstore.google.com/";
// The store (and Google's bar over it) asks to switch to Chrome: "Chrome으로
// 전환하여 확장 프로그램 및 테마 설치" over every item and a "Chrome으로
// 전환하시겠습니까?" bubble. Its server tells real Chrome apart by a header only
// Chrome can make, so the page can't be told Rove adds; those two are hidden
// on the store instead (the store's other notices stay). Rove에 추가 works the same.
const NO_SWITCH = [
  '[jscontroller="o2G9me"]:has([jslog^="276336"])', // the notice with "Chrome 설치하기"
  'div:has(> iframe[name="callout"])', // the bar's bubble
].join(",") + "{display:none!important}";
const onStore = (url) => { try { return new URL(url).origin === new URL(STORE).origin; } catch { return false; } };

// ses: the session the pages are in; dir: where installed extensions are kept;
// impl: Rove's tabs and windows for chrome.tabs / chrome.windows, own: its bookmarks, visits, downloads … (see main.cjs);
// confirm({ name, id, allSites, wontBlock, data, wc }) → Promise<boolean>: asked before an install (data: what of those it asks for);
// actionsPreload: the file that gives our toolbar <browser-action-list>;
// off: { id: { name, version, path } } the ones turned off (kept installed, not loaded, as Chrome's
// and Brave's switch on brave://extensions), saveOff(off) keeps it;
// kept: extensions.json as it was read, or null (an older Rove had none): { toMove, menus } (extension-api.cjs) and
// seen: { id: the version last told it is installed, null: here before Rove told any }, keep(kept) saves it;
// folders: [path] the unpacked ones loaded from a folder (Brave's and Chrome's 압축해제된 확장 프로그램
// 로드), saveFolders(folders) keeps them — loaded at each start from there, never deleted from disk
function start({ ses, dir, impl, own, confirm, actionsPreload, log, off = {}, saveOff = () => {}, folders = [], saveFolders = () => {}, kept: was = null, keep = () => {} }) {
  const sx = ses.extensions || ses;
  const kept = { toMove: [], menus: {}, seen: {}, may: {}, given: {}, ...was }, { seen } = kept;
  const { api, eventFor, press, theirs } = extensionApi.start({ ses, preload: join(__dirname, "extension.preload.cjs"), impl, own, free: (ext) => fromFolder(ext.path), kept, keep: () => keep(kept) });
  // the toolbar (our own screen, the default session) shows the icons through crx://
  ElectronChromeExtensions.handleCRXProtocol(session.defaultSession);
  session.defaultSession.registerPreloadScript({ id: "rove-actions", type: "frame", filePath: actionsPreload });
  api.on("browser-action-popup-created", (popup) => popup.browserWindow?.setMenu?.(null));

  // What the first windows and tabs do is told to each extension once its worker is up, however long that takes: the
  // library sends an event only to the listeners there are, and a worker adds its own as it comes up
  const { router } = api.ctx, held = [];
  router.sendEvent = (...event) => { held.push(structuredClone(event)); }; // as it was then: main.cjs assignTabDetails
  // workers: [{ id, up }]
  const tellHeld = (workers) => {
    started = true;
    const waits = new Map(workers.map(({ id }) => [id, held.filter(([to]) => !to || to === id)]));
    // meanwhile what is new goes after what is kept, and to the others at once
    router.sendEvent = !waits.size ? told : (to, name, ...args) => {
      for (const [id, kept] of waits) if ((!to || to === id) && kept.length < 2000) kept.push(structuredClone([to, name, ...args]));
      const others = new Set((router.listeners.get(name) || []).map((l) => l.extensionId));
      for (const id of others) if ((!to || to === id) && !waits.has(id)) told(id, name, ...args);
    };
    for (const { id, up } of workers) up.then((ok) => wait(LISTENS).then(() => ok)).then((ok) => {
      if (ok) installed(id, ok);
      told(id, "runtime.onStartup");
      const kept = waits.get(id);
      waits.delete(id);
      if (!waits.size) router.sendEvent = told;
      for (const [, name, ...args] of kept) told(id, name, ...args);
    });
  };
  // chrome.runtime.onInstalled, once for each version: most make their menus and first settings there. One an older Rove
  // had is told as if it were brought up to the version it is (no welcome page, which goes with "install")
  let started = false;
  const old = (id) => { if (!was && !(id in seen)) { seen[id] = null; kept.toMove.push(id); } };
  // version: the one whose worker came up (an update may have taken its place since)
  const installed = (id, version) => {
    const ext = sx.getExtension(id), before = seen[id];
    if (!ext || ext.version !== version || before === version) return;
    seen[id] = ext.version;
    keep(kept);
    told(id, "runtime.onInstalled", before === undefined ? { reason: "install" } : { reason: "update", previousVersion: before ?? ext.version });
  };
  // Chrome puts a worker to sleep 30 s after the last it was told. Electron does not count what the library tells it:
  // one whose button was pressed 29 s after it came up went a second later, its work half done
  const told = (to, name, ...args) => {
    router.filterListeners((l) => !l.host?.frame || !l.host.isDestroyed()); // (the library stops at the first one gone)
    const all = router.listeners.get(name) || [];
    for (const id of new Set(all.map((l) => l.extensionId))) {
      const theirs = (!to || to === id) && eventFor(id, name, args); // as much as it may know
      if (!theirs) continue;
      Object.getPrototypeOf(router).sendEvent.call(router, id, name, ...theirs);
      if (all.some((l) => l.type === "service-worker" && l.extensionId === id)) ses.serviceWorkers.startWorkerForScope(`chrome-extension://${id}/`).then((worker) => worker.startTask().end()).catch(() => {}); // (one that does not come up: the library has said so)
    }
  };

  // the library would load every installed one and look for updates before that (then none for
  // 5 hours): Rove loads the ones not turned off, then looks
  const ready = webStore.installChromeWebStore({
    session: ses,
    extensionsPath: dir,
    loadExtensions: false,
    autoUpdate: false,
    beforeInstall: async ({ id, localizedName, manifest, frame }) => {
      const data = wants(manifest || {});
      const yes = await confirm({ id, name: localizedName || manifest?.name || id, allSites: allSites(manifest), wontBlock: blocksRequests(manifest), data, wc: (frame && webContents.fromFrame(frame)) || null }).catch(() => false);
      log(`확장 프로그램 ${yes ? "추가" : "안 함"}: ${localizedName || id}`);
      if (yes && data.length) { kept.may[id] = Object.fromEntries(data.map((n) => [n, true])); keep(kept); }
      return { action: yes ? "allow" : "deny" };
    },
  }).then(async () => {
    if (!was) { // all there are, those that do not load this time too
      let ids = []; try { ids = readdirSync(dir); } catch { /* none yet */ }
      [...ids, ...Object.keys(off)].forEach(old);
      keep(kept);
    }
    const workers = [...await loadInstalled(ses, dir, off, log), ...await loadFolders(ses, folders, off, log)];
    log(`확장 프로그램 ${exts().length}개${Object.keys(off).length ? `, 꺼 둔 것 ${Object.keys(off).length}개` : ""}`);
    tellHeld(workers);
    // an update takes the old one out: not under a starting worker
    Promise.race([Promise.all(workers.map((w) => w.up)), wait(3000)]).then(() => keepUpdated(ses, dir, fromFolder, log));
  }).catch((e) => { tellHeld([]); log(`확장 프로그램을 못 불러옴: ${e.message}`); });

  const exts = () => sx.getAllExtensions();
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const fromFolder = (path) => folders.some((f) => same(f, path));
  sx.on("extension-loaded", (_e, ext) => {
    if (off[ext.id]) { delete off[ext.id]; saveOff(off); } // added again from the web store while off: it is on
    if (started) wake(ses, ext).then((ok) => ok && wait(LISTENS).then(() => installed(ext.id, ok)));
    else old(ext.id); // before its first page: that one looks whether there is something to move
  });
  const forget = (id) => { for (const all of [seen, kept.menus, kept.may, kept.given]) delete all[id]; kept.toMove = kept.toMove.filter((x) => x !== id); keep(kept); };
  // one with a page of its own that a site's page may have in a frame: in tabs opened from then on its frames have
  // chrome.* too (main.cjs pagePrefs)
  const framed = new Map(); // extension → has it such a page
  const forFrames = ({ path, manifest }) => (manifest.web_accessible_resources || []).flatMap((r) => (typeof r === "string" ? r : r.resources || [])).some((r) => {
    if (/\.html?$/i.test(r)) return true;
    if (!r.endsWith("*")) return false;
    try { return readdirSync(join(path, r.replace(/^\//, "").replace(/[^/]*\*.*$/, "")), { recursive: true }).some((f) => /\.html?$/i.test(f)); } catch { return false; }
  });
  for (const e of exts()) framed.set(e.id, forFrames(e));
  sx.on("extension-loaded", (_e, ext) => framed.set(ext.id, forFrames(ext)));
  sx.on("extension-unloaded", (_e, ext) => framed.delete(ext.id));
  const watched = new WeakSet();
  const noSwitch = (wc) => {
    if (watched.has(wc)) return;
    watched.add(wc);
    wc.on("dom-ready", () => { if (onStore(wc.getURL())) wc.insertCSS(NO_SWITCH).catch(() => {}); });
  };
  return {
    ready, router, inFrames: () => [...framed.values()].some(Boolean), look: theirs.look, visited: theirs.visited, unvisited: theirs.unvisited,
    // a page's view: told to the extensions as a tab of `bw` (a private one is not theirs)
    add(wc, bw) { if (wc.session === ses && !wc.isDestroyed()) { api.addTab(wc, bw); noSwitch(wc); } },
    select(wc) { if (wc.session === ses && !wc.isDestroyed()) api.selectTab(wc); },
    // moved to another window: chrome.tabs sees it go and come (impl.removeTab is told not to close it)
    moved(wc, bw) { if (wc.session !== ses || wc.isDestroyed()) return; api.removeTab(wc); api.addTab(wc, bw); },
    // put elsewhere in its strip, or pinned
    placed(wc, bw, from, to) {
      if (wc.session !== ses || wc.isDestroyed()) return;
      if (from !== to) router.broadcastEvent("tabs.onMoved", wc.id, { windowId: bw.id, fromIndex: from, toIndex: to });
      wc.emit("tab-updated");
    },
    menu(wc, params) { return wc.session === ses ? api.getContextMenuItems(wc, params) : []; },
    list() {
      const on = exts().map((e) => ({ id: e.id, name: e.name, version: e.version, icon: icon(e), options: optionsOf(e), on: true, folder: fromFolder(e.path) }));
      const offs = Object.entries(off).filter(([id, x]) => !sx.getExtension(id) && existsSync(x.path))
        .map(([id, x]) => ({ id, name: x.name, version: x.version, icon: icon({ path: x.path, manifest: manifestAt(x.path) }), options: null, on: false, folder: fromFolder(x.path) }));
      return [...on, ...offs].sort((a, b) => a.name.localeCompare(b.name, "ko"));
    },
    // turned off: out of every page and the toolbar, its data kept; on again from where it is
    async setOn(id, yes) {
      const e = sx.getExtension(id);
      if (!yes && e) {
        off[id] = { name: e.name, version: e.version, path: e.path };
        saveOff(off);
        sx.removeExtension(id);
      } else if (yes && !e && off[id]) {
        theirs.again(id);
        await wake(ses, await sx.loadExtension(off[id].path)); // (it is taken off the list as it loads; one that cannot be stays there)
      } else return false;
      log(`확장 프로그램 ${yes ? "켬" : "끔"}: ${id}`);
      return true;
    },
    // one picked from a folder: { ok, id, name } or { error } (not an extension, or one already here)
    async addFolder(path) {
      if (!existsSync(join(path, "manifest.json"))) return { error: "이 폴더에는 manifest.json이 없어요" };
      if (fromFolder(path)) return { error: "이미 불러온 폴더예요" };
      let e;
      try { e = await sx.loadExtension(path); } catch (err) { return { error: `불러오지 못했어요: ${err.message}` }; }
      folders.push(path);
      saveFolders(folders);
      await wake(ses, e);
      log(`확장 프로그램 폴더에서 불러옴: ${e.name} (${path})`);
      return { ok: true, id: e.id, name: e.name };
    },
    async remove(id) {
      if (!sx.getExtension(id) && !off[id]) return false;
      const path = sx.getExtension(id)?.path || off[id].path;
      if (fromFolder(path)) { // out of Rove; the folder is the user's own, it stays
        if (sx.getExtension(id)) sx.removeExtension(id);
        folders.splice(folders.findIndex((f) => same(f, path)), 1);
        saveFolders(folders);
        if (off[id]) { delete off[id]; saveOff(off); }
        forget(id);
        log(`확장 프로그램 뺌(폴더는 그대로): ${id}`);
        return true;
      }
      // out of the session, then its folder. Chromium is still writing there (_metadata) for a moment
      // after an install or an update, and the library gives up with half the folder left
      await webStore.uninstallExtension(id, { session: ses, extensionsPath: dir }).catch((e) => {
        if (sx.getExtension(id)) throw e;
        return rm(join(dir, id), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      });
      if (off[id]) { delete off[id]; saveOff(off); }
      forget(id);
      log(`확장 프로그램 지움: ${id}`);
      return true;
    },
    options(id) { return optionsOf(exts().find((e) => e.id === id)); },
    // an extension's keyboard shortcut (its manifest commands' suggested_key, as Chrome and Brave
    // take them) for the page `wc`: { action: id } opens its toolbar button's popup, { run } tells
    // the extension (chrome.commands.onCommand with the tab, Chrome 86+). The library keeps the
    // commands but never listens for their keys, so Rove does; its router and tabs are not public.
    key(input, wc) {
      if (input.type !== "keyDown" || !wc || wc.isDestroyed() || wc.session !== ses) return null;
      for (const e of exts()) {
        for (const [name, c] of Object.entries(e.manifest.commands || {})) {
          if (!keyIs(c?.suggested_key, input)) continue;
          if (ACTION.has(name)) return { action: e.id };
          return { run: () => { press(e.id, wc); router.sendEvent(e.id, "commands.onCommand", name, api.api.tabs.getTabDetails(wc)); } };
        }
      }
      return null;
    },
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LISTENS = 200; // a worker's listeners come over a pipe of their own, a moment after the word that it is up

// Loaded, an extension's content scripts are in every page from then on: a few ms each, one after
// another (the toolbar keeps their order). Its MV3 worker takes some 70 ms more to come up, and the
// first windows waited for every one: both loaders give those back as promises, not waited for.
// the installed ones (dir/<id>/<version>/) but those turned off; the library's loader per id
// (newest version, an MV3 worker started)
async function loadInstalled(ses, dir, off, log = () => {}) {
  const sx = ses.extensions || ses, workers = [];
  let ids = [];
  try { ids = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !off[d.name]).map((d) => d.name); } catch { /* none yet */ }
  for (const id of ids) {
    let stop;
    const loaded = new Promise((done) => { stop = (_e, ext) => { if (ext.id === id) done(); }; sx.on("extension-loaded", stop); });
    const worker = webStore.loadAllExtensions(ses, join(dir, id)).catch((e) => log(`확장 프로그램을 못 불러옴: ${id} (${e.message})`));
    workers.push({ id, up: worker.then(() => wake(ses, sx.getExtension(id))) });
    await Promise.race([loaded, worker]); // a broken one never loads: the loader is done with it
    sx.removeListener("extension-loaded", stop);
  }
  return workers;
}
// the unpacked ones but those turned off (off keeps their path); one gone or broken is left out, not forgotten
async function loadFolders(ses, folders, off, log) {
  const sx = ses.extensions || ses;
  const workers = [];
  const offPaths = Object.values(off).map((x) => x.path.toLowerCase());
  for (const path of folders) {
    if (offPaths.includes(path.toLowerCase())) continue;
    try { const ext = await sx.loadExtension(path); workers.push({ id: ext.id, up: wake(ses, ext) }); } catch (e) { log(`확장 프로그램 폴더를 못 불러옴: ${path} (${e.message})`); }
  }
  return workers;
}
// a loaded MV3 extension's worker, as at start (it would wait for an event otherwise). One just installed is not known
// to Chromium yet for a moment, and cannot be started: asked again. → its version once Rove has its listeners, or null when it did not come up
async function wake(ses, ext) {
  if (ext?.manifest.manifest_version !== 3 || !ext.manifest.background?.service_worker) return ext?.version ?? null;
  for (let i = 0; i < 30; i++) {
    const worker = await ses.serviceWorkers.startWorkerForScope(`chrome-extension://${ext.id}`).catch(() => null);
    if (worker) { await Promise.race([new Promise((heard) => { worker.ipc.once("rove-heard", heard); worker.send("rove-heard?"); }), wait(3000)]); return ext.version; }
    await wait(100);
  }
  return null;
}
// the library's own updater (5 hours apart, and when a window comes up), after the load
function keepUpdated(ses, dir, fromFolder, log) {
  let last = 0;
  const check = () => {
    if (Date.now() - last < 5 * 60 * 60e3) return;
    last = Date.now();
    webStore.updateExtensions(storeOnly(ses, dir, fromFolder)).catch((e) => log(`확장 프로그램 업데이트 못 함: ${e.message}`));
  };
  app.on("browser-window-focus", check);
  setInterval(check, 5 * 60 * 60e3).unref?.();
  check();
}
// the session as the updater sees it: only the ones installed in dir. It takes every loaded one
// with a web store key and update_url, puts the new version beside it (<path>/../..) and deletes
// the old folder — so a folder copied from Chrome's Extensions (<id>/<version>_0) and loaded as a
// folder one was deleted and replaced outside Rove. Chrome doesn't update unpacked ones either.
// One the user picked by hand from inside dir is a folder one too (fromFolder)
function storeOnly(ses, dir, fromFolder) {
  const sx = ses.extensions || ses;
  const inDir = (e) => { const r = relative(dir, e.path); return !!r && !r.startsWith("..") && !isAbsolute(r) && !fromFolder(e.path); };
  return { extensions: {
    getAllExtensions: () => sx.getAllExtensions().filter(inDir),
    getExtension: (id) => sx.getExtension(id),
    removeExtension: (id) => sx.removeExtension(id),
    loadExtension: (path) => sx.loadExtension(path),
  } };
}
function manifestAt(path) {
  try { return JSON.parse(readFileSync(join(path, "manifest.json"), "utf8")); } catch { return {}; }
}

// the commands that press the extension's toolbar button (MV3, MV2 and page action)
const ACTION = new Set(["_execute_action", "_execute_browser_action", "_execute_page_action"]);
// suggested_key: "Ctrl+Shift+Y" or { windows, default }; Chrome takes Ctrl or Alt with a letter, a
// digit or one of these keys (and Shift but not alone), matched by where the key is (input.code)
const NAMED = { Comma: "Comma", Period: "Period", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", Space: "Space", Insert: "Insert", Delete: "Delete", Up: "ArrowUp", Down: "ArrowDown", Left: "ArrowLeft", Right: "ArrowRight" };
function keyIs(suggested, input) {
  const s = typeof suggested === "string" ? suggested : suggested?.windows || suggested?.default;
  if (typeof s !== "string") return false;
  const parts = s.split("+").map((p) => p.trim());
  const k = parts.pop();
  const mods = new Set(parts);
  if (![...mods].every((m) => m === "Ctrl" || m === "Alt" || m === "Shift") || !(mods.has("Ctrl") || mods.has("Alt"))) return false;
  const code = /^[A-Z]$/.test(k) ? `Key${k}` : /^[0-9]$/.test(k) ? `Digit${k}` : NAMED[k];
  return !!code && input.code === code && !!input.control === mods.has("Ctrl") && !!input.alt === mods.has("Alt") && !!input.shift === mods.has("Shift") && !input.meta;
}

// content scripts or host permissions on every site: what the ask bar says
function allSites(m = {}) {
  const any = (list) => (list || []).some((p) => p === "<all_urls>" || /^(\*|https?):\/\/\*\//.test(p));
  return any(m.host_permissions) || any(m.permissions) || (m.content_scripts || []).some((c) => any(c.matches));
}
// an extension that blocks or changes requests (uBlock Origin Lite, AdGuard, ...): it would do nothing here
function blocksRequests(m = {}) {
  const all = [...(m.permissions || []), ...(m.optional_permissions || [])];
  return all.some((p) => typeof p === "string" && (p.startsWith("declarativeNetRequest") || p === "webRequestBlocking"));
}
function optionsOf(e) {
  if (!e) return null;
  const page = e.manifest.options_ui?.page || e.manifest.options_page;
  return page ? `chrome-extension://${e.id}/${page.replace(/^\//, "")}` : null;
}
// the manifest's biggest icon up to 128, as a data: address (the drawer is our screen, not the extension's)
function icon(e) {
  const sizes = Object.keys(e.manifest.icons || {}).map(Number).filter((n) => n <= 128).sort((a, b) => b - a);
  for (const n of sizes) {
    const f = join(e.path, e.manifest.icons[n]);
    if (!existsSync(f)) continue;
    const img = nativeImage.createFromPath(f);
    if (!img.isEmpty()) return img.resize({ width: 32, height: 32, quality: "best" }).toDataURL();
  }
  return null;
}

module.exports = { start, STORE, blocksRequests, keyIs, loadInstalled, loadFolders, storeOnly };
