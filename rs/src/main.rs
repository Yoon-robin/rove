// Rove on Rust. The window and tabs are Rust (tao + wry over WebView2, in an environment of
// Rove's own: engine.rs); the top bar is Rove's own ui/ as it is, talking through the same
// rove.send/ask/on that preload.cjs gives it under Electron. Ported from main.cjs so far:
// tabs (kept and brought back, asleep until looked at), the address bar, back/forward/reload/
// stop/home, the new tab page, private windows, shortcuts, zoom (kept per site), find, full
// screen, sound on and off, site icons, reopening closed tabs, history, bookmarks and the
// address bar's suggestions (records.rs), and the see-through layer over the window
// (ui/overlay.html) with ≡, its 설정 and 검색엔진, 단축키, 탭 찾기 and the history and bookmark drawers.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod address;
mod engine;
mod import;
mod keys;
mod records;
mod store;

use std::{
    cell::RefCell,
    path::PathBuf,
    rc::Rc,
    time::{Duration, Instant, SystemTime},
};

use address::{ENGINES, HOME};
use engine::{Ask, Env, Guard, Rules};
use keys::{Action, Mods};
use records::{OpenTab, Records};
use serde_json::{json, Value};
use store::Store;
use tao::{
    dpi::{LogicalPosition, LogicalSize},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{Fullscreen, Window, WindowBuilder},
};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::{
    core::{Interface, BOOL, HSTRING, PWSTR},
    Win32::{
        Foundation::HWND,
        UI::{
            Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_MENU, VK_SHIFT},
            WindowsAndMessaging::{SetWindowPos, HWND_TOP, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE},
        },
    },
};
use wry::{http::Request, NewWindowResponse, PageLoadEvent, Rect, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

const TOP: f64 = 84.0; // tab strip 40 + toolbar 44, as main.cjs
const FIND: f64 = 44.0; // the find row under the toolbar, while open
const BAR: &str = "rove://ui/index.html";
const OVER: &str = "rove://ui/overlay.html";
// what the layer draws so far (overlay.js); the rest wait for what they show (downloads, RobinPass, …)
const OVER_KINDS: [&str; 7] = ["menu", "settings", "search", "keys", "tabs", "suggest", "drawer"];
const DRAWERS: [&str; 2] = ["history", "bookmarks"];
const SUGGEST_ROW: usize = 36; // overlay.html's, and 8 around them
const UNDO: Duration = Duration::from_secs(20); // a tile taken off is offered back this long
const HIDDEN_KEPT: usize = 500;
const ZOOMS: [f64; 17] = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0, 4.0, 5.0];
const CLOSED_KEPT: usize = 25;

// window.rove for the top bar and the layer only (the IPC handler drops anything not from them)
const SHIM: &str = r#"(() => {
  if (location.href !== "rove://ui/index.html" && location.href !== "rove://ui/overlay.html") return;
  let n = 0;
  const wait = new Map(), subs = new Map();
  const ok = (k) => typeof k === "string" && k.startsWith("rove:");
  const post = (m) => window.ipc.postMessage(JSON.stringify(m));
  window.rove = Object.freeze({
    send: (name, ...args) => { if (ok(name)) post({ name, args }); },
    ask: (name, ...args) => ok(name) ? new Promise((res) => { const id = ++n; wait.set(id, res); post({ name, args, id }); }) : Promise.resolve(null),
    on: (name, f) => { if (ok(name)) { if (!subs.has(name)) subs.set(name, []); subs.get(name).push(f); } },
  });
  window.__rove = Object.freeze({
    reply: (id, v) => { const f = wait.get(id); wait.delete(id); if (f) f(v); },
    emit: (name, args) => { for (const f of subs.get(name) || []) f(...args); },
  });
})();"#;

#[derive(Clone, Copy, PartialEq)]
enum From {
    Bar,
    Over,
}

enum Ev {
    Ipc(From, String),
    OverReady,
    OverBlur,
    Title(u32, String),
    Load(u32, bool, String),
    Landed(u32, String, bool), // a page come to (true: the engine's error page in its place)
    Moved(u32, String),        // a move inside the page (#, pushState)
    Open(String),
    Asked(u32, Ask, String),
    Key(Action),
    Found(u32),
    Full(u32),
    Sound,
    Icon(u32, String, Option<String>), // the page it is of
    Zoomed,
}

// a tab's page; a tab brought back from last time has none until it is looked at
struct View {
    web: WebView,
    guard: Guard,
    find: Option<ICoreWebView2Find>,
}

struct Tab {
    id: u32,
    view: Option<View>,
    title: String,
    url: String,
    loading: bool,
    failed: bool, // the engine's error page is shown for url
    icon: Option<String>,
}

// what new tab pages are drawn from, but for the records
#[derive(Default)]
struct NewTab {
    engine: &'static str,
    hidden: Vec<String>,
    undo: Option<(String, Instant)>,
}

struct App {
    window: Window,
    top: WebView,
    _bar: Guard,
    over: WebView,
    _over: Guard,
    over_on: Option<Value>, // what the layer shows: { kind, ... }, as main.cjs overlayOn
    tabs: Vec<Tab>,
    active: Option<u32>,
    next: u32,
    private: bool,
    env: Env,
    ui: PathBuf,
    proxy: EventLoopProxy<Ev>,
    store: Store,
    settings: Value,
    closed: Vec<String>,
    find_open: bool,
    find_words: String,
    full_tab: bool, // a page's own full screen (a video): the bar is gone too
    new_tab_page: Rc<RefCell<NewTab>>,
    records: Rc<RefCell<Records>>,
}

fn now() -> u64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn err(e: windows::core::Error) -> wry::Error {
    wry::Error::WebView2Error(e.into())
}

