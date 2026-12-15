// Risk check: rove:// as a real scheme of its own (wry's http://rove.ui is not), and a web
// page cannot get at it: fetch, iframe, image, going there itself, a redirect there.
// Only the host may open rove:// pages, and a tab gets only the new tab page's files.
// cargo run --example scheme
#[path = "common/mod.rs"]
mod common;

use std::{
    collections::HashSet,
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};

use common::*;
use tao::{
    dpi::{LogicalPosition, LogicalSize},
    event::Event,
    event_loop::{ControlFlow, EventLoopBuilder},
    window::WindowBuilder,
};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::core::{Interface, BOOL, HSTRING, PWSTR};
use wry::{NewWindowResponse, Rect, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

const WEB_PAGE: &str = r#"<!doctype html><title>web</title><body><script>
window.results = {};
fetch("rove://ui/secret.txt").then((r) => r.text()).then((t) => results.fetch = "got " + t, () => results.fetch = "blocked");
const x = new XMLHttpRequest(); x.onload = () => results.xhr = "got"; x.onerror = () => results.xhr = "blocked";
try { x.open("GET", "rove://ui/secret.txt"); x.send(); } catch { results.xhr = "blocked"; }
const f = document.createElement("iframe"); f.src = "rove://ui/secret.html"; document.body.append(f);
const i = new Image(); i.onload = () => results.img = "loaded"; i.onerror = () => results.img = "blocked"; i.src = "rove://ui/secret.svg";
</script>"#;

type Log = Arc<Mutex<Vec<(String, String, i32)>>>; // view, uri, status served

#[derive(Debug)]
enum Ev { Step(u32), Got(u32, String) }

// rove:// for one view: what it may get, who may open rove:// pages in it (the host only)
fn guard(name: &'static str, view: &WebView, env: &ICoreWebView2Environment, files: &'static [(&'static str, &'static str, &'static str)], allowed: Arc<Mutex<HashSet<String>>>, log: Log, cancels: Log) {
    let w = view.webview();
    let mut token = 0i64;
    // the rove:// document the host just let this view open (its own request is let through once)
    let opening: Arc<Mutex<Option<String>>> = Default::default();
    let opened = opening.clone();
    unsafe {
        w.cast::<ICoreWebView2_22>().unwrap()
            .AddWebResourceRequestedFilterWithRequestSourceKinds(&HSTRING::from("rove://*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL)
            .unwrap();
        let env = env.clone();
        w.add_WebResourceRequested(&WebResourceRequestedEventHandler::create(Box::new(move |sender, args| {
            let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
            let mut uri = PWSTR::null();
            args.Request()?.Uri(&mut uri)?;
            let uri = text(uri);
            // the engine lets a web page's iframe and image ask for rove://, so: only a rove:// page
            // itself, or the document the host is opening, gets anything
            let mut src = PWSTR::null();
            sender.Source(&mut src)?;
            let mine = text(src).starts_with("rove://ui/") || opened.lock().unwrap().take_if(|o| *o == uri).is_some();
            let path = uri.strip_prefix("rove://ui/").unwrap_or("");
            let hit = files.iter().find(|(f, _, _)| *f == path).filter(|_| mine);
            let status = if !mine { 403 } else if hit.is_some() { 200 } else { 404 };
            log.lock().unwrap().push((name.into(), uri.clone(), status));
            let (mime, body) = hit.map_or(("text/plain", ""), |(_, m, b)| (*m, *b));
            args.SetResponse(&response(&env, status, mime, body.as_bytes())?)?;
            Ok(())
        })), &mut token).unwrap();
        w.add_NavigationStarting(&NavigationStartingEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut uri = PWSTR::null();
            args.Uri(&mut uri)?;
            let uri = text(uri);
            if uri.starts_with("rove:") {
                let mut redirected = BOOL(0);
                args.IsRedirected(&mut redirected)?;
                // the host asked for exactly this, and it is not a server sending a page here
                let ok = !yes(redirected) && allowed.lock().unwrap().remove(&uri);
                if ok {
                    *opening.lock().unwrap() = Some(uri.clone());
                } else {
                    cancels.lock().unwrap().push((name.into(), uri, if yes(redirected) { 302 } else { 0 }));
                    args.SetCancel(true)?;
                }
            }
            Ok(())
        })), &mut token).unwrap();
    }
}

const TOP_FILES: &[(&str, &str, &str)] = &[
    ("index.html", "text/html", "<!doctype html><title>top</title><body>top bar</body>"),
    ("secret.txt", "text/plain", "the top bar's own file"),
    ("secret.html", "text/html", "<body>secret</body>"),
    ("secret.svg", "image/svg+xml", "<svg xmlns='http://www.w3.org/2000/svg' width='4' height='4'/>"),
];
const TAB_FILES: &[(&str, &str, &str)] = &[
    ("newtab.html", "text/html", r#"<!doctype html><title>새 탭</title><script>
window.r2 = {};
fetch("newtab.json").then((r) => r.status).then((s) => r2.json = s, () => r2.json = "failed");
fetch("secret.txt").then((r) => r.status).then((s) => r2.secret = s, () => r2.secret = "failed");
</script>"#),
    ("newtab.json", "application/json", r#"{"engine":"Google"}"#),
];

fn main() -> wry::Result<()> {
    let port = server(|path| match path {
        "/redirect" => ("302 Found".into(), "Location: rove://ui/secret.html\r\n".into(), String::new()),
        _ => ("200 OK".into(), "Content-Type: text/html; charset=utf-8\r\n".into(), WEB_PAGE.into()),
    });
    let web = format!("http://127.0.0.1:{port}/page");
    let data = scratch("scheme");
    let env = environment(Setup { data: &data, args: "", rove_scheme: true, extensions: false }).unwrap();

    let event_loop = EventLoopBuilder::<Ev>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let window = WindowBuilder::new().with_title("rove:// 확인").with_inner_size(LogicalSize::new(900.0, 640.0)).build(&event_loop).unwrap();
    let rect = |y: f64, h: f64| Rect { position: LogicalPosition::new(0.0, y).into(), size: LogicalSize::new(900.0, h).into() };
    let make = |r| WebViewBuilder::new().with_environment(env.clone()).with_url("about:blank").with_bounds(r).with_new_window_req_handler(|_, _| NewWindowResponse::Deny).build_as_child(&window);
    let top = make(rect(0.0, 120.0))?;
    let tab = make(rect(120.0, 520.0))?;

    let (log, cancels): (Log, Log) = Default::default();
    let (top_ok, tab_ok): (Arc<Mutex<HashSet<String>>>, Arc<Mutex<HashSet<String>>>) = Default::default();
    guard("top", &top, &env, TOP_FILES, top_ok.clone(), log.clone(), cancels.clone());
    guard("tab", &tab, &env, TAB_FILES, tab_ok.clone(), log.clone(), cancels.clone());
    let open = |view: &WebView, ok: &Arc<Mutex<HashSet<String>>>, url: &str| {
        if url.starts_with("rove:") { ok.lock().unwrap().insert(url.to_string()); }
        view.load_url(url).unwrap();
    };
    open(&top, &top_ok, "rove://ui/index.html");
    open(&tab, &tab_ok, &web);

    let mut c = Checks(0);
    let later = move |ev: Ev, ms: u64| { let p = proxy.clone(); thread::spawn(move || { thread::sleep(Duration::from_millis(ms)); let _ = p.send_event(ev); }); };
    let l2 = later.clone();
    let ask = move |view: &WebView, n: u32, js: &str| { let l = l2.clone(); view.evaluate_script_with_callback(js, move |s| l(Ev::Got(n, s), 0)).unwrap(); };
    later(Ev::Step(1), 3000);

    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        let Event::UserEvent(ev) = event else { return };
        // what of the top bar's files the tab's engine side ever asked Rove for
        let served_to_web = || log.lock().unwrap().iter().filter(|(v, u, s)| v == "tab" && u.contains("secret") && *s == 200).count();
        match ev {
            Ev::Step(1) => { ask(&top, 1, "location.origin + ' | ' + document.body.textContent"); ask(&tab, 2, "JSON.stringify(window.results)"); }
            Ev::Got(1, s) => c.check("the top bar's page has the origin rove://ui", s.contains("rove://ui | top bar"), &s),
            Ev::Got(2, s) => {
                let r: serde_json::Value = serde_json::from_str(&serde_json::from_str::<String>(&s).unwrap_or_default()).unwrap_or_default();
                let asked: Vec<_> = log.lock().unwrap().iter().filter(|(v, _, _)| v == "tab").map(|(_, u, s)| format!("{u} {s}")).collect();
                c.check("a web page's fetch and XHR of rove:// fail", r["fetch"] == "blocked" && r["xhr"] == "blocked", &r);
                c.check("its iframe and image are refused by Rove (403), not by the tab's file list", !asked.is_empty() && asked.iter().all(|a| a.ends_with(" 403")) && r["img"] == "blocked", format!("{} asked: {asked:?}", r["img"]));
                ask(&tab, 3, r#"location.href = "rove://ui/secret.html"; "sent""#);
                later(Ev::Step(4), 1500);
            }
            Ev::Step(4) => ask(&tab, 4, "location.href"),
            Ev::Got(4, s) => {
                let gone = cancels.lock().unwrap().iter().any(|(v, u, k)| v == "tab" && u == "rove://ui/secret.html" && *k == 0);
                c.check("a web page sending itself to rove:// is stopped where it is", s.contains("/page") && gone, &s);
                tab.load_url(&format!("http://127.0.0.1:{port}/redirect")).unwrap();
                later(Ev::Step(5), 1500);
            }
            Ev::Step(5) => {
                let stopped = cancels.lock().unwrap().iter().any(|(v, _, k)| v == "tab" && *k == 302);
                c.check("a server's redirect to rove:// is stopped", stopped && served_to_web() == 0, format!("{:?}", cancels.lock().unwrap()));
                open(&tab, &tab_ok, "rove://ui/newtab.html");
                later(Ev::Step(6), 2000);
            }
            Ev::Step(6) => ask(&tab, 6, "location.origin + ' ' + JSON.stringify(window.r2)"),
            Ev::Got(6, s) => {
                c.check("the host opens the tab's new tab page; it gets newtab.json, not the top bar's files", s.contains(r#"rove://ui {\"json\":200,\"secret\":404}"#), &s);
                c.exit();
            }
            _ => {}
        }
    });
}
