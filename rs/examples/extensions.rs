// Risk check: Chrome extensions in WebView2. An unpacked MV3 extension written here (none from
// the Web Store: that is someone else's code): its content script runs in a web page and talks
// to its service worker, Rove can open its popup page in a view of its own (WebView2 has no
// toolbar), and what chrome.* it gets. Electron Rove's electron-chrome-extensions fills in
// chrome.tabs and the like; here, whatever WebView2 gives is all there is.
// cargo run --example extensions
#[path = "common/mod.rs"]
mod common;

use std::{sync::mpsc, thread, time::Duration};

use common::*;
use serde_json::Value;
use tao::{
    dpi::{LogicalPosition, LogicalSize},
    event::Event,
    event_loop::{ControlFlow, EventLoopBuilder},
    window::WindowBuilder,
};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::core::{Interface, HSTRING, PWSTR};
use wry::{Rect, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

#[derive(Debug)]
enum Ev { Step(u32), Got(u32, String) }

const MANIFEST: &str = r#"{
  "manifest_version": 3, "name": "rove-check", "version": "1",
  "permissions": ["storage", "tabs", "declarativeNetRequest"],
  "declarative_net_request": { "rule_resources": [{ "id": "r", "enabled": true, "path": "rules.json" }] },
  "background": { "service_worker": "bg.js" },
  "action": { "default_popup": "popup.html" },
  "content_scripts": [{ "matches": ["<all_urls>"], "js": ["c.js"], "run_at": "document_end" }]
}"#;
// what ad blockers (uBlock Origin Lite) are made of
const RULES: &str = r#"[{ "id": 1, "priority": 1, "action": { "type": "block" }, "condition": { "urlFilter": "/ad.js", "resourceTypes": ["script"] } }]"#;
// the service worker answers with what of chrome.* it has, and what chrome.tabs.query gives
const BG: &str = r#"
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  const out = { apis: Object.keys(chrome).sort(), from: sender.tab ? "tab " + sender.tab.id : "no sender.tab" };
  // and then asks for a new tab, as an extension's "open the options" or "open this link" would
  const done = () => chrome.storage.local.set({ seen: 1 }).then(() => reply(out), (e) => { out.storage = String(e); reply(out); })
    .then(() => chrome.tabs.create({ url: new URL("/opened", sender.tab.url).href }));
  if (!chrome.tabs?.query) { out.tabs = "no chrome.tabs.query"; done(); return true; }
  chrome.tabs.query({}).then((t) => { out.tabs = t.length + " tabs: " + t.map((x) => x.url).join(" "); done(); }, (e) => { out.tabs = "failed: " + e; done(); });
  return true;
});"#;
const C: &str = r#"
document.documentElement.dataset.ext = "ran";
chrome.runtime.sendMessage({ hi: 1 }).then((r) => document.documentElement.dataset.bg = JSON.stringify(r), (e) => document.documentElement.dataset.bg = "failed: " + e);"#;
const POPUP: &str = r#"<!doctype html><title>popup</title><script src="p.js"></script>"#;
const P: &str = r#"chrome.storage.local.get("seen").then((v) => document.title = "popup " + JSON.stringify(v), (e) => document.title = "popup failed " + e);"#;