fn main() -> wry::Result<()> {
    let private = std::env::args().any(|a| a == "--private");
    // what Windows hands over: the first address (a link opened with Rove)
    let asked = std::env::args().skip(1).find(|a| !a.starts_with("--")).and_then(|a| address::to_url(&a, ENGINES[0].2));
    // ui/ next to the exe, else the source tree's (cargo run)
    let ui = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("ui"))).filter(|d| d.join("index.html").is_file())
        .unwrap_or_else(|| PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../ui")));
    let data = std::env::var_os("LOCALAPPDATA").map_or_else(std::env::temp_dir, PathBuf::from).join("Rove-rs");
    let env = engine::environment(&data, "").map_err(err)?;
    let store = Store::new(&data);
    let mut settings = store.load("settings.json");
    if !settings.is_object() {
        settings = json!({});
    }

    let event_loop = EventLoopBuilder::<Ev>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let window = WindowBuilder::new()
        .with_title(if private { "Rove · 비공개" } else { "Rove" })
        .with_inner_size(LogicalSize::new(1280.0, 820.0))
        .with_min_inner_size(LogicalSize::new(480.0, 320.0))
        .build(&event_loop)
        .expect("창을 만들 수 없어요");

    let top = {
        let p = proxy.clone();
        WebViewBuilder::new()
            .with_environment(env.clone())
            .with_initialization_script(SHIM)
            .with_ipc_handler(move |req: Request<String>| {
                if req.uri().to_string() == BAR {
                    let _ = p.send_event(Ev::Ipc(From::Bar, req.into_body()));
                }
            })
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_incognito(private)
            .build_as_child(&window)?
    };
    let bar = Guard::new(&top.webview(), &env, Rules { ui: ui.clone(), top: true, newtab: Box::new(String::new), ask: Box::new(|_, _| {}) }).map_err(err)?;
    hook_keys(&top, &proxy, true).map_err(err)?;
    bar.open(BAR);
    top.load_url(BAR)?;

    // the layer over everything, see-through, shown only while something is open in it
    let over = {
        let (p, q) = (proxy.clone(), proxy.clone());
        WebViewBuilder::new()
            .with_environment(env.clone())
            .with_initialization_script(SHIM)
            .with_transparent(true)
            .with_visible(false)
            .with_ipc_handler(move |req: Request<String>| {
                if req.uri().to_string() == OVER {
                    let _ = p.send_event(Ev::Ipc(From::Over, req.into_body()));
                }
            })
            .with_on_page_load_handler(move |e, _| { if matches!(e, PageLoadEvent::Finished) { let _ = q.send_event(Ev::OverReady); } })
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_incognito(private)
            .build_as_child(&window)?
    };
    let over_guard = Guard::new(&over.webview(), &env, Rules { ui: ui.clone(), top: true, newtab: Box::new(String::new), ask: Box::new(|_, _| {}) }).map_err(err)?;
    hook_keys(&over, &proxy, false).map_err(err)?;
    unsafe {
        // clicked away from (or the window left): closed, as main.cjs's overlay blur
        let p = proxy.clone();
        let mut token = 0i64;
        over.controller().add_LostFocus(&FocusChangedEventHandler::create(Box::new(move |_, _| { let _ = p.send_event(Ev::OverBlur); Ok(()) })), &mut token).map_err(err)?;
    }
    over_guard.open(OVER);
    over.load_url(OVER)?;

    let records = Rc::new(RefCell::new(Records::new(store.clone())));
    let mut app = App {
        window, top, _bar: bar, over, _over: over_guard, over_on: None, tabs: Vec::new(), active: None, next: 1, private, env, ui, proxy, store, settings,
        closed: Vec::new(), find_open: false, find_words: String::new(), full_tab: false, new_tab_page: Default::default(), records,
    };
    app.new_tab_page.borrow_mut().engine = app.engine().1;
    app.new_tab_page.borrow_mut().hidden = app.settings["hiddenSites"].as_array().map(|a| a.iter().filter_map(|h| h.as_str().map(String::from)).collect()).unwrap_or_default();
    // last time's tabs (a private window starts empty; ≡ 설정 › 지난 탭으로 시작 off: none), asleep but the one that was in front
    let kept = if private || !app.start_last() { Value::Null } else { app.store.load("tabs.json") };
    let urls: Vec<String> = kept["urls"].as_array().map(|a| a.iter().filter_map(|u| u.as_str().map(String::from)).collect()).unwrap_or_default();
    let front = (kept["active"].as_u64().unwrap_or(0) as usize).min(urls.len().saturating_sub(1));
    for (i, u) in urls.iter().enumerate() {
        let title = kept["titles"][i].as_str().unwrap_or("").to_string();
        app.add_asleep(u, title);
        if i == front && asked.is_none() {
            app.select(app.tabs[i].id);
        }
    }
    match asked {
        Some(u) => app.new_tab(&u)?,
        None if app.tabs.is_empty() => app.new_tab(HOME)?,
        None => {}
    }
    app.layout();

    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Event::LoopDestroyed => app.records.borrow_mut().flush(),
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => *flow = ControlFlow::Exit,
            Event::WindowEvent { event: WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }, .. } => app.layout(),
            Event::UserEvent(ev) => {
                if let Err(e) = app.on(ev) {
                    eprintln!("rove: {e}");
                }
                if app.tabs.is_empty() {
                    *flow = ControlFlow::Exit;
                }
            }
            _ => {}
        }
        // history waiting to be written: woken for it
        let due = app.records.borrow().due();
        match due {
            Some(at) if at <= Instant::now() => app.records.borrow_mut().flush(),
            Some(at) if *flow == ControlFlow::Wait => *flow = ControlFlow::WaitUntil(at),
            _ => {}
        }
    });
}

// Rove's shortcuts in this view, before the page (or the bar) gets them
fn hook_keys(view: &WebView, proxy: &EventLoopProxy<Ev>, from_bar: bool) -> windows::core::Result<()> {
    let p = proxy.clone();
    let mut token = 0i64;
    unsafe {
        view.controller().add_AcceleratorKeyPressed(&AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
            args.KeyEventKind(&mut kind)?;
            if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && kind != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN {
                return Ok(());
            }
            let mut vk = 0u32;
            args.VirtualKey(&mut vk)?;
            let down = |k: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY| GetKeyState(k.0 as i32) < 0;
            let m = Mods { ctrl: down(VK_CONTROL), shift: down(VK_SHIFT), alt: down(VK_MENU) };
            if let Some(a) = keys::action(vk, m, from_bar) {
                args.SetHandled(true)?;
                let _ = p.send_event(Ev::Key(a));
            }
            Ok(())
        })), &mut token)?;
    }
    Ok(())
}

fn host(url: &str) -> Option<&str> {
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"))?;
    rest.split(['/', '?', '#']).next().filter(|h| !h.is_empty())
}

