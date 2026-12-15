// Rove on Rust: a first look. The window and tabs are Rust (tao + wry over WebView2);
// the top bar is Rove's own ui/ as it is, talking through the same rove.send/ask/on
// that preload.cjs gives it under Electron. Only part of main.cjs is here: tabs,
// the address bar, back/forward/reload/stop/home, the new tab page, private windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod address;

use std::{borrow::Cow, fs, path::PathBuf};

use address::{ENGINES, HOME};
use serde_json::{json, Value};
use tao::{
    dpi::{LogicalPosition, LogicalSize},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{Window, WindowBuilder},
};
use wry::{
    http::{header::CONTENT_TYPE, Request, Response, StatusCode},
    NewWindowResponse, PageLoadEvent, Rect, WebContext, WebView, WebViewBuilder, WebViewExtWindows,
};

const TOP: f64 = 84.0; // tab strip 40 + toolbar 44, as main.cjs
const UI_HOST: &str = "rove.ui";
// what a tab may load from ui/: the new tab page and what it uses; the top bar gets all of it
const PAGE_FILES: [&str; 5] = ["newtab.html", "newtab.css", "newtab.js", "robin-ui.css", "icons.svg"];

// window.rove for the top bar only (the IPC handler drops anything not from http://rove.ui)
const SHIM: &str = r#"(() => {
  if (location.origin !== "http://rove.ui") return;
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

enum Ev {
    Ipc(String),
    Title(u32, String),
    Load(u32, bool, String),
    Open(String),
    Go(u32, String),
}

struct Tab {
    id: u32,
    view: WebView,
    title: String,
    url: String,
    loading: bool,
}

struct App {
    window: Window,
    top: WebView,
    tabs: Vec<Tab>,
    active: Option<u32>,
    next: u32,
    private: bool,
    ctx: WebContext,
    ui: PathBuf,
    proxy: EventLoopProxy<Ev>,
}

fn main() -> wry::Result<()> {
    let private = std::env::args().any(|a| a == "--private");
    // what Windows hands over: the first address (a link opened with Rove), else the new tab page
    let start = std::env::args().skip(1).find(|a| !a.starts_with("--")).and_then(|a| address::to_url(&a, ENGINES[0].2)).unwrap_or_else(|| HOME.into());
    // ui/ next to the exe, else the source tree's (cargo run)
    let ui = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("ui"))).filter(|d| d.join("index.html").is_file())
        .unwrap_or_else(|| PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../ui")));
    let data = std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Rove-rs"));

    let event_loop = EventLoopBuilder::<Ev>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let window = WindowBuilder::new()
        .with_title(if private { "Rove · 비공개" } else { "Rove" })
        .with_inner_size(LogicalSize::new(1280.0, 820.0))
        .with_min_inner_size(LogicalSize::new(480.0, 320.0))
        .build(&event_loop)
        .expect("창을 만들 수 없어요");

    let mut ctx = WebContext::new(data);
    let top = {
        let p = proxy.clone();
        let dir = ui.clone();
        WebViewBuilder::new_with_web_context(&mut ctx)
            .with_custom_protocol("rove".into(), move |_, req| serve(&dir, &req, true, private))
            .with_initialization_script(SHIM)
            .with_url("rove://ui/index.html")
            .with_ipc_handler(move |req: Request<String>| {
                if req.uri().host() == Some(UI_HOST) {
                    let _ = p.send_event(Ev::Ipc(req.into_body()));
                }
            })
            .with_navigation_handler(|url| url.starts_with("http://rove.ui/"))
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_incognito(private)
            .build_as_child(&window)?
    };

    let mut app = App { window, top, tabs: Vec::new(), active: None, next: 1, private, ctx, ui, proxy };
    app.new_tab(&start)?;
    app.layout();

    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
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
    });
}

impl App {
    fn engine(&self) -> (&'static str, &'static str, &'static str) {
        ENGINES[0]
    }

    fn new_tab(&mut self, url: &str) -> wry::Result<()> {
        let id = self.next;
        self.next += 1;
        let (p1, p2, p3, p4) = (self.proxy.clone(), self.proxy.clone(), self.proxy.clone(), self.proxy.clone());
        let (dir, private) = (self.ui.clone(), self.private);
        let view = WebViewBuilder::new_with_web_context(&mut self.ctx)
            .with_custom_protocol("rove".into(), move |_, req| serve(&dir, &req, false, private))
            .with_url(address::to_engine(url))
            .with_document_title_changed_handler(move |t| { let _ = p1.send_event(Ev::Title(id, t)); })
            .with_on_page_load_handler(move |e, u| { let _ = p2.send_event(Ev::Load(id, matches!(e, PageLoadEvent::Started), u)); })
            .with_new_window_req_handler(move |u, _| { let _ = p3.send_event(Ev::Open(u)); NewWindowResponse::Deny })
            // the new tab page's search box: go?q= is taken, not loaded (as main.cjs's will-navigate)
            .with_navigation_handler(move |u| match u.strip_prefix("http://rove.ui/go?q=") {
                Some(q) => { if let Some(q) = address::decode(q) { let _ = p4.send_event(Ev::Go(id, q)); } false }
                None => true,
            })
            .with_incognito(self.private)
            .with_visible(false)
            .build_as_child(&self.window)?;
        self.tabs.push(Tab { id, view, title: "새 탭".into(), url: url.into(), loading: true });
        self.select(id);
        Ok(())
    }

