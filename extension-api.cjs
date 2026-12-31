// What stands behind chrome.* in Rove's main process, over electron-chrome-extensions (extension.preload.cjs is the
// other end, in the extension's own pages): who may know what, and the calls the library has only half of.
//
// Who may: the library gave every extension everything. One that asked for nothing could read the sign-in cookies of
// every site, and the address of every tab. As in Chrome: cookies only with "cookies" and that site, a tab's address
// and title only with "tabs", that site, or the tab the user pressed its button on ("activeTab").
const { ipcMain } = require("electron");
const { randomUUID } = require("node:crypto");
const { ElectronChromeExtensions } = require("electron-chrome-extensions");
const theirsToo = require("./extension-own.cjs");
const scripts = require("./extension-scripts.cjs");

// a match pattern (https://*.example.com/*, <all_urls>): one without a port is every port, *.a.com is a.com too
function matches(pattern, url) {
  let u; try { u = new URL(url); } catch { return false; }
  const scheme = u.protocol.slice(0, -1);
  if (pattern === "<all_urls>") return /^(https?|wss?|ftp|file)$/.test(scheme);
  const [, s, host, port, path] = /^(\*|[a-z-]+):\/\/(\*|(?:\*\.)?[^/*:]*|\[[^\]]*\])(?::(\*|\d+))?(\/.*)$/i.exec(pattern) || [];
  if (!s || (s === "*" ? !/^(https?|wss?)$/.test(scheme) : s !== scheme)) return false;
  if (host !== "*" && !(host.startsWith("*.") ? `.${u.hostname}`.endsWith(host.slice(1).toLowerCase()) : u.hostname === host.toLowerCase())) return false;
  if (port && port !== "*" && port !== (u.port || (scheme === "https" ? "443" : "80"))) return false;
  return glob(path, u.pathname + u.search);
}
// is every page of the pattern `narrow` one of `wide`'s too (what is asked for against what may be); a path counts for nothing here
function covers(wide, narrow) {
  const parts = (p) => (p === "<all_urls>" ? ["<all>", "*", "*"] : (/^(\*|[a-z-]+):\/\/(\*|(?:\*\.)?[^/*:]+|\[[^\]]*\])(?::(\*|\d+))?\/.*$/i.exec(p)?.slice(1) || []));
  const [s, h, port = "*"] = parts(wide), [t, k, at = "*"] = parts(narrow);
  if (!s || !t) return false;
  if (s !== "<all>" && s !== t && !(s === "*" && /^https?$/.test(t))) return false;
  const [host, of] = [h.toLowerCase(), k.toLowerCase()];
  return (host === "*" || host === of || (host.startsWith("*.") && `.${of.replace(/^\*\./, "")}`.endsWith(host.slice(1)))) && (port === "*" || port === at);
}
const isSite = (p) => p === "<all_urls>" || p.includes("://");
const glob = (pattern, text) => new RegExp(`^${pattern.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^]*")}$`).test(text);

// the namespaces an extension has to ask for
const ASKED = { cookies: "cookies", contextMenus: "contextMenus", notifications: "notifications", webNavigation: "webNavigation",
  bookmarks: "bookmarks", history: "history", topSites: "topSites", downloads: "downloads", sessions: "sessions", tabGroups: "tabGroups", search: "search" };

// what one may ask for later (chrome.permissions.request) and have at once: Rove's own part of chrome.* does these. For
// the rest Electron goes by the manifest as it was loaded, so the answer is no. The first ones are nothing to ask the user
const QUIET = ["activeTab", "contextMenus", "cookies", "search"], LATER = [...QUIET, "tabs", "webNavigation", "sessions", "tabGroups", "notifications", "nativeMessaging", ...theirsToo.ASK];
const PRESS_MS = 5000; // a worker told of a press may ask for so long after it, as in Chrome

// impl: main.cjs's own part: copyTab(wc) → [wc, win], moveTab(wc, win, index), pinTab(wc, yes), sleepTab(wc),
// privateWindow(urls), tabWindow(wc) → win (a tab out into a window of its own), isPopup(win)
// home: the address of a new tab
// own: Rove's bookmarks, visits, downloads … (extension-own.cjs); free(ext): one that is asked nothing
// kept: { toMove: [id] whose storage.sync is still to be put right, menus: { id: { version, items } }, may: what the user
// allowed each (extension-own.cjs), given: { id: { permissions, origins } } what it asked for later and has }, keep() saves it
function start({ ses, preload, impl, own, free, kept, keep }) {
  // the library puts its own preload in as it starts: ours instead
  class Extensions extends ElectronChromeExtensions {
    async prependPreload() { for (const type of ["frame", "service-worker"]) ses.registerPreloadScript({ id: `rove-crx-${type}`, type, filePath: preload }); }
  }
  const api = new Extensions({ session: ses, ...impl });
  const { router, store } = api.ctx, A = api.api, sx = ses.extensions || ses;
  const handle = (name, f) => router.handle(name, f);

  // ---- who may
  const granted = (ext) => A.permissions.permissionMap.get(ext.id);
  const has = (ext, name) => !!(ext.manifest.permissions?.includes(name) || granted(ext)?.permissions.includes(name));
  const first = ({ manifest: m }) => ({ permissions: (m.permissions || []).filter((p) => !isSite(p)), origins: [...(m.host_permissions || []), ...(m.permissions || []).filter(isSite)] });
  const reads = (ext, url) => !!url && (url.startsWith(`chrome-extension://${ext.id}/`) || [...first(ext).origins, ...(granted(ext)?.origins || [])].some((p) => matches(p, url)));
  // its button, its menu item or its key pressed on a tab: that tab's page is its to know till it goes to another site
  const pressed = new Map(); // "extension tab" → origin
  const originOf = (url) => { try { return new URL(url).origin; } catch { return null; } };
  const pressedAt = new Map(); // extension → when
  const press = (id, wc) => { const ext = sx.getExtension(id); pressedAt.set(id, Date.now()); if (ext && wc && !wc.isDestroyed() && has(ext, "activeTab")) pressed.set(`${id} ${wc.id}`, originOf(wc.getURL())); };
  const isPressed = (ext, tab, url) => { const at = pressed.get(`${ext.id} ${tab}`); return !!at && at === originOf(url); };
  const knows = (ext, tab) => has(ext, "tabs") || reads(ext, tab.url) || isPressed(ext, tab.id, tab.url);
  const bare = ({ url, pendingUrl, title, favIconUrl, ...rest }) => rest;
  const tabFor = (ext, tab) => (tab && (knows(ext, tab) ? { ...tab } : bare(tab)));
  const cookieFor = (ext, c) => ["https", "http"].some((s) => reads(ext, `${s}://${c.domain.replace(/^\./, "")}${c.path || "/"}`));

  // an event as that extension may have it, or null
  const isTab = (x) => x && typeof x === "object" && "windowId" in x && "mutedInfo" in x;
  function eventFor(id, name, args) {
    const ext = sx.getExtension(id), need = ASKED[name.split(".")[0]];
    if (!ext || (need && !(has(ext, need) && theirs.mayUse(ext, need)))) return null;
    if (name === "cookies.onChanged" && !cookieFor(ext, args[0].cookie)) return null;
    if (name === "tabs.onUpdated" && !knows(ext, args[2])) {
      const change = bare(args[1]);
      return Object.keys(change).length ? [args[0], change, bare(args[2])] : null;
    }
    if (/^windows\./.test(name) && args[0]?.tabs) return [(({ tabs, ...w }) => w)(args[0])];
    return args.map((a) => (isTab(a) ? tabFor(ext, a) : a));
  }

  // ---- tabs
  const wcOf = (id) => { const wc = store.getTabById(id); if (!wc) throw new Error(`No tab with id: ${id}.`); return wc; };
  const winOf = (id, event) => { const win = id === -2 || id == null ? store.getWindowById(currentOf(event)) : store.getWindowById(id); if (!win) throw new Error(`No window with id: ${id}.`); return win; };
  // the current window is the one the page asking is in; a popup's and a worker's, the window last used
  const currentOf = (event) => (event.type === "frame" && store.tabToWindow.get(event.sender)?.id) || store.lastFocusedWindowId;
  const front = (event) => { const wc = store.getActiveTabFromWindow(store.getWindowById(currentOf(event))); if (!wc) throw new Error("No active tab"); return wc; };
  const tabAt = (event, id) => (id == null ? front(event) : wcOf(id));
  const told = (event, wc) => tabFor(event.extension, A.tabs.getTabDetails(wc));
  const list = () => [...store.tabs].filter((wc) => !wc.isDestroyed()).map((wc) => A.tabs.getTabDetails(wc)).sort((a, b) => a.windowId - b.windowId || a.index - b.index);
  const address = (event, url) => { // from the extension's own folder when it is not a whole one
    let u; try { u = new URL(url, `chrome-extension://${event.extension.id}/`); } catch { throw new Error(`Invalid url: "${url}".`); }
    if (/^chrome:\/\/(newtab|new-tab-page)\/?$/.test(u.href)) return impl.home;
    if (/^(chrome|javascript|devtools):$/.test(u.protocol)) throw new Error(`Cannot open the url: "${url}".`);
    return u.href;
  };
  const some = (x) => (x == null ? [] : [].concat(x));

  handle("tabs.get", (event, id) => told(event, wcOf(id)));
  handle("tabs.getCurrent", (event) => (event.type === "frame" && store.tabs.has(event.sender) ? told(event, event.sender) : undefined));
  handle("tabs.create", (event, details = {}) => {
    const url = details.url == null ? undefined : address(event, details.url);
    return A.tabs.create(event, { ...details, url, windowId: details.windowId ?? currentOf(event), by: event.extension.id }).then((tab) => tabFor(event.extension, tab)); // (by: whose popup shuts, main.cjs createTab)
  });
  handle("tabs.query", (event, { currentWindow, lastFocusedWindow, windowId, windowType, url, title, muted, index, ...same } = {}) => {
    const last = store.lastFocusedWindowId, own = currentOf(event);
    const is = (want, got) => want == null || want === got;
    return list().map((t) => tabFor(event.extension, t)).filter((t) => is(currentWindow, t.windowId === own) && is(lastFocusedWindow, t.windowId === last)
      && is(windowId === -2 ? own : windowId, t.windowId) && is(muted, !!t.mutedInfo?.muted) && is(index, t.index)
      && (windowType == null || windowType === kindOf(store.getWindowById(t.windowId)))
      && (url == null || some(url).some((p) => t.url && matches(p, t.url))) && (title == null || (t.title != null && glob(title, t.title)))
      && ["active", "audible", "autoDiscardable", "discarded", "frozen", "groupId", "highlighted", "pinned", "status"].every((k) => is(same[k], t[k])));
  });
  handle("tabs.update", (event, ...args) => {
    const [id, to = {}] = typeof args[0] === "object" && args[0] ? [null, args[0]] : args, wc = tabAt(event, id);
    if (to.url != null) wc.loadURL(address(event, to.url)).catch(() => {}); // (the page's own trouble is the page's)
    if (typeof to.muted === "boolean") wc.setAudioMuted(to.muted);
    if (typeof to.pinned === "boolean") impl.pinTab(wc, to.pinned);
    if (to.active || to.highlighted || to.selected) A.tabs.onActivated(wc.id);
    A.tabs.onUpdated(wc.id);
    return told(event, wc);
  });
  handle("tabs.reload", (event, ...args) => {
    const [id, how] = typeof args[0] === "object" && args[0] ? [null, args[0]] : args, wc = tabAt(event, id);
    if (how?.bypassCache) wc.reloadIgnoringCache(); else wc.reload();
  });
  handle("tabs.remove", (event, ids) => { for (const id of some(ids).map((x) => wcOf(x).id)) A.tabs.remove(event, id); });
  handle("tabs.goBack", (event, id) => { const h = tabAt(event, id).navigationHistory; if (!h.canGoBack()) throw new Error("Cannot find a next page in history."); h.goBack(); });
  handle("tabs.goForward", (event, id) => { const h = tabAt(event, id).navigationHistory; if (!h.canGoForward()) throw new Error("Cannot find a next page in history."); h.goForward(); });
  handle("tabs.duplicate", (event, id) => { const [wc, win] = impl.copyTab(wcOf(id)); store.addTab(wc, win); return told(event, wc); });
  handle("tabs.move", (event, ids, { windowId, index = -1 } = {}) => {
    const all = some(ids).map(wcOf);
    all.forEach((wc, n) => impl.moveTab(wc, windowId == null ? store.tabToWindow.get(wc) : winOf(windowId, event), index < 0 ? -1 : index + n));
    const out = all.map((wc) => told(event, wc));
    return Array.isArray(ids) ? out : out[0];
  });
  handle("tabs.discard", (event, id) => {
    if (id == null) {
      const any = list().filter((t) => !t.active && !t.discarded).map((t) => store.getTabById(t.id)).find((wc) => impl.sleepTab(wc));
      if (!any) throw new Error("Cannot find a tab to discard.");
      return told(event, any);
    }
    const wc = wcOf(id);
    if (!impl.sleepTab(wc)) throw new Error(`Cannot discard tab with id: ${id}.`);
    return told(event, wc);
  });
  handle("tabs.highlight", (event, { windowId, tabs } = {}) => {
    const win = winOf(windowId, event), at = some(tabs)[0], tab = list().find((t) => t.windowId === win.id && t.index === at);
    if (!tab) throw new Error(`No tab at index: ${at}.`);
    A.tabs.onActivated(tab.id);
    return about(event, win, { populate: true });
  });
  handle("tabs.captureVisibleTab", async (event, windowId, { format = "jpeg", quality = 92 } = {}) => {
    const wc = store.getActiveTabFromWindow(winOf(windowId, event)), ext = event.extension;
    if (!wc) throw new Error("No active tab");
    const url = wc.getURL(), all = [...first(ext).origins, ...(granted(ext)?.origins || [])].includes("<all_urls>");
    if (!isPressed(ext, wc.id, url) && !(all && reads(ext, url))) throw new Error("Either the '<all_urls>' or 'activeTab' permission is required.");
    const image = await wc.capturePage();
    if (image.isEmpty()) throw new Error("Failed to capture tab: image readback failed");
    return format === "png" ? image.toDataURL() : `data:image/jpeg;base64,${image.toJPEG(quality).toString("base64")}`;
  });
  // the words detectLanguage goes by (the preload's own guess; the extension gets the language, not the words)
  handle("tabs.words", (event, id) => tabAt(event, id).executeJavaScriptInIsolatedWorld(998, [{ code: "(document.body?.innerText || '').slice(0, 5000)" }]));

  // ---- windows
  const kindOf = (win) => (win && impl.isPopup(win) ? "popup" : "normal");
  const about = (event, win, { populate } = {}) => ({ ...(({ tabs, sessionId, ...w }) => w)(A.windows.createWindowDetails(win)), type: kindOf(win),
    ...(populate && { tabs: list().filter((t) => t.windowId === win.id).map((t) => tabFor(event.extension, t)) }) });
  const open = () => [...store.windows].filter((w) => !w.isDestroyed());
  const ofKind = (win, kinds) => !kinds || kinds.includes(kindOf(win));
  handle("windows.get", (event, id, q) => about(event, winOf(id, event), q));
  handle("windows.getCurrent", (event, q) => about(event, winOf(null, event), q));
  handle("windows.getLastFocused", (event, q) => about(event, winOf(store.lastFocusedWindowId, event), q));
  handle("windows.getAll", (event, q) => open().filter((w) => ofKind(w, q?.windowTypes)).map((w) => about(event, w, q)));
  const shape = (win, to) => {
    const { left: x, top: y, width, height } = to;
    if ([x, y, width, height].some((n) => n != null)) win.setBounds(Object.fromEntries(Object.entries({ x, y, width, height }).filter(([, n]) => n != null).map(([k, n]) => [k, Math.round(n)])));
    if (to.state === "maximized") win.maximize();
    else if (to.state === "minimized") win.minimize();
    else if (to.state === "fullscreen") win.setFullScreen(true);
    else if (to.state === "normal") { if (win.isFullScreen()) win.setFullScreen(false); else if (win.isMinimized() || win.isMaximized()) win.restore(); }
    if (to.focused === true) win.focus(); else if (to.focused === false) win.blur();
    if (to.drawAttention != null) win.flashFrame(!!to.drawAttention);
  };
  handle("windows.create", async (event, details = {}) => {
    const url = some(details.url).map((u) => address(event, u));
    if (details.incognito) { impl.privateWindow(url.filter(Boolean)); return null; } // extensions are not in those, and are told of none
    if (details.tabId != null) { const win = impl.tabWindow(wcOf(details.tabId)); store.addWindow(win); shape(win, details); return about(event, win, { populate: true }); }
    const win = await store.createWindow(event, { ...details, url });
    if (details.type !== "popup" && details.type !== "panel") shape(win, details);
    return about(event, win, { populate: true });
  });
  handle("windows.update", (event, id, to = {}) => { const win = winOf(id, event); shape(win, to); return about(event, win); });
  handle("windows.remove", (event, id) => A.windows.remove(event, winOf(id, event).id));

  // ---- cookies: of the sites it may read
  const site = (f) => (event, details) => { if (!reads(event.extension, details?.url)) throw new Error(`No host permissions for cookies at url: "${details?.url}".`); return f(event, details); };
  for (const name of ["get", "set", "remove"]) handle(`cookies.${name}`, site(A.cookies[name].bind(A.cookies)));
  handle("cookies.getAll", async (event, details) => (await A.cookies.getAll(event, details || {})).filter((c) => cookieFor(event.extension, c)));

  // ---- menus: they outlast the worker that made them, and Rove itself, as in Chrome (most make them once, when
  // installed). A new version makes its own
  const kindle = (ext) => { const m = kept.menus[ext.id]; if (m?.version === ext.version) for (const p of m.items) A.contextMenus.addContextItem(ext.id, p); else if (m) delete kept.menus[ext.id]; };
  sx.on("extension-loaded", (_e, ext) => kindle(ext));
  const menusChanged = (ext) => {
    const items = [...menusOf(ext).values()];
    if (items.length) kept.menus[ext.id] = { version: ext.version, items }; else delete kept.menus[ext.id];
    keep();
  };
  const menusOf = (ext) => A.contextMenus.menus.get(ext.id) || new Map();
  const find = (ext, id) => { const m = menusOf(ext).get(id); if (!m) throw new Error(`Cannot find menu item with id ${id}`); return m; };
  const settle = (props) => { // MV3's name for the button's own menu, which the library knows by MV2's
    if (some(props.contexts).includes("action") && !props.contexts.includes("browser_action")) props.contexts = [...some(props.contexts), "browser_action"];
    if (props.type === "radio" || props.type === "checkbox") props.checked = !!props.checked;
    return props;
  };
  const build = A.contextMenus.buildMenuItem;
  A.contextMenus.buildMenuItem = (of) => ({ ...build(of), ...("checked" in of.props && { checked: of.props.checked }) });
  handle("contextMenus.create", ({ extension: ext }, props) => {
    if (menusOf(ext).has(props.id)) throw new Error(`Cannot create item with duplicate id ${props.id}`);
    if (!props.title && props.type !== "separator") throw new Error("All menu items except for separators must have a title");
    if (props.parentId != null) find(ext, props.parentId);
    A.contextMenus.addContextItem(ext.id, settle({ ...props }));
    menusChanged(ext);
  });
  handle("contextMenus.update", ({ extension: ext }, id, to) => {
    const { id: _own, ...rest } = to;
    for (let up = rest.parentId; up != null; up = find(ext, up).parentId) if (up === id) throw new Error("Parent menu item cannot be the item itself or one under it");
    settle(Object.assign(find(ext, id), rest)); menusChanged(ext);
  });
  const drop = (ext, id) => { for (const [child, m] of [...menusOf(ext)]) if (m.parentId === id) drop(ext, child); menusOf(ext).delete(id); };
  handle("contextMenus.remove", ({ extension: ext }, id) => { find(ext, id); drop(ext, id); menusChanged(ext); });
  handle("contextMenus.removeAll", ({ extension: ext }) => { A.contextMenus.menus.delete(ext.id); menusChanged(ext); });
  A.contextMenus.onClicked = (id, item, wc, params) => {
    const ext = sx.getExtension(id);
    if (!ext || wc.isDestroyed()) return;
    press(id, wc);
    const props = menusOf(ext).get(item) || {}, was = !!props.checked;
    if (props.type === "checkbox") props.checked = !was;
    if (props.type === "radio") { // of the ones next to it, one
      const near = [...menusOf(ext).values()].filter((m) => m.parentId === props.parentId), at = near.indexOf(props);
      for (const step of [-1, 1]) for (let i = at + step; near[i]?.type === "radio"; i += step) near[i].checked = false;
      props.checked = true;
    }
    if ("checked" in props) menusChanged(ext);
    const p = params || {}, frame = p.frame;
    const info = { menuItemId: item, parentMenuItemId: props.parentId, editable: !!p.isEditable, pageUrl: p.pageURL || (params ? undefined : wc.getURL()), frameId: params ? (!frame || frame === frame.top ? 0 : frame.frameTreeNodeId) : undefined,
      frameUrl: p.frameURL || undefined, linkUrl: p.linkURL || undefined, srcUrl: p.srcURL || undefined, selectionText: p.selectionText || undefined, mediaType: /^(image|video|audio)$/.test(p.mediaType) ? p.mediaType : undefined,
      ...("checked" in props && { checked: props.checked, wasChecked: was }) };
    router.sendEvent(id, "contextMenus.onClicked", info, A.tabs.getTabDetails(wc));
  };

  // ---- the toolbar button
  const act = router.getHandler("browserAction.activate").callback;
  router.getHandler("browserAction.activate").callback = (event, details) => { press(details.extensionId, details.tabId >= 0 ? store.getTabById(details.tabId) : store.getActiveTabOfCurrentWindow()); return act(event, details); };
  const popupOf = router.getHandler("browserAction.getPopup").callback;
  handle("browserAction.getPopup", (event, d) => { const p = popupOf(event, d || {}); return p ? new URL(p, `chrome-extension://${event.extension.id}/`).href : ""; });
  const off = new Map(); // extension → { null: is it off, tab: is it off there }
  sx.on("extension-unloaded", (_e, ext) => { off.delete(ext.id); theirs.gone(ext.id); });
  const offs = ({ extension: { id } }) => { if (!off.has(id)) off.set(id, new Map()); return off.get(id); };
  handle("browserAction.disable", (event, tab = null) => { offs(event).set(tab, true); });
  handle("browserAction.enable", (event, tab = null) => { offs(event).set(tab, false); });
  handle("browserAction.isEnabled", (event, tab = null) => !(offs(event).get(tab) ?? offs(event).get(null)));
  const badge = A.browserAction;
  handle("browserAction.setBadgeTextColor", ({ extension: { id } }, { color, tabId }) => { const a = badge.getAction(id); (tabId ? a.tabs[tabId] ||= {} : a).textColor = color; });
  handle("browserAction.getBadgeTextColor", ({ extension: { id } }, { tabId } = {}) => { const a = badge.getAction(id); return a.tabs[tabId]?.textColor ?? a.textColor; });
  // what an extension said of one tab's button (its number, its icon) is over when that tab goes to another page
  const watched = new WeakSet();
  store.on("tab-added", (wc) => {
    if (watched.has(wc)) return;
    watched.add(wc);
    const tab = wc.id;
    wc.on("did-navigate", (_e, url) => { for (const [k, at] of pressed) if (k.endsWith(` ${tab}`) && at !== originOf(url)) pressed.delete(k); let some = false; for (const a of badge.actionMap.values()) if (a.tabs[tab]) { delete a.tabs[tab]; some = true; } if (some) badge.onUpdate(); for (const s of off.values()) s.delete(tab); });
    wc.once("destroyed", () => { for (const k of pressed.keys()) if (k.endsWith(` ${tab}`)) pressed.delete(k); for (const s of off.values()) s.delete(tab); });
  });

  // ---- notifications: its icon by a whole address too, one from the web is its own instead (the library takes a file)
  const say = router.getHandler("notifications.create").callback, notes = A.notifications;
  handle("notifications.create", (event, id, o = {}) => {
    const own = `chrome-extension://${event.extension.id}/`, icons = event.extension.manifest.icons || {};
    let iconUrl = String(o.iconUrl || "");
    if (iconUrl.startsWith(own)) iconUrl = iconUrl.slice(own.length - 1);
    if (/^(https?|blob):/.test(iconUrl)) iconUrl = icons[Object.keys(icons).map(Number).sort((a, b) => b - a)[0]];
    return say(event, id, { ...o, iconUrl });
  });
  handle("notifications.clear", (event, id) => { const was = notes.registry.has(`${event.extension.id}-${id}`); notes.clear(event, id); return was; });
  handle("notifications.getAll", (event) => Object.fromEntries(notes.getAll(event).map((id) => [id, true])));
  handle("notifications.update", (event, id, o) => notes.update(event, id, o) !== false);

  // ---- what it asks for later: of what its manifest says it may ask for (optional_permissions, optional_host_permissions),
  // after a press of the user's, and the user says. Kept till it gives it back or is taken out
  const mayAsk = ({ manifest: m }) => { const all = m.optional_permissions || []; return { permissions: all.filter((p) => !isSite(p)), origins: [...(m.optional_host_permissions || []), ...all.filter(isSite)] }; };
  const covered = (origins, o) => origins.some((p) => covers(p, o));
  const settleGiven = (ext) => { // an update may ask for less
    const can = mayAsk(ext), was = kept.given[ext.id], own = first(ext);
    const now = { permissions: (was?.permissions || []).filter((p) => can.permissions.includes(p)), origins: (was?.origins || []).filter((o) => covered(can.origins, o)) };
    A.permissions.permissionMap.set(ext.id, { permissions: [...own.permissions, ...now.permissions], origins: [...own.origins, ...now.origins] });
    if (!was || (now.permissions.length === was.permissions.length && now.origins.length === was.origins.length)) return;
    if (now.permissions.length + now.origins.length) kept.given[ext.id] = now; else delete kept.given[ext.id];
    keep();
  };
  sx.on("extension-loaded", (_e, ext) => settleGiven(ext));
  const sitesOf = ({ manifest: m }) => (m.content_scripts || []).flatMap((c) => c.matches || []);
  const hasSite = (ext, o) => covered(granted(ext)?.origins || [], o);
  const what = (w) => { if (!w || typeof w !== "object") throw new Error("permissions or origins are needed"); const got = { permissions: some(w.permissions).map(String), origins: some(w.origins).map(String) }; for (const o of got.origins) if (!covers("<all_urls>", o)) throw new Error(`Invalid value for origin pattern ${o}`); return got; };
  handle("permissions.contains", ({ extension: ext }, w) => { const { permissions, origins } = what(w), scripted = sitesOf(ext); return permissions.every((p) => has(ext, p)) && origins.every((o) => hasSite(ext, o) || covered(scripted, o)); });
  handle("permissions.getAll", ({ extension: ext }) => { const { permissions, origins } = granted(ext); return { permissions: [...new Set(permissions)], origins: [...new Set([...origins, ...sitesOf(ext)])] }; });
  const asking = new Map(); // extension → its question on the bar: the next one waits
  handle("permissions.request", async ({ type, extension: ext }, w, gesture) => {
    const { permissions, origins } = what(w), can = mayAsk(ext);
    if (!(gesture || (type === "service-worker" && Date.now() - (pressedAt.get(ext.id) || 0) < PRESS_MS))) throw new Error("This function must be called during a user gesture");
    if (!permissions.every((p) => has(ext, p) || can.permissions.includes(p))) throw new Error("Only permissions specified in the manifest may be requested.");
    if (!origins.every((o) => hasSite(ext, o) || covered(can.origins, o))) throw new Error("Only permissions specified in the manifest may be requested.");
    while (asking.has(ext.id)) if ((await asking.get(ext.id)) == null || !sx.getExtension(ext.id)) return false;
    const more = { permissions: permissions.filter((p) => !has(ext, p)), origins: origins.filter((o) => !hasSite(ext, o)) };
    if (!more.permissions.length && !more.origins.length) return true;
    if (!more.permissions.every((p) => LATER.includes(p))) return false;
    const say = more.permissions.filter((p) => !QUIET.includes(p));
    if ((say.length || more.origins.length) && !free(ext)) {
      const said = own.ask(ext, say, more.origins); // null: it was turned off or taken out meanwhile
      asking.set(ext.id, said);
      try { if (!(await said)) return false; } finally { asking.delete(ext.id); }
    }
    const given = (kept.given[ext.id] ??= { permissions: [], origins: [] }), all = granted(ext);
    for (const k of ["permissions", "origins"]) { given[k].push(...more[k]); all[k].push(...more[k]); }
    const data = more.permissions.filter((p) => theirsToo.ASK.includes(p));
    if (data.length) kept.may[ext.id] = { ...kept.may[ext.id], ...Object.fromEntries(data.map((p) => [p, true])) };
    keep();
    router.sendEvent(ext.id, "permissions.onAdded", more);
    return true;
  });
  handle("permissions.remove", ({ extension: ext }, w) => {
    const { permissions, origins } = what(w), own = first(ext), given = kept.given[ext.id] || { permissions: [], origins: [] };
    if (permissions.some((p) => own.permissions.includes(p)) || origins.some((o) => covered(own.origins, o))) throw new Error("You cannot remove required permissions.");
    const out = { permissions: given.permissions.filter((p) => permissions.includes(p)), origins: given.origins.filter((o) => covered(origins, o)) };
    if (!out.permissions.length && !out.origins.length) return true;
    const left = { permissions: given.permissions.filter((p) => !out.permissions.includes(p)), origins: given.origins.filter((o) => !out.origins.includes(o)) };
    if (left.permissions.length + left.origins.length) kept.given[ext.id] = left; else delete kept.given[ext.id];
    if (kept.may[ext.id]) for (const p of out.permissions) delete kept.may[ext.id][p];
    A.permissions.permissionMap.set(ext.id, { permissions: [...own.permissions, ...left.permissions], origins: [...own.origins, ...left.origins] });
    keep();
    router.sendEvent(ext.id, "permissions.onRemoved", out);
    return true;
  });

  // ---- scripts into the pressed tab, and into a site allowed later
  const touches = (ext, wc, url) => /^(https?|file):/.test(url) && !url.startsWith("https://chromewebstore.google.com/") && (reads(ext, url) || (isPressed(ext, wc.id, wc.getURL()) && originOf(url) === originOf(wc.getURL())));
  scripts.start({ handle, router, ses, can: touches, wcOf, tabFor: (ext, wc) => tabFor(ext, A.tabs.getTabDetails(wc)) });
  // (the library's put it into any tab, whoever asked)
  handle("tabs.insertCSS", async (event, ...args) => {
    const [id, how = {}] = typeof args[0] === "object" && args[0] ? [null, args[0]] : args, target = { tabId: tabAt(event, id).id, allFrames: how.allFrames, ...(how.frameId && { frameIds: [how.frameId] }) };
    await router.getHandler("scripting.insertCSS").callback(event, { target, ...(how.file ? { files: [how.file] } : { css: how.code }), origin: how.cssOrigin === "user" ? "USER" : "AUTHOR" });
  });

  // ---- storage.sync (extension.preload.cjs): put right once for each extension an older Rove had. The first of its
  // pages to ask does it, the others wait: till it is done, or that one has had its time (it was closed, or it failed)
  const turns = new Map(); // extension → { done, end }
  handle("rove.syncToMove", async ({ extension: { id } }) => {
    while (kept.toMove.includes(id) && turns.has(id)) await turns.get(id).done;
    if (!kept.toMove.includes(id)) return null;
    const turn = { name: randomUUID() };
    turn.done = new Promise((r) => { turn.end = () => { clearTimeout(timer); if (turns.get(id) === turn) turns.delete(id); r(); }; });
    const timer = setTimeout(() => turn.end(), 10e3);
    turns.set(id, turn);
    return turn.name;
  });
  handle("rove.syncMoved", ({ extension: { id } }, name, ok) => {
    const turn = turns.get(id);
    if (turn?.name !== name) return;
    if (ok) { kept.toMove = kept.toMove.filter((x) => x !== id); keep(); }
    turn.end();
  });

  // ---- bookmarks, history, downloads, sessions, tab groups, search
  const heard = (kind) => (kind === "tabs" ? router.listeners.has("tabs.onUpdated") : [...router.listeners.keys()].some((name) => name.startsWith(`${kind}.`)));
  const theirs = theirsToo.start({ handle, tell: (name, ...args) => router.broadcastEvent(name, ...args), heard, A, has, may: kept.may, ids: (kept.ids ??= {}), keep, free, own, tabFor, wcOf, winOf, currentOf, told });
  const listens = router.addListener.bind(router);
  router.addListener = (listener, id, name) => { const kind = name.split(".")[0], first = !heard(kind); listens(listener, id, name); if (first) theirs.base(kind);
    // one that only listens calls for nothing: it is asked about as it starts to
    const ext = theirsToo.ASK.includes(kind) && sx.getExtension(id);
    if (ext && has(ext, kind)) theirs.allow(ext, kind).catch(() => {});
  };

  // ---- a page in a frame: the library knows a tab by its main page alone, and would tell that one
  const hosts = new WeakMap(); // frame → what the library takes for its page
  const hostOf = (frame, wc) => {
    if (!hosts.has(frame)) hosts.set(frame, { frame, wc, session: wc.session, id: `${wc.id} ${frame.frameTreeNodeId}`, isDestroyed: () => frame.isDestroyed() || frame.detached, send: (...a) => frame.send(...a), once() {}, getURL: () => frame.url });
    return hosts.get(frame);
  };
  for (const [channel, was] of [["crx-add-listener", "onAddListener"], ["crx-remove-listener", "onRemoveListener"]]) {
    const f = router.delegate[was];
    ipcMain.removeListener(channel, f);
    ipcMain.on(channel, (event, ...args) => { const { senderFrame: at, sender: wc } = event; f(at && at !== wc.mainFrame ? { type: event.type, sender: hostOf(at, wc) } : event, ...args); });
  }
  // and it speaks for itself only
  const takes = router.onExtensionMessage.bind(router);
  router.onExtensionMessage = async (event, id, ...args) => {
    if (id && event.type === "frame" && event.senderFrame && !event.senderFrame.url.startsWith(`chrome-extension://${id}/`)) throw new Error("Unknown extension context");
    return takes(event, id, ...args);
  };

  // ---- the ones to ask for, asked for
  for (const [name, h] of router.handlers) {
    const need = ASKED[name.split(".")[0]];
    if (!need) continue;
    const f = h.callback;
    h.callback = (event, ...args) => { if (!has(event.extension, need)) throw new Error(`chrome.${name}: the extension has not asked for "${need}"`); return theirsToo.ASK.includes(need) && !theirs.mayUse(event.extension, need) ? theirs.allow(event.extension, need).then(() => f(event, ...args)) : f(event, ...args); };
  }

  return { api, eventFor, press, theirs };
}

module.exports = { start, matches, covers };
