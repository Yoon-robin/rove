// The chrome.* an extension's own pages and its worker have here (content scripts keep Electron's own). It takes the
// place of electron-chrome-extensions' preload, whose names over the pipe it speaks ("crx-msg", "crx-<event>"). That
// one put storage.local in the place of storage.sync (an extension that keeps the same name in both lost one, and a
// page's content script read another store than its popup wrote), left browser.* without windows, menus, commands or
// notifications (what most of today's extensions call: webextension-polyfill takes browser when it is there), told
// no error (runtime.lastError never set, no promise ever rejected), and threw at event.hasListener().
const { contextBridge, ipcRenderer } = require("electron");

if (process.type === "service-worker" || location.protocol === "chrome-extension:") {
  let id = null;
  const why = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, "");
  contextBridge.executeInMainWorld({ func: world, args: [{
    start(own) { id ??= own; },
    call: (name, args) => ipcRenderer.invoke("crx-msg", id, name, ...args).then((value) => ({ value }), (e) => ({ error: why(e) })),
    // Rove asks when it has word of the listeners: this goes after them, on the same pipe
    ready() { ipcRenderer.on("rove-heard?", () => ipcRenderer.send("rove-heard")); },
    hear(name, f) { ipcRenderer.on(`crx-${name}`, (_e, ...args) => f(args)); },
    listen(name, yes) { ipcRenderer.send(yes ? "crx-add-listener" : "crx-remove-listener", id, name); },
    native(port, receive, gone) {
      const name = `crx-native-msg-${port}`, on = (_e, message) => receive(message);
      ipcRenderer.on(name, on);
      ipcRenderer.once(`${name}-disconnect`, () => { ipcRenderer.off(name, on); gone(); });
    },
    say(port, message) { ipcRenderer.send(`crx-native-msg-${port}`, message); },
  }] });
}