    fn tab(&self, id: u32) -> Option<&Tab> {
        self.tabs.iter().find(|t| t.id == id)
    }
    fn front(&self) -> Option<&Tab> {
        self.active.and_then(|id| self.tab(id))
    }

    fn select(&mut self, id: u32) {
        if self.tab(id).is_none() {
            return;
        }
        self.active = Some(id);
        self.layout();
        self.tell();
    }

    fn close(&mut self, id: u32) {
        let Some(i) = self.tabs.iter().position(|t| t.id == id) else { return };
        self.tabs.remove(i);
        if self.active == Some(id) {
            self.active = self.tabs.get(i).or(self.tabs.last()).map(|t| t.id);
        }
        self.layout();
        self.tell();
    }

    fn go(&mut self, text: &str, how: Option<&str>) -> wry::Result<()> {
        let Some(url) = address::to_url(text, self.engine().2) else { return Ok(()) };
        if how == Some("tab") || self.front().is_none() {
            return self.new_tab(&url);
        }
        if let Some(t) = self.front() {
            t.view.load_url(&address::to_engine(&url))?;
        }
        Ok(())
    }

    fn layout(&self) {
        let size = self.window.inner_size().to_logical::<f64>(self.window.scale_factor());
        let rect = |y: f64, h: f64| Rect { position: LogicalPosition::new(0.0, y).into(), size: LogicalSize::new(size.width, h.max(0.0)).into() };
        if let Err(e) = self.top.set_bounds(rect(0.0, TOP)) {
            eprintln!("rove: {e}");
        }
        for t in &self.tabs {
            let on = Some(t.id) == self.active;
            let shown = if on { t.view.set_bounds(rect(TOP, size.height - TOP)).and_then(|_| t.view.set_visible(true)) } else { t.view.set_visible(false) };
            if let Err(e) = shown {
                eprintln!("rove: {e}");
            }
        }
    }

    // the snapshot ui.js draws from: main.cjs's, with what is not here yet off or empty
    fn state(&self) -> Value {
        let (back, forward) = self.front().map_or((false, false), |t| history(&t.view));
        let (key, name, _) = self.engine();
        json!({
            "tabs": self.tabs.iter().map(|t| json!({
                "id": t.id, "title": t.title, "url": t.url, "favicon": null, "loading": t.loading,
                "crashed": false, "asleep": false, "pinned": false, "readable": false, "reader": false,
                "group": null, "sound": null, "shown": null,
            })).collect::<Vec<_>>(),
            "active": self.active,
            "canBack": back, "canForward": forward,
            "starred": false, "zoom": 100, "findOpen": false,
            "downloads": [], "full": false, "version": env!("CARGO_PKG_VERSION"), "update": null, "ask": null,
            "block": { "ready": false, "on": false, "site": "", "siteOn": false, "count": 0 },
            "isDefault": true, "pass": null, "sleep": false,
            "cookies": { "on": false, "later": false }, "startLast": false, "engine": name,
            "search": { "engine": key, "privateEngine": "", "off": [], "engines": ENGINES.iter().map(|(k, n, _)| [k, n]).collect::<Vec<_>>() },
            "split": null, "paired": [], "groups": [], "vertical": false, "narrow": false, "hideFolded": false,
            "frame": { "top": TOP, "left": 0 }, "private": self.private, "page": null,
        })
    }

    fn emit(&self, name: &str, args: Value) {
        if let Err(e) = self.top.evaluate_script(&format!("window.__rove && __rove.emit({}, {args})", json!(name))) {
            eprintln!("rove: {e}");
        }
    }

    fn tell(&self) {
        self.emit("rove:state", json!([self.state()]));
        let title = self.front().map_or("Rove", |t| t.title.as_str());
        self.window.set_title(&format!("{title}{} - Rove", if self.private { " · 비공개" } else { "" }));
    }