fn main() -> wry::Result<()> {
    let port = server(|path| match path {
        "/ad.js" => ("200 OK".into(), "Content-Type: text/javascript\r\n".into(), "window.ad = 1".into()),
        "/ok.js" => ("200 OK".into(), "Content-Type: text/javascript\r\n".into(), "window.ok = 1".into()),
        _ => ("200 OK".into(), "Content-Type: text/html\r\n".into(), "<!doctype html><title>web</title><script src='/ad.js'></script><script src='/ok.js'></script><body>page".into()),
    });
    let root = scratch("extensions");
    let ext = root.join("ext");
    std::fs::create_dir_all(&ext).unwrap();
    for (f, s) in [("manifest.json", MANIFEST), ("bg.js", BG), ("c.js", C), ("popup.html", POPUP), ("p.js", P), ("rules.json", RULES)] { std::fs::write(ext.join(f), s).unwrap(); }
    let env = environment(Setup { data: &root.join("data"), args: "", rove_scheme: false, extensions: true }).unwrap();

    let event_loop = EventLoopBuilder::<Ev>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let window = WindowBuilder::new().with_title("확장 확인").with_inner_size(LogicalSize::new(900.0, 600.0)).build(&event_loop).unwrap();
    let rect = |x: f64, w: f64| Rect { position: LogicalPosition::new(x, 0.0).into(), size: LogicalSize::new(w, 600.0).into() };
    // where an extension's new tab turns up, if anywhere
    let asked: std::sync::Arc<std::sync::Mutex<Vec<String>>> = Default::default();
    let view = |r| { let a = asked.clone(); WebViewBuilder::new().with_environment(env.clone()).with_url("about:blank").with_bounds(r)
        .with_new_window_req_handler(move |u, _| { a.lock().unwrap().push(u); wry::NewWindowResponse::Deny }).build_as_child(&window) };
    let tab = view(rect(0.0, 600.0))?;
    let popup = view(rect(600.0, 300.0))?;

    let mut c = Checks(0);
    // added to the profile (every view of it), from a folder
    let (tx, rx) = mpsc::channel();
    unsafe {
        let profile = tab.webview().cast::<ICoreWebView2_13>().unwrap().Profile().unwrap().cast::<ICoreWebView2Profile7>().unwrap();
        profile.AddBrowserExtension(&HSTRING::from(ext.as_os_str()), &ProfileAddBrowserExtensionCompletedHandler::create(Box::new(move |hr, e| {
            let id = e.map(|e| { let mut p = PWSTR::null(); let _ = e.Id(&mut p); text(p) });
            let _ = tx.send(hr.map(|_| id.unwrap_or_default()));
            Ok(())
        }))).unwrap();
    }
    let id = wait_with_pump(rx).unwrap();
    c.check("an unpacked MV3 extension is added to the profile", id.as_ref().is_ok_and(|i| i.len() == 32), format!("{id:?}"));
    let id = id.unwrap_or_default();

    tab.load_url(&format!("http://127.0.0.1:{port}/")).unwrap();
    let later = move |ev: Ev, ms: u64| { let p = proxy.clone(); thread::spawn(move || { thread::sleep(Duration::from_millis(ms)); let _ = p.send_event(ev); }); };
    later(Ev::Step(1), 3000);

    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        let Event::UserEvent(ev) = event else { return };
        let l = later.clone();
        match ev {
            Ev::Step(1) => tab.evaluate_script_with_callback("JSON.stringify({ ...document.documentElement.dataset, ad: window.ad, ok: window.ok })", move |s| l(Ev::Got(1, s), 0)).unwrap(),
            Ev::Got(1, s) => {
                let d: Value = serde_json::from_str(&serde_json::from_str::<String>(&s).unwrap_or_default()).unwrap_or_default();
                c.check("its content script runs in a web page", d["ext"] == "ran", &d["ext"]);
                c.check("its declarativeNetRequest rule blocks a script, the other loads", d["ad"].is_null() && d["ok"] == 1, format!("ad {} ok {}", d["ad"], d["ok"]));
                let bg: Value = serde_json::from_str(d["bg"].as_str().unwrap_or("")).unwrap_or_default();
                c.check("the content script and the service worker talk", bg["apis"].is_array(), d["bg"].as_str().unwrap_or("none").chars().take(300).collect::<String>());
                println!("info chrome.* in the service worker: {}", bg["apis"]);
                println!("info chrome.tabs.query: {} | sender: {}", bg["tabs"], bg["from"]);
                // as the toolbar button would: after the service worker stored something
                popup.load_url(&format!("chrome-extension://{id}/popup.html")).unwrap();
                l(Ev::Step(2), 1500);
            }
            Ev::Step(2) => popup.evaluate_script_with_callback("location.href + ' | ' + document.title", move |s| l(Ev::Got(2, s), 0)).unwrap(),
            Ev::Got(2, s) => {
                c.check("Rove opens the extension's popup page in a view of its own, with its storage", s.contains("popup.html | popup {\\\"seen\\\":1}"), &s);
                // a new tab chrome.tabs.create asks for: Rove has to hear of it to show it
                let asked = asked.lock().unwrap().clone();
                c.check("chrome.tabs.create reaches Rove", asked.iter().any(|u| u.ends_with("/opened")), format!("{asked:?}"));
                c.exit();
            }
            _ => {}
        }
    });
}