// runs in the extension's world, before any of its own code: nothing from outside this function but `bridge`
function world(bridge) {
  const { chrome } = globalThis, id = chrome?.runtime?.id;
  if (!id) return;
  bridge.start(id);
  bridge.ready();
  const roots = [...new Set([chrome, globalThis.browser].filter((r) => r?.runtime))];
  const manifest = chrome.runtime.getManifest(), page = !!globalThis.document;
  const may = new Set([...(manifest.permissions || []), ...(manifest.optional_permissions || [])]);
  const put = (to, name, value) => Object.defineProperty(to, name, { value, enumerable: true, configurable: true, writable: true });
  // the same functions in chrome.x and browser.x, over what Electron has there
  const add = (name, api) => { for (const r of roots) { if (!r[name]) put(r, name, {}); for (const [k, v] of Object.entries(api)) put(r[name], k, v); } };

  // ---- a call: a promise, or a callback with runtime.lastError set while it runs, as in Chrome
  const asking = (f) => (...args) => {
    const done = typeof args.at(-1) === "function" ? args.pop() : null;
    const asked = (async () => f(...args))();
    if (!done) return asked;
    asked.then((v) => { done(v); }, (e) => {
      const at = [...new Set(roots.map((r) => r.runtime))];
      for (const r of at) Object.defineProperty(r, "lastError", { value: { message: e.message }, configurable: true, enumerable: true });
      try { done(); } finally { for (const r of at) delete r.lastError; }
    });
  };
  const call = async (name, ...args) => {
    const r = await bridge.call(name, args);
    if ("error" in r) throw new Error(r.error);
    return r.value;
  };
  // methods("tabs", "get query") → { get, query }; over: the names Rove's main process has them by
  const methods = (ns, names) => Object.fromEntries(names.split(" ").map((n) => [n, asking((...args) => call(`${ns}.${n}`, ...args))]));

  // ---- an event: one word to Rove however many listen, and one that throws does not stop the others
  const wanted = (filter, { url }) => {
    if (!filter?.url?.length) return true;
    let u; try { u = new URL(url); } catch { return false; }
    const part = { host: `.${u.hostname}`, path: u.pathname, query: u.search.slice(1), url: u.href.replace(/#.*/, "") };
    const test = { Equals: (a, b) => a === b, Prefix: (a, b) => a.startsWith(b), Suffix: (a, b) => a.endsWith(b), Contains: (a, b) => a.includes(b), Matches: (a, b) => new RegExp(b).test(a) };
    return filter.url.some((f) => Object.entries(f).every(([k, v]) => {
      if (k === "schemes") return v.includes(u.protocol.slice(0, -1));
      if (k === "ports") return v.some((p) => [].concat(p).length === 2 ? +u.port >= p[0] && +u.port <= p[1] : +(u.port || (u.protocol === "https:" ? 443 : 80)) === +p);
      if (k === "originAndPathMatches") return new RegExp(v).test(u.origin + u.pathname);
      const [, of, how] = /^(host|path|query|url)(Equals|Prefix|Suffix|Contains|Matches)$/.exec(k) || [];
      return !of || test[how](part[of], v) || (of === "host" && test[how](u.hostname, v));
    }));
  };
  class Event {
    #name; #all = new Map(); #heard = false;
    constructor(name) { this.#name = name; }
    addListener(f, filter) {
      if (typeof f !== "function") throw new TypeError(`${this.#name}.addListener: a function is needed`);
      if (this.#all.has(f)) return;
      this.#all.set(f, filter);
      if (!this.#heard) {
        this.#heard = true;
        bridge.hear(this.#name, (args) => {
          for (const [g, only] of [...this.#all]) if (wanted(only, args[0] || {})) try { g(...args); } catch (e) { reportError(e); }
        });
      }
      if (this.#all.size === 1) bridge.listen(this.#name, true);
    }
    removeListener(f) { if (this.#all.delete(f) && !this.#all.size) bridge.listen(this.#name, false); }
    hasListener(f) { return this.#all.has(f); }
    hasListeners() { return this.#all.size > 0; }
  }
  const events = (ns, names) => Object.fromEntries(names.split(" ").map((n) => [n, new Event(`${ns}.${n}`)]));
  const names = (list) => Object.fromEntries(list.split(" ").map((n) => [n.replaceAll("-", "_").toUpperCase(), n])); // chrome.x.Type.NAME

  // ---- tabs and windows
  const shot = (win, how) => (typeof win === "object" && win ? [null, win] : [win ?? null, how || {}]);
  const guess = chrome.i18n?.detectLanguage?.bind(chrome.i18n); // Electron's own, before the extension can put another there
  add("tabs", {
    ...methods("tabs", "create discard duplicate get getCurrent goBack goForward highlight move query reload remove update"),
    ...events("tabs", "onActivated onCreated onMoved onRemoved onReplaced onUpdated"),
    captureVisibleTab: asking((win, how) => call("tabs.captureVisibleTab", ...shot(win, how))),
    detectLanguage: asking(async (tab) => (await guess(await call("tabs.words", tab ?? null))).languages[0]?.language || "und"),
    TAB_ID_NONE: -1, TAB_INDEX_NONE: -1,
  });
  if (manifest.manifest_version === 2) {
    const own = chrome.tabs.executeScript?.bind(chrome.tabs);
    add("tabs", {
      ...methods("tabs", "getAllInWindow insertCSS"),
      ...(own && { executeScript: (...a) => (typeof a[0] === "object" && a[0] ? chrome.tabs.query({ active: true, windowId: -2 }).then(([t]) => own(t.id, ...a)) : own(...a)) }),
    });
  }
  add("windows", {
    ...methods("windows", "create get getAll getCurrent getLastFocused remove update"),
    ...events("windows", "onBoundsChanged onCreated onFocusChanged onRemoved"),
    WINDOW_ID_NONE: -1, WINDOW_ID_CURRENT: -2,
    CreateType: names("normal popup panel"), WindowState: names("normal minimized maximized fullscreen locked-fullscreen"), WindowType: names("normal popup panel app devtools"),
  });

  // ---- the toolbar button
  // an ImageData (or one for each size) as a data: address
  const picture = async (data) => {
    if (!(data instanceof ImageData)) return Object.fromEntries(await Promise.all(Object.entries(data).map(async ([size, d]) => [size, await picture(d)])));
    const canvas = new OffscreenCanvas(data.width, data.height);
    canvas.getContext("2d").putImageData(data, 0, 0);
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
    let s = ""; for (const b of bytes) s += String.fromCharCode(b);
    return `data:image/png;base64,${btoa(s)}`;
  };
  const colour = (c) => (Array.isArray(c) ? `rgba(${c[0]},${c[1]},${c[2]},${(c[3] ?? 255) / 255})` : c);
  if (manifest.action || manifest.browser_action) add(manifest.action ? "action" : "browserAction", {
    ...methods("browserAction", "disable enable getBadgeBackgroundColor getBadgeText getBadgeTextColor getPopup getTitle getUserSettings isEnabled openPopup setBadgeText setPopup setTitle"),
    onClicked: new Event("browserAction.onClicked"),
    setBadgeBackgroundColor: asking((d) => call("browserAction.setBadgeBackgroundColor", { ...d, color: colour(d.color) })),
    setBadgeTextColor: asking((d) => call("browserAction.setBadgeTextColor", { ...d, color: colour(d.color) })),
    setIcon: asking(async (d) => call("browserAction.setIcon", d.imageData ? { tabId: d.tabId, imageData: await picture(d.imageData) } : { tabId: d.tabId, path: d.path })),
  });
  if (manifest.commands) add("commands", { ...methods("commands", "getAll"), onCommand: new Event("commands.onCommand") });

  // ---- menus: create() gives the id back at once
  if (may.has("contextMenus")) {
    const pressed = new Map(), onClicked = new Event("contextMenus.onClicked"), press = (info, tab) => pressed.get(info.menuItemId)?.(info, tab);
    let made = 0;
    add("contextMenus", {
      ...methods("contextMenus", "update"), onClicked,
      remove: asking((item) => { const f = pressed.get(item); return call("contextMenus.remove", item).then(() => { if (pressed.get(item) === f) pressed.delete(item); }); }),
      removeAll: asking(() => { const were = [...pressed]; return call("contextMenus.removeAll").then(() => { for (const [item, f] of were) if (pressed.get(item) === f) pressed.delete(item); }); }),
      create(props, done) {
        const { onclick, ...rest } = props;
        rest.id ??= `${id}-${++made}`;
        const was = pressed.get(rest.id);
        if (onclick) {
          onClicked.addListener(press);
          pressed.set(rest.id, onclick);
        }
        asking(() => call("contextMenus.create", rest).catch((e) => { if (onclick && pressed.get(rest.id) === onclick) { if (was) pressed.set(rest.id, was); else pressed.delete(rest.id); } throw e; }))(done || (() => { if (chrome.runtime.lastError) console.warn("contextMenus.create:", chrome.runtime.lastError.message); }));
        return rest.id;
      },
      ACTION_MENU_TOP_LEVEL_LIMIT: 6, ItemType: names("normal checkbox radio separator"),
      ContextType: names("all page frame selection link editable image video audio launcher browser_action page_action action"),
    });
  }

  if (may.has("cookies")) add("cookies", {
    ...methods("cookies", "get getAll getAllCookieStores remove set"), onChanged: new Event("cookies.onChanged"),
    SameSiteStatus: names("no_restriction lax strict unspecified"), OnChangedCause: names("evicted expired explicit expired_overwrite overwrite"),
  });
  if (may.has("webNavigation")) add("webNavigation", { ...methods("webNavigation", "getAllFrames getFrame"),
    ...events("webNavigation", "onBeforeNavigate onCommitted onCompleted onCreatedNavigationTarget onDOMContentLoaded onErrorOccurred onHistoryStateUpdated onReferenceFragmentUpdated onTabReplaced") });

  if (may.has("notifications")) add("notifications", {
    ...methods("notifications", "clear getAll getPermissionLevel update"), ...events("notifications", "onButtonClicked onClicked onClosed onPermissionLevelChanged onShowSettings"),
    create: asking((...args) => {
      const [name, o] = typeof args[0] === "object" ? [null, args[0]] : args;
      return call("notifications.create", name || crypto.randomUUID(), o);
    }),
    TemplateType: names("basic image list progress"), PermissionLevel: names("granted denied"),
  });

  // ---- Rove's own bookmarks, visits, downloads, closed tabs and tab groups (extension-own.cjs)
  const OWN = {
    bookmarks: ["create get getChildren getRecent getSubTree getTree move remove removeTree search update", "onChanged onChildrenReordered onCreated onImportBegan onImportEnded onMoved onRemoved"],
    downloads: ["cancel download erase getFileIcon pause removeFile resume search show showDefaultFolder", "onChanged onCreated onErased"],
    history: ["addUrl deleteAll deleteRange deleteUrl getVisits search", "onVisitRemoved onVisited"],
    search: ["query"],
    sessions: ["getRecentlyClosed restore", "onChanged"],
    tabGroups: ["get move query update", "onCreated onMoved onRemoved onUpdated"],
    topSites: ["get"],
  };
  for (const [ns, [calls, evs]] of Object.entries(OWN)) if (may.has(ns)) add(ns, { ...methods(ns, calls), ...(evs && events(ns, evs)) });
  if (may.has("downloads")) add("downloads", { State: names("in_progress interrupted complete"), FilenameConflictAction: names("uniquify overwrite prompt") });
  if (may.has("sessions")) add("sessions", { MAX_SESSION_RESULTS: 25 });
  if (may.has("tabGroups")) add("tabGroups", { TAB_GROUP_ID_NONE: -1, Color: names("grey blue red yellow green pink purple cyan orange") });
  add("tabs", methods("tabs", "group ungroup"));

  // ---- runtime, extension, permissions
  // (Electron never says an extension is installed, or that the browser has started: extensions.cjs does)
  add("runtime", { ...methods("runtime", "openOptionsPage"), ...events("runtime", "onInstalled onStartup") });
  if (may.has("nativeMessaging")) add("runtime", {
    ...methods("runtime", "sendNativeMessage"),
    connectNative(application) {
      class Heard { #all = new Set(); addListener(f) { this.#all.add(f); } removeListener(f) { this.#all.delete(f); } hasListener(f) { return this.#all.has(f); } hasListeners() { return this.#all.size > 0; } tell(...a) { for (const f of [...this.#all]) try { f(...a); } catch (e) { reportError(e); } } }
      const name = crypto.randomUUID(), onMessage = new Heard(), onDisconnect = new Heard();
      let up = false, over = false, waiting = [];
      const port = {
        name: "", onMessage, onDisconnect,
        postMessage(m) { if (over) throw new Error("Attempting to use a disconnected port object"); if (up) bridge.say(name, m); else waiting.push(m); },
        disconnect() { if (over) return; over = true; bridge.call("runtime.disconnectNative", [name]); },
      };
      bridge.native(name, (m) => { if (!over) onMessage.tell(m); }, () => { if (!over) { over = true; onDisconnect.tell(port); } });
      bridge.call("runtime.connectNative", [name, application]).then((r) => {
        if ("error" in r) { if (!over) { over = true; onDisconnect.tell(port); } return; }
        up = true;
        for (const m of waiting) bridge.say(name, m);
        waiting = [];
      });
      return port;
    },
  });
  add("extension", {
    isAllowedFileSchemeAccess: asking(() => false), isAllowedIncognitoAccess: asking(() => false),
    ...(page && { getViews: (of) => (of?.type ? [] : [globalThis]) }), // the others' pages are in processes of their own
  });
  if (chrome.permissions) {
    const sites = chrome.permissions.contains.bind(chrome.permissions); // Electron knows the sites, not each name
    add("permissions", {
      ...methods("permissions", "getAll remove request"), ...events("permissions", "onAdded onRemoved"),
      contains: asking(async ({ permissions, origins } = {}) => (!permissions?.length || await call("permissions.contains", { permissions })) && (!origins?.length || await sites({ origins }) || await call("permissions.contains", { origins }))),
    });
  }

  // ---- storage.sync: Electron's own (kept on this PC). For an extension an older Rove had, what it kept there went into
  // storage.local with the rest: it is put here the first time, before anything asks. Which was which cannot be told: all
  // of it when there is room, else the small ones (settings are) in half of it. What is there already stays
  if (may.has("storage") && chrome.storage?.sync) {
    const { sync, local } = chrome.storage, own = {};
    for (const k of ["get", "set", "remove", "clear", "getBytesInUse", "getKeys"]) if (sync[k]) own[k] = sync[k].bind(sync);
    const moved = (async () => {
      const turn = await call("rove.syncToMove");
      if (!turn) return;
      try { await move(); } catch (e) { await call("rove.syncMoved", turn, false); throw e; }
      await call("rove.syncMoved", turn, true);
    })();
    const move = async () => {
      const [here, there] = await Promise.all([local.get(null), own.get(null)]);
      const free = sync.QUOTA_BYTES * 0.9 - await own.getBytesInUse(null), names = sync.MAX_ITEMS - 12 - Object.keys(there).length;
      const size = (k, v) => new Blob([k, JSON.stringify(v)]).size;
      const small = Object.entries(here).filter(([k]) => !Object.hasOwn(there, k)).map(([k, v]) => [k, v, size(k, v)]).filter(([, , n]) => n <= sync.QUOTA_BYTES_PER_ITEM).sort((a, b) => a[2] - b[2]);
      const all = small.length <= names && small.reduce((sum, [, , n]) => sum + n, 0) <= free;
      let room = all ? free : free / 2;
      const go = Object.fromEntries((all ? small : small.slice(0, Math.max(0, names / 2))).filter(([, , n]) => (room -= n) >= 0));
      for (const k of Object.keys(await own.get(Object.keys(go)))) delete go[k]; // (a page's content script wrote it meanwhile)
      if (Object.keys(go).length) await own.set(go);
    };
    moved.catch(() => {}); // (said to whoever asks: read as empty, it would be written over with first settings)
    const at = [...new Set(roots.map((r) => r.storage?.sync).filter(Boolean))];
    for (const s of at) for (const k in own) put(s, k, asking((...a) => moved.then(() => own[k](...a))));
  }

  // ---- what Rove does not have. An extension that asks for one gets events that never come and calls that say so: it
  // was undefined, and the first line of a worker that listens to one (chrome.bookmarks.onCreated) took it all down
  const NOT_HERE = {
    browsingData: ["remove removeAppcache removeCache removeCacheStorage removeCookies removeDownloads removeFileSystems removeFormData removeHistory removeIndexedDB removeLocalStorage removePasswords removeServiceWorkers removeWebSQL settings"],
    debugger: ["attach detach getTargets sendCommand", "onDetach onEvent"],
    desktopCapture: ["cancelChooseDesktopMedia chooseDesktopMedia"],
    downloads: ["acceptDanger open setShelfEnabled setUiOptions", "onDeterminingFilename"],
    fontSettings: ["clearFont getDefaultFontSize getFont getFontList getMinimumFontSize setDefaultFontSize setFont setMinimumFontSize", "onDefaultFontSizeChanged onFontChanged onMinimumFontSizeChanged"],
    gcm: ["register send unregister", "onMessage onMessagesDeleted onSendError"],
    identity: ["clearAllCachedAuthTokens getAccounts getAuthToken getProfileUserInfo launchWebAuthFlow removeCachedAuthToken", "onSignInChanged"],
    pageCapture: ["saveAsMHTML"],
    readingList: ["addEntry query removeEntry updateEntry", "onEntryAdded onEntryRemoved onEntryUpdated"],
    sessions: ["getDevices"],
    sidePanel: ["close getLayout getOptions getPanelBehavior open setOptions setPanelBehavior", "onClosed onOpened"],
    tabCapture: ["capture getCapturedTabs getMediaStreamId", "onStatusChanged"],
    tts: ["getVoices isSpeaking pause resume speak stop", "onVoicesChanged"],
    userScripts: ["configureWorld execute getScripts getWorldConfigurations register resetWorldConfiguration unregister update"],
  };
  const notHere = (name) => asking(() => { throw new Error(`chrome.${name} is not available in Rove`); });
  const never = () => { const all = new Set(); return { addListener(f) { all.add(f); }, removeListener(f) { all.delete(f); }, hasListener: (f) => all.has(f), hasListeners: () => all.size > 0 }; };
  const blank = (ns, calls = "", evs = "") => Object.fromEntries([...calls.split(" ").filter(Boolean).map((n) => [n, notHere(`${ns}.${n}`)]), ...evs.split(" ").filter(Boolean).map((n) => [n, never()])]);
  for (const [ns, [calls, evs]] of Object.entries(NOT_HERE)) if (may.has(ns) && (OWN[ns] || !chrome[ns])) add(ns, blank(ns, calls, evs));
  if (manifest.omnibox && !chrome.omnibox) add("omnibox", blank("omnibox", "setDefaultSuggestion", "onDeleteSuggestion onInputCancelled onInputChanged onInputEntered onInputStarted"));
  if (may.has("identity")) add("identity", { getRedirectURL: (path = "") => `https://${id}.chromiumapp.org/${path.replace(/^\//, "")}` });
  // a setting Chrome has and Rove does not let an extension change: it can be read so, as a policy's in Chrome
  const fixed = (name, value) => ({ get: asking(() => ({ value, levelOfControl: "not_controllable" })), set: notHere(`${name}.set`), clear: notHere(`${name}.clear`), onChange: never() });
  if (may.has("privacy")) add("privacy", Object.fromEntries(Object.entries({
    network: { networkPredictionEnabled: true, webRTCIPHandlingPolicy: "default" },
    services: { alternateErrorPagesEnabled: false, autofillAddressEnabled: false, autofillCreditCardEnabled: false, passwordSavingEnabled: false, safeBrowsingEnabled: false, safeBrowsingExtendedReportingEnabled: false, searchSuggestEnabled: true, spellingServiceEnabled: false, translationServiceEnabled: false },
    websites: { adMeasurementEnabled: false, doNotTrackEnabled: false, fledgeEnabled: false, hyperlinkAuditingEnabled: true, protectedContentEnabled: false, referrersEnabled: true, relatedWebsiteSetsEnabled: false, thirdPartyCookiesAllowed: true, topicsEnabled: false },
  }).map(([k, all]) => [k, Object.fromEntries(Object.entries(all).map(([n, v]) => [n, fixed(`privacy.${k}.${n}`, v)]))])));
  if (may.has("contentSettings")) add("contentSettings", Object.fromEntries("automaticDownloads autoVerify camera cookies fullscreen images javascript location microphone mouselock notifications plugins popups unsandboxedPlugins".split(" ").map((n) => [n, blank(`contentSettings.${n}`, "clear get getResourceIdentifiers set")])));
}