    fn on(&mut self, ev: Ev) -> wry::Result<()> {
        match ev {
            Ev::Title(id, title) => {
                if let Some(t) = self.tabs.iter_mut().find(|t| t.id == id) {
                    t.title = title;
                }
                self.tell();
            }
            Ev::Load(id, started, url) => {
                if let Some(t) = self.tabs.iter_mut().find(|t| t.id == id) {
                    t.loading = started;
                    t.url = address::to_shown(&url);
                }
                self.tell();
            }
            Ev::Open(url) => self.new_tab(&address::to_shown(&url))?,
            // taken from the tab's own new tab page only: a web page sent there gets nothing (main.cjs's will-navigate)
            Ev::Go(id, q) => {
                if self.tab(id).is_some_and(|t| t.url == HOME) {
                    self.select(id);
                    self.go(&q, None)?;
                }
            }
            Ev::Ipc(body) => self.ipc(&body)?,
        }
        Ok(())
    }

    // a message from the top bar: { name, args, id? } (id: an ask, which wants an answer)
    fn ipc(&mut self, body: &str) -> wry::Result<()> {
        let Ok(msg) = serde_json::from_str::<Value>(body) else { return Ok(()) };
        let name = msg["name"].as_str().unwrap_or("");
        let args = msg["args"].as_array().cloned().unwrap_or_default();
        let arg = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
        let id_arg = || arg(0).as_u64().and_then(|n| u32::try_from(n).ok());
        if let Some(ask) = msg["id"].as_u64() {
            let answer = if name == "rove:state" { self.state() } else { Value::Null };
            self.top.evaluate_script(&format!("window.__rove && __rove.reply({ask}, {answer})"))?;
            return Ok(());
        }
        let front = self.front().map(|t| t.view.webview());
        match name {
            "rove:new-tab" => {
                let url = arg(0).as_str().and_then(|u| address::to_url(u, self.engine().2)).unwrap_or_else(|| HOME.into());
                let home = url == HOME;
                self.new_tab(&url)?;
                if home {
                    self.top.focus()?;
                    self.emit("rove:focus-address", json!([]));
                }
            }
            "rove:select" => { if let Some(id) = id_arg() { self.select(id) } }
            "rove:close" => { if let Some(id) = id_arg() { self.close(id) } }
            "rove:go" => { let text = arg(0).as_str().unwrap_or("").to_string(); self.go(&text, arg(1).as_str())? }
            "rove:home" => self.go(HOME, None)?,
            "rove:reload" => { if let Some(t) = self.front() { t.view.reload()? } }
            // ICoreWebView2 itself: wry has no back/forward/stop of its own
            "rove:back" => { if let Some(w) = front { unsafe { w.GoBack() }.map_err(|e| wry::Error::WebView2Error(e.into()))? } }
            "rove:forward" => { if let Some(w) = front { unsafe { w.GoForward() }.map_err(|e| wry::Error::WebView2Error(e.into()))? } }
            "rove:stop" => { if let Some(w) = front { unsafe { w.Stop() }.map_err(|e| wry::Error::WebView2Error(e.into()))? } }
            "rove:focus-page" => { if let Some(t) = self.front() { t.view.focus()? } }
            _ => {} // not ported yet
        }
        Ok(())
    }
}

fn history(view: &WebView) -> (bool, bool) {
    let w = view.webview();
    let (mut back, mut forward) = (windows_core::BOOL(0), windows_core::BOOL(0));
    // a failed ask leaves the button off, as for a tab with nothing behind it
    unsafe {
        let _ = w.CanGoBack(&mut back);
        let _ = w.CanGoForward(&mut forward);
    }
    (back.as_bool(), forward.as_bool())
}

// rove://ui/ (http://rove.ui/ inside the engine; wry hands the handler rove://ui/ back): files from ui/, and newtab.json
fn serve(ui: &PathBuf, req: &Request<Vec<u8>>, top: bool, private: bool) -> Response<Cow<'static, [u8]>> {
    let not_found = || Response::builder().status(StatusCode::NOT_FOUND).body(Cow::Borrowed(&b""[..])).unwrap();
    if req.uri().scheme_str() != Some("rove") || req.uri().host() != Some("ui") {
        return not_found();
    }
    let path = req.uri().path().trim_start_matches('/');
    if path == "newtab.json" {
        let body = json!({ "engine": ENGINES[0].1, "private": private, "sites": [], "links": [] }).to_string();
        return Response::builder().header(CONTENT_TYPE, "application/json").body(Cow::Owned(body.into_bytes())).unwrap();
    }
    let safe = !path.is_empty() && !path.contains(['\\', ':']) && path.split('/').all(|p| !p.is_empty() && p != "." && p != "..");
    let allowed = top || PAGE_FILES.contains(&path) || path.starts_with("fonts/");
    if !safe || !allowed {
        return not_found();
    }
    let mime = match path.rsplit('.').next() {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("woff2") => "font/woff2",
        Some("json") => "application/json",
        Some("png") => "image/png",
        _ => "application/octet-stream",
    };
    match fs::read(ui.join(path)) {
        Ok(bytes) => Response::builder().header(CONTENT_TYPE, mime).body(Cow::Owned(bytes)).unwrap(),
        Err(_) => not_found(),
    }
}