fn base64(b: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(b.len().div_ceil(3) * 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() { T[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

fn read_all(s: &windows::Win32::System::Com::IStream) -> Vec<u8> {
    let mut out = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        let mut got = 0u32;
        let hr = unsafe { s.Read(buf.as_mut_ptr().cast(), buf.len() as u32, Some(&mut got)) };
        if hr.is_err() || got == 0 {
            return out;
        }
        out.extend_from_slice(&buf[..got as usize]);
    }
}

impl App {
    // a private window's own engine (≡ 설정 › 검색엔진 › 비공개 창), else the normal one
    fn engine(&self) -> (&'static str, &'static str, &'static str) {
        let find = |key: &str| ENGINES.iter().copied().find(|e| e.0 == key);
        self.private.then(|| find(self.settings["privateEngine"].as_str().unwrap_or(""))).flatten()
            .or_else(|| find(self.settings["engine"].as_str().unwrap_or("")))
            .unwrap_or(ENGINES[0])
    }

    fn start_last(&self) -> bool {
        self.settings["start"].as_str() != Some("home")
    }

    fn save_settings(&self) {
        self.store.save("settings.json", &self.settings);
    }

    fn add_asleep(&mut self, url: &str, title: String) {
        let id = self.next;
        self.next += 1;
        self.tabs.push(Tab { id, view: None, title, url: url.into(), loading: false, failed: false, icon: None });
    }

    fn new_tab(&mut self, url: &str) -> wry::Result<()> {
        self.add_asleep(url, "새 탭".into());
        let id = self.next - 1;
        self.select(id);
        Ok(())
    }

    // a tab's page, made the first time it is looked at
    fn wake(&mut self, id: u32) -> wry::Result<()> {
        let Some(i) = self.tabs.iter().position(|t| t.id == id && t.view.is_none()) else { return Ok(()) };
        let url = self.tabs[i].url.clone();
        let p = |_: ()| self.proxy.clone();
        let (p1, p2, p3, p4) = (p(()), p(()), p(()), p(()));
        let web = WebViewBuilder::new()
            .with_environment(self.env.clone())
            .with_document_title_changed_handler(move |t| { let _ = p1.send_event(Ev::Title(id, t)); })
            .with_on_page_load_handler(move |e, u| { let _ = p2.send_event(Ev::Load(id, matches!(e, PageLoadEvent::Started), u)); })
            .with_new_window_req_handler(move |u, _| { let _ = p3.send_event(Ev::Open(u)); NewWindowResponse::Deny })
            .with_incognito(self.private)
            .with_visible(false)
            .build_as_child(&self.window)?;
        let private = self.private;
        let (page, records) = (self.new_tab_page.clone(), self.records.clone());
        let guard = Guard::new(&web.webview(), &self.env, Rules {
            ui: self.ui.clone(),
            top: false,
            // a private window's: no sites gone to
            newtab: Box::new(move || {
                let page = page.borrow();
                let sites = if private { json!([]) } else { records.borrow_mut().top_sites(&page.hidden) };
                let undo = page.undo.as_ref().filter(|(_, at)| !private && at.elapsed() < UNDO).map_or("", |(host, _)| host.as_str());
                json!({ "engine": page.engine, "private": private, "sites": sites, "links": [], "undo": undo }).to_string()
            }),
            // its search box and tiles: taken, not loaded (as main.cjs's will-navigate)
            ask: Box::new(move |ask, words| { let _ = p4.send_event(Ev::Asked(id, ask, words)); }),
        }).map_err(err)?;
        hook_keys(&web, &self.proxy, false).map_err(err)?;
        let find = self.hook_page(&web, id).map_err(err)?;
        guard.open(&url);
        web.load_url(&url)?;
        self.tabs[i].loading = true;
        self.tabs[i].view = Some(View { web, guard, find });
        Ok(())
    }

    // what Rove follows in a page: its full screen, its sound, its icon, its zoom, find
    fn hook_page(&self, web: &WebView, id: u32) -> windows::core::Result<Option<ICoreWebView2Find>> {
        let w = web.webview();
        let mut token = 0i64;
        let p = || self.proxy.clone();
        unsafe {
            // F12 opens a page's DevTools, as in Electron Rove
            w.Settings()?.SetAreDevToolsEnabled(true)?;
            let q = p();
            w.add_ContainsFullScreenElementChanged(&ContainsFullScreenElementChangedEventHandler::create(Box::new(move |_, _| { let _ = q.send_event(Ev::Full(id)); Ok(()) })), &mut token)?;
            let q = p();
            w.add_ContentLoading(&ContentLoadingEventHandler::create(Box::new(move |sender, args| {
                let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
                let mut failed = BOOL(0);
                args.IsErrorPage(&mut failed)?;
                let _ = q.send_event(Ev::Landed(id, source(&sender)?, failed.as_bool()));
                Ok(())
            })), &mut token)?;
            let q = p();
            w.add_SourceChanged(&SourceChangedEventHandler::create(Box::new(move |sender, args| {
                let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
                let mut new_page = BOOL(0);
                args.IsNewDocument(&mut new_page)?;
                if !new_page.as_bool() {
                    let _ = q.send_event(Ev::Moved(id, source(&sender)?));
                }
                Ok(())
            })), &mut token)?;
            let w8 = w.cast::<ICoreWebView2_8>()?;
            let q = p();
            w8.add_IsDocumentPlayingAudioChanged(&IsDocumentPlayingAudioChangedEventHandler::create(Box::new(move |_, _| { let _ = q.send_event(Ev::Sound); Ok(()) })), &mut token)?;
            let q = p();
            w8.add_IsMutedChanged(&IsMutedChangedEventHandler::create(Box::new(move |_, _| { let _ = q.send_event(Ev::Sound); Ok(()) })), &mut token)?;
            // the icon as data: (from the engine's own copy), so the bar never asks the site for it
            let q = p();
            w.cast::<ICoreWebView2_15>()?.add_FaviconChanged(&FaviconChangedEventHandler::create(Box::new(move |sender, _| {
                let Some(sender) = sender else { return Ok(()) };
                let (q, url) = (q.clone(), source(&sender)?);
                sender.cast::<ICoreWebView2_15>()?.GetFavicon(COREWEBVIEW2_FAVICON_IMAGE_FORMAT_PNG, &GetFaviconCompletedHandler::create(Box::new(move |hr, s| {
                    let png = s.filter(|_| hr.is_ok()).map(|s| read_all(&s)).filter(|b| !b.is_empty() && b.len() < 200_000);
                    let _ = q.send_event(Ev::Icon(id, url.clone(), png.map(|b| format!("data:image/png;base64,{}", base64(&b)))));
                    Ok(())
                })))?;
                Ok(())
            })), &mut token)?;
            let q = p();
            web.controller().add_ZoomFactorChanged(&ZoomFactorChangedEventHandler::create(Box::new(move |_, _| { let _ = q.send_event(Ev::Zoomed); Ok(()) })), &mut token)?;
            // find in page: WebView2's own, its dialog kept away (the bar has the find row)
            let Ok(w28) = w.cast::<ICoreWebView2_28>() else { return Ok(None) };
            let find = w28.Find()?;
            let q = p();
            find.add_MatchCountChanged(&FindMatchCountChangedEventHandler::create(Box::new(move |_, _| { let _ = q.send_event(Ev::Found(id)); Ok(()) })), &mut token)?;
            let q = p();
            find.add_ActiveMatchIndexChanged(&FindActiveMatchIndexChangedEventHandler::create(Box::new(move |_, _| { let _ = q.send_event(Ev::Found(id)); Ok(()) })), &mut token)?;
            Ok(Some(find))
        }
    }

    fn tab(&self, id: u32) -> Option<&Tab> {
        self.tabs.iter().find(|t| t.id == id)
    }
    fn front(&self) -> Option<&Tab> {
        self.active.and_then(|id| self.tab(id))
    }
    fn front_view(&self) -> Option<&View> {
        self.front().and_then(|t| t.view.as_ref())
    }

    fn select(&mut self, id: u32) {
        if self.tab(id).is_none() {
            return;
        }
        if let Err(e) = self.wake(id) {
            eprintln!("rove: {e}");
        }
        if self.active != Some(id) {
            self.find_words.clear(); // a find is its tab's: the next one starts over
        }
        self.active = Some(id);
        self.layout();
        self.tell();
    }

    fn close(&mut self, id: u32) {
        let Some(i) = self.tabs.iter().position(|t| t.id == id) else { return };
        let t = self.tabs.remove(i);
        if t.url != HOME {
            self.closed.push(t.url);
            if self.closed.len() > CLOSED_KEPT {
                self.closed.remove(0);
            }
        }
        if self.active == Some(id) {
            if let Some(next) = self.tabs.get(i).or(self.tabs.last()).map(|t| t.id) {
                self.select(next);
                return;
            }
            self.active = None;
        }
        self.layout();
        self.tell();
    }

    fn go(&mut self, text: &str, how: Option<&str>) -> wry::Result<()> {
        let Some(url) = address::to_url(text, self.engine().2) else { return Ok(()) };
        if how == Some("tab") || self.front().is_none() {
            return self.new_tab(&url);
        }
        if let Some(v) = self.front_view() {
            v.guard.open(&url);
            v.web.load_url(&url)?;
        }
        Ok(())
    }

    // the keyboard taken elsewhere closes the layer (main.cjs: its blur), but for what is drawn
    // under the address bar; its own LostFocus is for the window left
    fn blur_over(&mut self) {
        if self.over_has_keys() {
            self.hide_over();
        }
    }

    fn focus_address(&mut self, text: Option<&str>) {
        self.blur_over();
        let _ = self.top.focus();
        self.emit("rove:focus-address", json!([text]));
    }
    // the page, or the address bar over a new tab page (main.cjs focusTab)
    fn focus_tab(&mut self) {
        self.blur_over();
        match self.front() {
            Some(t) if t.url == HOME => self.focus_address(None),
            Some(t) => { if let Some(v) = &t.view { let _ = v.web.focus(); } }
            None => {}
        }
    }

    fn focus_page(&mut self) -> wry::Result<()> {
        self.blur_over();
        if let Some(v) = self.front_view() {
            v.web.focus()?;
        }
        Ok(())
    }

    fn top_height(&self) -> f64 {
        if self.full_tab { 0.0 } else { TOP + if self.find_open { FIND } else { 0.0 } }
    }

    fn layout(&self) {
        let size = self.window.inner_size().to_logical::<f64>(self.window.scale_factor());
        let rect = |y: f64, h: f64| Rect { position: LogicalPosition::new(0.0, y).into(), size: LogicalSize::new(size.width, h.max(0.0)).into() };
        let top = self.top_height();
        let shown = self.top.set_bounds(rect(0.0, top)).and_then(|_| self.top.set_visible(top > 0.0));
        if let Err(e) = shown {
            eprintln!("rove: {e}");
        }
        if let Some(what) = &self.over_on {
            // a suggestion list or a peek covers its own rectangle, the rest the whole window
            let r = &what["rect"];
            let at = if matches!(what["kind"].as_str(), Some("suggest" | "peek")) && r.is_object() {
                let n = |k: &str| r[k].as_f64().unwrap_or(0.0);
                Rect { position: LogicalPosition::new(n("x"), n("y")).into(), size: LogicalSize::new(n("width"), n("height")).into() }
            } else {
                rect(0.0, size.height)
            };
            if let Err(e) = self.over.set_bounds(at) {
                eprintln!("rove: {e}");
            }
        }
        for t in &self.tabs {
            let Some(v) = &t.view else { continue };
            let on = Some(t.id) == self.active;
            let shown = if on { v.web.set_bounds(rect(top, size.height - top)).and_then(|_| v.web.set_visible(true)) } else { v.web.set_visible(false) };
            if let Err(e) = shown {
                eprintln!("rove: {e}");
            }
        }
    }

    fn zoom_of(&self) -> f64 {
        let mut z = 1.0;
        if let Some(v) = self.front_view() {
            unsafe { let _ = v.web.controller().ZoomFactor(&mut z); }
        }
        z
    }

    // one step up or down the Chrome levels (0: back to 100%), kept for the site
    fn zoom(&mut self, step: i32) {
        let Some(t) = self.front() else { return };
        let Some(v) = &t.view else { return };
        let now = self.zoom_of();
        let i = ZOOMS.iter().position(|l| *l >= now - 0.001).unwrap_or(ZOOMS.len() - 1) as i32;
        let to = if step == 0 { 1.0 } else { ZOOMS[(i + step).clamp(0, ZOOMS.len() as i32 - 1) as usize] };
        unsafe { let _ = v.web.controller().SetZoomFactor(to); }
        if let (Some(h), false) = (host(&t.url).map(String::from), self.private) {
            let zooms = &mut self.settings["zoom"];
            if !zooms.is_object() {
                *zooms = json!({});
            }
            let m = zooms.as_object_mut().unwrap();
            if (to - 1.0).abs() < 0.001 { m.remove(&h); } else { m.insert(h, json!(to)); }
            self.save_settings();
        }
        self.tell();
    }

    // a page come in: the zoom kept for its site, else 100% (WebView2 keeps one zoom per view)
    fn keep_zoom(&self, id: u32) {
        let Some(t) = self.tab(id) else { return };
        let Some(v) = &t.view else { return };
        let z = host(&t.url).and_then(|h| self.settings["zoom"][h].as_f64()).unwrap_or(1.0);
        unsafe {
            let c = v.web.controller();
            let mut now = 1.0;
            let _ = c.ZoomFactor(&mut now);
            if (now - z).abs() > 0.001 {
                let _ = c.SetZoomFactor(z);
            }
        }
    }

    fn set_find(&mut self, open: bool) {
        self.find_open = open;
        if !open {
            self.find_words.clear();
            for t in &self.tabs {
                if let Some(f) = t.view.as_ref().and_then(|v| v.find.as_ref()) {
                    unsafe { let _ = f.Stop(); }
                }
            }
        }
        self.layout();
        self.tell();
        if open {
            let _ = self.top.focus();
            self.emit("rove:focus-find", json!([]));
        }
    }

    fn find(&mut self, text: &str, forward: bool, next: bool) {
        let Some(f) = self.front_view().and_then(|v| v.find.clone()) else { return };
        if text.is_empty() {
            self.find_words.clear();
            unsafe { let _ = f.Stop(); }
            self.emit("rove:found", json!([{ "at": 0, "of": 0 }]));
            return;
        }
        unsafe {
            if text == self.find_words {
                // the same words again (the row opened over words already there): where it is, not on
                if next {
                    let _ = if forward { f.FindNext() } else { f.FindPrevious() };
                }
                return;
            }
            self.find_words = text.to_string();
            let Ok(options) = self.env.cast::<ICoreWebView2Environment15>().and_then(|e| e.CreateFindOptions()) else { return };
            let _ = options.SetFindTerm(&HSTRING::from(text));
            let _ = options.SetShouldHighlightAllMatches(true);
            let _ = options.SetSuppressDefaultFindDialog(true);
            let _ = f.Start(&options, &FindStartCompletedHandler::create(Box::new(|_| Ok(()))));
        }
    }

    fn find_again(&mut self, forward: bool) {
        if !self.find_open || self.find_words.is_empty() {
            return self.set_find(true);
        }
        let words = self.find_words.clone();
        self.find(&words, forward, true);
    }

    fn full(&mut self) {
        // F11: the window's full screen (a page's own ends with it)
        self.full_tab = false;
        let on = self.window.fullscreen().is_none();
        self.window.set_fullscreen(on.then_some(Fullscreen::Borderless(None)));
        self.layout();
        self.tell();
    }

    fn sound(&self, t: &Tab) -> Value {
        let Some(v) = &t.view else { return Value::Null };
        let (mut muted, mut playing) = (BOOL(0), BOOL(0));
        unsafe {
            if let Ok(w8) = v.web.webview().cast::<ICoreWebView2_8>() {
                let _ = w8.IsMuted(&mut muted);
                let _ = w8.IsDocumentPlayingAudio(&mut playing);
            }
        }
        if muted.as_bool() { json!("muted") } else if playing.as_bool() { json!("on") } else { Value::Null }
    }

    fn mute(&self, id: u32) {
        let Some(v) = self.tab(id).and_then(|t| t.view.as_ref()) else { return };
        unsafe {
            if let Ok(w8) = v.web.webview().cast::<ICoreWebView2_8>() {
                let mut muted = BOOL(0);
                let _ = w8.IsMuted(&mut muted);
                let _ = w8.SetIsMuted(!muted.as_bool());
            }
        }
    }

    fn move_tab(&mut self, id: u32, to: usize) {
        let Some(from) = self.tabs.iter().position(|t| t.id == id) else { return };
        let t = self.tabs.remove(from);
        self.tabs.insert(to.min(self.tabs.len()), t);
        self.tell();
    }

    // the snapshot ui.js draws from: main.cjs's, with what is not here yet off or empty
    fn state(&self) -> Value {
        let (back, forward) = self.front_view().map_or((false, false), |v| history(&v.web));
        let name = self.engine().1;
        json!({
            "tabs": self.tabs.iter().map(|t| json!({
                "id": t.id, "title": t.title, "url": t.url, "favicon": t.icon, "loading": t.loading,
                "crashed": false, "asleep": t.view.is_none(), "pinned": false, "readable": false, "reader": false,
                "group": null, "sound": self.sound(t), "shown": null,
            })).collect::<Vec<_>>(),
            "active": self.active,
            "canBack": back, "canForward": forward,
            "starred": self.front().is_some_and(|t| self.records.borrow_mut().is_starred(&t.url)), "zoom": (self.zoom_of() * 100.0).round(), "findOpen": self.find_open,
            "downloads": [], "full": self.full_tab, "version": env!("CARGO_PKG_VERSION"), "update": null, "ask": null,
            "block": { "ready": false, "on": false, "site": "", "siteOn": false, "count": 0 },
            "isDefault": true, "pass": null, "sleep": false,
            "cookies": { "on": false, "later": false }, "startLast": self.start_last(), "engine": name,
            "search": { "engine": self.settings["engine"].as_str().filter(|k| ENGINES.iter().any(|e| e.0 == *k)).unwrap_or(ENGINES[0].0),
                "privateEngine": self.settings["privateEngine"].as_str().unwrap_or(""), "off": self.settings["suggestOff"].as_array().cloned().unwrap_or_default(), "engines": ENGINES.iter().map(|(k, n, _)| [k, n]).collect::<Vec<_>>() },
            "split": null, "paired": [], "groups": [], "vertical": false, "narrow": false, "hideFolded": false,
            "frame": { "top": self.top_height(), "left": 0 }, "private": self.private, "page": null,
        })
    }

    fn emit(&self, name: &str, args: Value) {
        self.emit_to(From::Bar, name, args);
    }
    fn emit_to(&self, to: From, name: &str, args: Value) {
        let view = if to == From::Bar { &self.top } else { &self.over };
        if let Err(e) = view.evaluate_script(&format!("window.__rove && __rove.emit({}, {args})", json!(name))) {
            eprintln!("rove: {e}");
        }
    }

    // main.cjs showOverlay: over the tabs (a tab made since is above it), told what to draw, and
    // given the keyboard but for what is drawn under the address bar as it is typed in
    fn show_over(&mut self, what: Value) {
        let kind = what["kind"].as_str().unwrap_or("").to_string();
        if !OVER_KINDS.contains(&kind.as_str()) || kind == "drawer" && !what["panel"].as_str().is_some_and(|p| DRAWERS.contains(&p)) {
            return;
        }
        // focused again while it has the keyboard, it loses it a moment (wry's focus) and closes
        let had_keys = self.over_has_keys();
        self.over_on = Some(what.clone());
        self.layout();
        unsafe {
            let mut h = HWND::default();
            if self.over.controller().ParentWindow(&mut h).is_ok() {
                let _ = SetWindowPos(h, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
        }
        if let Err(e) = self.over.set_visible(true) {
            eprintln!("rove: {e}");
        }
        self.emit_to(From::Over, "rove:overlay", json!([what]));
        if !had_keys && self.over_has_keys() {
            let _ = self.over.focus();
        }
    }

    // the layer open with the keyboard in it: all but what is drawn while the address bar is typed in
    fn over_has_keys(&self) -> bool {
        !matches!(self.over_on.as_ref().and_then(|w| w["kind"].as_str()), None | Some("suggest" | "peek" | "splitdrop"))
    }

    fn hide_over(&mut self) {
        let Some(was) = self.over_on.take() else { return };
        if let Err(e) = self.over.set_visible(false) {
            eprintln!("rove: {e}");
        }
        self.emit_to(From::Over, "rove:overlay", json!([null]));
        self.emit("rove:overlay-closed", json!([was["kind"]]));
    }

    fn tell(&self) {
        let s = self.state();
        self.emit("rove:state", json!([s]));
        if self.over_on.is_some() {
            self.emit_to(From::Over, "rove:state", json!([s]));
        }
        let title = self.front().map_or("Rove", |t| t.title.as_str());
        self.window.set_title(&format!("{title}{} - Rove", if self.private { " · 비공개" } else { "" }));
        // kept for next time (main.cjs tabs.json); a private window keeps nothing
        if !self.private && !self.tabs.is_empty() {
            let at = self.tabs.iter().position(|t| Some(t.id) == self.active).unwrap_or(0);
            self.store.save("tabs.json", &json!({
                "urls": self.tabs.iter().map(|t| &t.url).collect::<Vec<_>>(),
                "titles": self.tabs.iter().map(|t| &t.title).collect::<Vec<_>>(),
                "active": at,
            }));
        }
    }

    fn key(&mut self, a: Action) -> wry::Result<()> {
        match a {
            Action::NewTab => { self.new_tab(HOME)?; self.focus_address(None) }
            Action::ReopenClosed => { if let Some(u) = self.closed.pop() { self.new_tab(&u)? } }
            Action::CloseTab => { if let Some(id) = self.active { self.close(id); self.focus_tab() } }
            Action::Step(d) => {
                let n = self.tabs.len() as i32;
                if let Some(i) = self.tabs.iter().position(|t| Some(t.id) == self.active) {
                    let id = self.tabs[((i as i32 + d).rem_euclid(n.max(1))) as usize].id;
                    self.select(id);
                    self.focus_tab();
                }
            }
            Action::Nth(n) => {
                let t = if n == 8 { self.tabs.last() } else { self.tabs.get(n) };
                if let Some(id) = t.map(|t| t.id) { self.select(id); self.focus_tab() }
            }
            Action::FocusAddress => self.focus_address(None),
            Action::SearchAddress => self.focus_address(Some("?")),
            Action::FocusPage => self.focus_page()?,
            Action::Reload(hard) => self.reload(hard)?,
            Action::Back => self.history_step(true)?,
            Action::Forward => self.history_step(false)?,
            Action::Home => self.go(HOME, None)?,
            Action::Find => self.set_find(true),
            Action::FindAgain(forward) => self.find_again(forward),
            Action::Zoom(step) => self.zoom(step),
            Action::Full => self.full(),
            Action::Menu => self.show_over(json!({ "kind": "menu", "keyed": true })),
            Action::TabFinder => self.show_over(json!({ "kind": "tabs", "keyed": true })),
            Action::NewPrivate => self.new_private(),
            Action::Print => self.print(),
            Action::SavePage => self.save_page(),
            Action::Star => self.star(),
            Action::StarAll => {
                self.records.borrow_mut().star_all(self.tabs.iter().map(|t| (t.url.as_str(), t.title.as_str())), now());
                self.tell();
            }
            Action::History => self.show_over(json!({ "kind": "drawer", "panel": "history", "keyed": true })),
            Action::Bookmarks => self.show_over(json!({ "kind": "drawer", "panel": "bookmarks", "keyed": true })),
            Action::DevTools => { if let Some(v) = self.front_view() { unsafe { v.web.webview().OpenDevToolsWindow() }.map_err(err)? } }
        }
        Ok(())
    }

    // the page in front, on or off the bookmarks
    fn star(&mut self) {
        if let Some(t) = self.front() {
            self.records.borrow_mut().star(&t.url, &t.title, now());
        }
        self.tell();
    }

    // the kinds turned off in 설정 › 검색엔진 › 주소창 추천
    fn suggest_off(&self) -> Vec<&str> {
        self.settings["suggestOff"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default()
    }

    // typed in the address bar (rect: where it is): the rows for the bar and for the layer under
    // it. fill: the rest of a site's name may be filled in.
    fn suggest(&mut self, text: &str, rect: &Value, fill: bool) {
        let (inline, rows) = {
            let (off, mut records) = (self.suggest_off(), self.records.borrow_mut());
            let inline = if fill { records.completion(text, &off) } else { None };
            let tabs: Vec<OpenTab> = self.tabs.iter().filter(|t| Some(t.id) != self.active)
                .map(|t| OpenTab { id: t.id, url: &t.url, title: &t.title, icon: t.icon.as_deref() }).collect();
            let rows = records.suggestions(text, inline.as_deref(), &tabs, &off, self.engine().2);
            (inline, rows)
        };
        self.emit("rove:suggested", json!([rows, text, inline.unwrap_or_default()]));
        if !rows.is_empty() {
            let at = json!({ "x": rect["x"], "y": rect["y"], "width": rect["width"], "height": 8 + rows.len() * SUGGEST_ROW });
            self.show_over(json!({ "kind": "suggest", "items": rows, "sel": 0, "typed": text, "rect": at }));
        } else if self.over_on.as_ref().is_some_and(|w| w["kind"] == "suggest") {
            self.hide_over();
        }
    }

    // a tile off the new tab page, or back on it
    fn show_tile(&mut self, host: &str, yes: bool) -> wry::Result<()> {
        if self.private || host.is_empty() || host.len() > 260 || !host.chars().all(|c| c.is_ascii_alphanumeric() || ".-:[]".contains(c)) {
            return Ok(());
        }
        let hidden = {
            let mut page = self.new_tab_page.borrow_mut();
            page.hidden.retain(|h| h != host);
            if !yes {
                page.hidden.push(host.into());
            }
            let over = page.hidden.len().saturating_sub(HIDDEN_KEPT);
            page.hidden.drain(..over);
            page.undo = (!yes).then(|| (host.to_string(), Instant::now()));
            json!(page.hidden)
        };
        self.settings["hiddenSites"] = hidden;
        self.save_settings();
        self.reload_new_tabs()
    }

    fn reload_new_tabs(&self) -> wry::Result<()> {
        for t in &self.tabs {
            if let (Some(v), true) = (&t.view, t.url == HOME) {
                v.guard.open(HOME);
                v.web.reload()?;
            }
        }
        Ok(())
    }

    fn import_sources(&self) -> Vec<import::Source> {
        let dir = |name: &str| std::env::var_os("ROVE_IMPORT_ROOT").or_else(|| std::env::var_os(name)).map(PathBuf::from);
        match (dir("LOCALAPPDATA"), dir("APPDATA")) {
            (Some(local), Some(roaming)) => import::sources(&local, &roaming),
            _ => Vec::new(),
        }
    }

    // the drawer's 가져오기: the browsers there are, and one of them brought in
    fn import_from(&self) -> Value {
        let mut records = self.records.borrow_mut();
        self.import_sources().iter().map(|s| {
            let fresh = s.list.iter().filter(|(url, _)| !records.is_starred(url)).count();
            json!({ "id": s.id, "name": s.name, "count": s.list.len(), "fresh": fresh })
        }).collect()
    }
    fn import(&self, id: &str) -> Value {
        let Some(from) = self.import_sources().into_iter().find(|s| s.id == id) else { return json!({ "error": "찾지 못했어요" }) };
        let added = self.records.borrow_mut().add_bookmarks(&from.list, now());
        self.tell();
        json!({ "ok": true, "added": added, "name": from.name })
    }

    // the engine's own print preview and save-as window, as Electron Rove's print() and savePageAs
    fn print(&mut self) {
        self.hide_over();
        let Some(v) = self.front_view() else { return };
        if let Err(e) = unsafe { v.web.webview().cast::<ICoreWebView2_16>().and_then(|w| w.ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER)) } {
            eprintln!("rove: {e}");
        }
    }
    fn save_page(&mut self) {
        self.hide_over();
        let Some(v) = self.front_view() else { return };
        let done = ShowSaveAsUICompletedHandler::create(Box::new(|_, _| Ok(())));
        if let Err(e) = unsafe { v.web.webview().cast::<ICoreWebView2_25>().and_then(|w| w.ShowSaveAsUI(&done)) } {
            eprintln!("rove: {e}");
        }
    }

    // a private window: Rove again, on its own (its tabs are never kept)
    fn new_private(&mut self) {
        self.hide_over();
        if let Ok(exe) = std::env::current_exe() {
            if let Err(e) = std::process::Command::new(exe).arg("--private").spawn() {
                eprintln!("rove: {e}");
            }
        }
    }

    // ≡ 설정 › 검색엔진: a known engine, or "" for a private window's (the same as the normal one)
    fn set_engine(&mut self, key: &str, k: &str) -> wry::Result<()> {
        let known = ENGINES.iter().any(|e| e.0 == k);
        if !(key == "engine" && known || key == "privateEngine" && (k.is_empty() || known)) {
            return Ok(());
        }
        let m = self.settings.as_object_mut().unwrap();
        if k.is_empty() { m.remove(key); } else { m.insert(key.into(), json!(k)); }
        self.save_settings();
        self.new_tab_page.borrow_mut().engine = self.engine().1;
        self.reload_new_tabs()?; // a new tab page's field says the engine
        self.tell();
        Ok(())
    }

    fn reload(&self, hard: bool) -> wry::Result<()> {
        let Some(v) = self.front_view() else { return Ok(()) };
        if !hard {
            return v.web.reload();
        }
        unsafe {
            v.web.webview().CallDevToolsProtocolMethod(&HSTRING::from("Page.reload"), &HSTRING::from(r#"{"ignoreCache":true}"#), &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(()))))
        }.map_err(err)
    }

    // ICoreWebView2 itself: wry has no back/forward/stop of its own
    fn history_step(&self, back: bool) -> wry::Result<()> {
        let Some(v) = self.front_view() else { return Ok(()) };
        let w = v.web.webview();
        unsafe { if back { w.GoBack() } else { w.GoForward() } }.map_err(err)
    }

    fn on(&mut self, ev: Ev) -> wry::Result<()> {
        match ev {
            Ev::Title(id, title) => {
                self.set_title(id, title);
                self.tell();
            }
            Ev::Load(id, started, url) => {
                if let Some(t) = self.tabs.iter_mut().find(|t| t.id == id) {
                    t.loading = started;
                    if t.url != url && started {
                        t.icon = None;
                    }
                    t.url = url;
                }
                if !started {
                    self.keep_zoom(id);
                    // a page with the title of the one before it, or none, says nothing of it on the way
                    let mut title = PWSTR::null();
                    if let Some(v) = self.tab(id).and_then(|t| t.view.as_ref()) {
                        unsafe { v.web.webview().DocumentTitle(&mut title) }.map_err(err)?;
                        self.set_title(id, engine::text(title));
                    }
                }
                self.tell();
            }
            Ev::Landed(id, url, failed) => {
                if let Some(t) = self.tabs.iter_mut().find(|t| t.id == id) {
                    t.failed = failed;
                }
                if !failed && !self.private {
                    self.records.borrow_mut().visit(&url, now());
                }
            }
            Ev::Moved(id, url) => {
                let Some(t) = self.tabs.iter_mut().find(|t| t.id == id) else { return Ok(()) };
                t.url = url;
                if !self.private {
                    let mut records = self.records.borrow_mut();
                    records.visit(&t.url, now());
                    records.rename_last(&t.url, &t.title);
                }
                self.tell();
            }
            Ev::Open(url) => self.new_tab(&url)?,
            // taken from the tab's own new tab page only: a web page sent there gets nothing (main.cjs's will-navigate)
            Ev::Asked(id, ask, words) => {
                if self.tab(id).is_some_and(|t| t.url == HOME) {
                    match ask {
                        Ask::Go => { self.select(id); self.go(&words, None)? }
                        Ask::Hide | Ask::Show => self.show_tile(&words, ask == Ask::Show)?,
                    }
                }
            }
            Ev::Key(a) => self.key(a)?,
            Ev::Found(id) => {
                if self.active == Some(id) {
                    if let Some(f) = self.front_view().and_then(|v| v.find.as_ref()) {
                        let (mut at, mut of) = (0i32, 0i32);
                        unsafe {
                            let _ = f.ActiveMatchIndex(&mut at);
                            let _ = f.MatchCount(&mut of);
                        }
                        // from 1, as the bar's (-1: none)
                        self.emit("rove:found", json!([{ "at": at.max(0), "of": of.max(0) }]));
                    }
                }
            }
            Ev::Full(id) => {
                let mut on = BOOL(0);
                if let Some(v) = self.tab(id).and_then(|t| t.view.as_ref()) {
                    unsafe { let _ = v.web.webview().ContainsFullScreenElement(&mut on); }
                }
                self.full_tab = on.as_bool() && self.active == Some(id);
                self.window.set_fullscreen(self.full_tab.then_some(Fullscreen::Borderless(None)));
                self.layout();
                self.tell();
            }
            Ev::Sound | Ev::Zoomed => self.tell(),
            Ev::Icon(id, url, icon) => {
                // the site left meanwhile: not the next one's
                let Some(t) = self.tabs.iter_mut().find(|t| t.id == id && host(&t.url) == host(&url)) else { return Ok(()) };
                if let (Some(icon), false) = (&icon, self.private) {
                    self.records.borrow_mut().set_icon(&url, icon);
                }
                t.icon = icon;
                self.tell();
            }
            Ev::Ipc(from, body) => self.ipc(from, &body)?,
            // the layer loading late (the first moments): told again what to draw
            Ev::OverReady => { if let Some(what) = self.over_on.clone() { self.emit_to(From::Over, "rove:overlay", json!([what])) } }
            Ev::OverBlur => self.blur_over(),
        }
        Ok(())
    }

    // a page's title, in its tab and on its line in history
    fn set_title(&mut self, id: u32, title: String) {
        let Some(t) = self.tabs.iter_mut().find(|t| t.id == id).filter(|_| !title.is_empty()) else { return };
        if !t.failed && !self.private {
            self.records.borrow_mut().rename_last(&t.url, &title);
        }
        t.title = title;
    }

    // a message from the top bar or the layer: { name, args, id? } (id: an ask, which wants an answer)
    fn ipc(&mut self, from: From, body: &str) -> wry::Result<()> {
        let Ok(msg) = serde_json::from_str::<Value>(body) else { return Ok(()) };
        let name = msg["name"].as_str().unwrap_or("");
        let args = msg["args"].as_array().cloned().unwrap_or_default();
        let arg = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
        let id_arg = || arg(0).as_u64().and_then(|n| u32::try_from(n).ok());
        if let Some(ask) = msg["id"].as_u64() {
            let answer = match name {
                "rove:state" => self.state(),
                // 탭 찾기's 닫은 탭: the last ten, newest first
                "rove:closed" => json!(self.closed.iter().rev().take(10).collect::<Vec<_>>()),
                "rove:history" => self.records.borrow_mut().history(arg(0).as_str().unwrap_or("")),
                "rove:bookmarks" => self.records.borrow_mut().bookmarks(arg(0).as_str().unwrap_or("")),
                "rove:import-from" => self.import_from(),
                "rove:import" => self.import(arg(0).as_str().unwrap_or("")),
                _ => Value::Null,
            };
            let view = if from == From::Bar { &self.top } else { &self.over };
            view.evaluate_script(&format!("window.__rove && __rove.reply({ask}, {answer})"))?;
            return Ok(());
        }
        match name {
            "rove:new-tab" => {
                let url = arg(0).as_str().and_then(|u| address::to_url(u, self.engine().2)).unwrap_or_else(|| HOME.into());
                let home = url == HOME;
                self.new_tab(&url)?;
                if home {
                    self.focus_address(None);
                }
            }
            "rove:select" => { if let Some(id) = id_arg() { self.select(id) } }
            "rove:close" => { if let Some(id) = id_arg() { self.close(id) } }
            "rove:go" => { let text = arg(0).as_str().unwrap_or("").to_string(); self.go(&text, arg(1).as_str())? }
            // a suggestion picked under the address bar: there, in a new tab, or the open tab it names
            "rove:open" => {
                let url = arg(0).as_str().unwrap_or("").to_string();
                self.hide_over();
                match (arg(1), arg(2).as_u64().and_then(|n| u32::try_from(n).ok())) {
                    (Value::Bool(false) | Value::Null, Some(tab)) if self.tab(tab).is_some() => self.select(tab),
                    (Value::Bool(false) | Value::Null, _) => self.go(&url, None)?,
                    _ => self.new_tab(&url)?,
                }
                if from == From::Over {
                    self.focus_tab(); // the layer had the keyboard
                }
            }
            "rove:suggest" => {
                let text = arg(0).as_str().unwrap_or("").to_string();
                self.suggest(&text, &arg(1), arg(2) == Value::Bool(true));
            }
            "rove:suggest-sel" => {
                if let Some(what) = self.over_on.as_mut().filter(|w| w["kind"] == "suggest") {
                    what["sel"] = arg(0);
                    let what = what.clone();
                    self.emit_to(From::Over, "rove:overlay", json!([what]));
                }
            }
            "rove:star" => self.star(),
            "rove:unstar" => { self.records.borrow_mut().unstar(arg(0).as_str().unwrap_or("")); self.tell() }
            "rove:bookmark-rename" => {
                if let (Some(url), Some(title)) = (arg(0).as_str(), arg(1).as_str()) {
                    self.records.borrow_mut().rename_bookmark(url, title);
                }
                self.tell();
            }
            "rove:forget" => self.records.borrow_mut().forget(arg(0).as_str().unwrap_or("")),
            "rove:forget-all" => self.records.borrow_mut().forget_all(),
            "rove:home" => self.go(HOME, None)?,
            "rove:reload" => self.reload(false)?,
            "rove:back" => self.history_step(true)?,
            "rove:forward" => self.history_step(false)?,
            "rove:stop" => { if let Some(v) = self.front_view() { unsafe { v.web.webview().Stop() }.map_err(err)? } }
            "rove:focus-page" => self.focus_page()?,
            "rove:focus-tab" => self.focus_tab(),
            "rove:find" => {
                let text = arg(0).as_str().unwrap_or("").to_string();
                self.find(&text, arg(1) != Value::Bool(false), arg(2) == Value::Bool(true));
            }
            "rove:find-open" => self.set_find(arg(0) == Value::Bool(true)),
            "rove:zoom" => self.zoom(arg(0).as_i64().unwrap_or(0).clamp(-1, 1) as i32),
            "rove:mute" => { if let Some(id) = id_arg() { self.mute(id) } }
            // closed: the keyboard back to the tab, if the layer had it (the suggestions close as the bar is typed in)
            "rove:overlay" => {
                let what = arg(0);
                if what.is_object() {
                    self.show_over(what);
                } else {
                    let had_keys = self.over_has_keys();
                    self.hide_over();
                    if had_keys { self.focus_tab() }
                }
            }
            "rove:full" => self.full(),
            "rove:devtools" => { if let Some(v) = self.front_view() { unsafe { v.web.webview().OpenDevToolsWindow() }.map_err(err)? } }
            "rove:new-private" => self.new_private(),
            "rove:print" => self.print(),
            "rove:save-page" => self.save_page(),
            "rove:engine" => { let (key, k) = (arg(0), arg(1)); self.set_engine(key.as_str().unwrap_or(""), k.as_str().unwrap_or("-"))? }
            "rove:suggest-kind" => {
                let (Some(kind), Some(yes)) = (arg(0).as_str().map(String::from), arg(1).as_bool()) else { return Ok(()) };
                if !["history", "bookmark", "tab"].contains(&kind.as_str()) {
                    return Ok(());
                }
                let mut off: Vec<Value> = self.settings["suggestOff"].as_array().cloned().unwrap_or_default().into_iter().filter(|x| x != &json!(kind)).collect();
                if !yes {
                    off.push(json!(kind));
                }
                self.settings["suggestOff"] = json!(off);
                self.save_settings();
                self.tell();
            }
            "rove:start" => { self.settings["start"] = json!(if arg(0) == Value::Bool(true) { "last" } else { "home" }); self.save_settings(); self.tell() }
            "rove:move" => { if let (Some(id), Some(to)) = (id_arg(), arg(1).as_u64()) { self.move_tab(id, to as usize) } }
            _ => {} // not ported yet
        }
        Ok(())
    }
}

// the address of the page a view is on
fn source(w: &ICoreWebView2) -> windows::core::Result<String> {
    let mut uri = PWSTR::null();
    unsafe { w.Source(&mut uri)? };
    Ok(engine::text(uri))
}

fn history(view: &WebView) -> (bool, bool) {
    let w = view.webview();
    let (mut back, mut forward) = (BOOL(0), BOOL(0));
    // a failed ask leaves the button off, as for a tab with nothing behind it
    unsafe {
        let _ = w.CanGoBack(&mut back);
        let _ = w.CanGoForward(&mut forward);
    }
    (back.as_bool(), forward.as_bool())
}

#[cfg(test)]
mod tests {
    #[test]
    fn base64_as_btoa() {
        assert_eq!(super::base64(b""), "");
        assert_eq!(super::base64(b"f"), "Zg==");
        assert_eq!(super::base64(b"fo"), "Zm8=");
        assert_eq!(super::base64(b"foo"), "Zm9v");
        assert_eq!(super::base64(&[0xff, 0xfe, 0x00, 0x01]), "//4AAQ==");
    }
}
