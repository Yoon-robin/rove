// Risk check: what Electron Rove's pageHeaders() does, in WebView2. With other sites' cookies
// blocked, a cookie meant for other sites set from another site's frame is kept Partitioned
// (for that page's site alone), and a page's Referrer-Policy that hands its whole address to
// other sites becomes strict-origin-when-cross-origin.
//
// WebView2 has no onHeadersReceived. Referrer-Policy: the DevTools protocol's Fetch domain,
// paused at the response. Set-Cookie: Fetch is never shown it, so Rove reads it from
// WebResourceResponseReceived (after the engine has refused it) and stores it again itself,
// partitioned, with Network.setCookie.
// cargo run --example tracking
#[path = "common/mod.rs"]
mod common;

use std::{
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};

use common::*;
use serde_json::{json, Value};
use tao::{
    dpi::LogicalSize,
    event::Event,
    event_loop::{ControlFlow, EventLoopBuilder},
    window::WindowBuilder,
};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::core::{Interface, BOOL, HSTRING, PWSTR};
use wry::{WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

#[derive(Debug)]
enum Ev { Step(u32), Got(u32, String) }

static PORT: Mutex<u16> = Mutex::new(0);

// 127.0.0.1 and localhost are two sites: the page is one, its frame the other. (Rove has a
// real siteOf, by the public suffix list.)
fn host(url: &str) -> &str {
    url.split("://").nth(1).unwrap_or("").split(['/', ':', '?']).next().unwrap_or("")
}

// A cookie meant for other sites, not yet Partitioned: its parts for Network.setCookie
fn wants_partition(c: &str) -> Option<Value> {
    let parts: Vec<&str> = c.split(';').map(str::trim).collect();
    let has = |k: &str| parts.iter().any(|p| p.eq_ignore_ascii_case(k));
    let attr = |k: &str| parts.iter().find_map(|p| p.split_once('=').filter(|(a, _)| a.trim().eq_ignore_ascii_case(k)).map(|(_, v)| v.trim()));
    if !(attr("samesite").is_some_and(|v| v.eq_ignore_ascii_case("none")) && has("secure") && !has("partitioned")) { return None; }
    let (name, value) = parts[0].split_once('=')?;
    Some(json!({ "name": name, "value": value, "path": attr("path").unwrap_or("/"), "secure": true, "sameSite": "None", "httpOnly": has("httponly") }))
}

// session "": the page; else a frame of another site, a DevTools target of its own
fn cdp(w: &ICoreWebView2, session: &str, method: &str, params: Value, then: impl FnOnce(String) + 'static) {
    let mut then = Some(then);
    let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |hr, json| {
        if let Some(f) = then.take() { f(if hr.is_ok() { json } else { format!("error {hr:?}") }); }
        Ok(())
    }));
    let (m, p) = (HSTRING::from(method), HSTRING::from(params.to_string()));
    unsafe {
        if session.is_empty() { w.CallDevToolsProtocolMethod(&m, &p, &done).unwrap() }
        else { w.cast::<ICoreWebView2_11>().unwrap().CallDevToolsProtocolMethodForSession(&HSTRING::from(session), &m, &p, &done).unwrap() }
    }
}

// pause responses in this target, and attach to its frames of other sites before they run
// (a frame's own document is paused in its parent; what it loads, in its own target)
fn watch(w: &ICoreWebView2, session: &str) {
    cdp(w, session, "Fetch.enable", json!({ "patterns": [{ "urlPattern": "*", "requestStage": "Response" }] }), |_| {});
    cdp(w, session, "Target.setAutoAttach", json!({ "autoAttach": true, "waitForDebuggerOnStart": true, "flatten": true }), |_| {});
}

fn on_cdp(w: &ICoreWebView2, event: &str, f: impl Fn(String, Value) + 'static) {
    let mut token = 0i64;
    unsafe {
        w.GetDevToolsProtocolEventReceiver(&HSTRING::from(event)).unwrap()
            .add_DevToolsProtocolEventReceived(&DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let (mut j, mut sid) = (PWSTR::null(), PWSTR::null());
                args.ParameterObjectAsJson(&mut j)?;
                args.cast::<ICoreWebView2DevToolsProtocolEventReceivedEventArgs2>()?.SessionId(&mut sid)?;
                f(text(sid), serde_json::from_str(&text(j)).unwrap_or_default());
                Ok(())
            })), &mut token).unwrap();
    }
}

fn main() -> wry::Result<()> {
    let port = server(move |path| {
        let port = *PORT.lock().unwrap();
        if path.starts_with("/top") {
            // the frame tells the page what document.referrer it got
            let page = format!("<!doctype html><title>top</title><script>window.ref = null; addEventListener('message', (e) => window.ref = e.data);</script>
                <iframe src='http://localhost:{port}/frame'></iframe>");
            ("200 OK".into(), "Content-Type: text/html\r\nReferrer-Policy: unsafe-url\r\nSet-Cookie: first=1; Path=/\r\n".into(), page)
        } else if path.starts_with("/frame") {
            ("200 OK".into(), "Content-Type: text/html\r\nSet-Cookie: tp=1; SameSite=None; Secure; Path=/\r\nSet-Cookie: plain=1; Path=/\r\n".into(),
             "<!doctype html><script>parent.postMessage(document.referrer, '*')</script>".into())
        } else {
            ("404 Not Found".into(), String::new(), String::new())
        }
    });
    *PORT.lock().unwrap() = port;
    let data = scratch("tracking");
    // Electron Rove adds this switch when other sites' cookies are blocked
    let env = environment(Setup { data: &data, args: "--test-third-party-cookie-phaseout", rove_scheme: false, extensions: false }).unwrap();

    let event_loop = EventLoopBuilder::<Ev>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let window = WindowBuilder::new().with_title("추적 방지 확인").with_inner_size(LogicalSize::new(800.0, 500.0)).build(&event_loop).unwrap();
    let view = WebViewBuilder::new().with_environment(env.clone()).with_url("about:blank").build(&window)?;
    let w = view.webview();

    // Rove's changes, off until phase two
    let on = Arc::new(Mutex::new(false));
    let top: Arc<Mutex<String>> = Default::default(); // the page's own address
    let seen: Arc<Mutex<Vec<String>>> = Default::default(); // Fetch's header names, Set-Cookie or not
    let kept: Arc<Mutex<Vec<String>>> = Default::default(); // cookies Rove stored again, partitioned
    let mut token = 0i64;
    unsafe {
        let t = top.clone();
        w.add_NavigationStarting(&NavigationStartingEventHandler::create(Box::new(move |_, args| {
            if let Some(args) = args { let mut u = PWSTR::null(); args.Uri(&mut u)?; *t.lock().unwrap() = text(u); }
            Ok(())
        })), &mut token).unwrap();

        let (t, o, k, w2) = (top.clone(), on.clone(), kept.clone(), w.clone());
        w.cast::<ICoreWebView2_2>().unwrap().add_WebResourceResponseReceived(&WebResourceResponseReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut uri = PWSTR::null();
            args.Request()?.Uri(&mut uri)?;
            let uri = text(uri);
            let top = t.lock().unwrap().clone();
            if !*o.lock().unwrap() || host(&uri) == host(&top) { return Ok(()) }
            let it = args.Response()?.Headers()?.GetHeaders(&HSTRING::from("Set-Cookie"))?;
            let mut more = BOOL(0);
            it.HasCurrentHeader(&mut more)?;
            while yes(more) {
                let (mut n, mut v) = (PWSTR::null(), PWSTR::null());
                it.GetCurrentHeader(&mut n, &mut v)?;
                let _ = text(n);
                if let Some(mut c) = wants_partition(&text(v)) {
                    c["url"] = json!(uri);
                    c["partitionKey"] = json!({ "topLevelSite": format!("http://{}", host(&top)), "hasCrossSiteAncestor": false });
                    let (k, name) = (k.clone(), c["name"].as_str().unwrap_or("").to_string());
                    cdp(&w2, "", "Network.setCookie", c, move |r| k.lock().unwrap().push(format!("{name} {r}")));
                }
                it.MoveNext(&mut more)?;
            }
            Ok(())
        })), &mut token).unwrap();
    }
    let w2 = w.clone();
    on_cdp(&w, "Target.attachedToTarget", move |_, p| {
        let session = p["sessionId"].as_str().unwrap_or("").to_string();
        watch(&w2, &session);
        cdp(&w2, &session, "Runtime.runIfWaitingForDebugger", json!({}), |_| {});
    });
    let (s, w2) = (seen.clone(), w.clone());
    on_cdp(&w, "Fetch.requestPaused", move |session, p| {
        let id = p["requestId"].clone();
        let mut headers = p["responseHeaders"].as_array().cloned().unwrap_or_default();
        s.lock().unwrap().extend(headers.iter().filter_map(|h| h["name"].as_str().map(str::to_ascii_lowercase)));
        let mut changed = false;
        if p["resourceType"] == "Document" {
            for h in headers.iter_mut().filter(|h| h["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case("referrer-policy"))) {
                let last = h["value"].as_str().unwrap_or("").split(',').map(|s| s.trim().to_ascii_lowercase()).last().unwrap_or_default();
                if last == "unsafe-url" || last == "no-referrer-when-downgrade" { h["value"] = json!("strict-origin-when-cross-origin"); changed = true; }
            }
        }
        if changed { cdp(&w2, &session, "Fetch.continueResponse", json!({ "requestId": id, "responseCode": p["responseStatusCode"], "responseHeaders": headers }), |_| {}) }
        else { cdp(&w2, &session, "Fetch.continueRequest", json!({ "requestId": id }), |_| {}) }
    });

    let page = move |q: &str| format!("http://127.0.0.1:{port}/top?q={q}");
    let mut c = Checks(0);
    let later = move |ev: Ev, ms: u64| { let p = proxy.clone(); thread::spawn(move || { thread::sleep(Duration::from_millis(ms)); let _ = p.send_event(ev); }); };
    let l2 = later.clone();
    let ask = move |n: u32, w: &ICoreWebView2, method: &str, params: Value| { let l = l2.clone(); cdp(w, "", method, params, move |s| l(Ev::Got(n, s), 0)); };
    let cookie = |s: &str, name: &str| -> Option<Value> {
        let v: Value = serde_json::from_str(s).unwrap_or_default();
        v["cookies"].as_array()?.iter().find(|c| c["name"] == name).cloned()
    };
    // phase one, without Rove's changes: what the engine does alone
    view.load_url(&page("words")).unwrap();
    later(Ev::Step(1), 2500);

    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        let Event::UserEvent(ev) = event else { return };
        match ev {
            Ev::Step(1) => view.evaluate_script_with_callback("window.ref", { let l = later.clone(); move |s| l(Ev::Got(1, s), 0) }).unwrap(),
            Ev::Got(1, s) => {
                c.check("engine alone: another site's frame reads the page's whole address", s.contains("/top?q=words"), &s);
                ask(2, &w, "Storage.getCookies", json!({}));
            }
            Ev::Got(2, s) => {
                c.check("engine alone, --test-third-party-cookie-phaseout: the frame's cookie is refused", cookie(&s, "tp").is_none() && cookie(&s, "first").is_some(), cookie(&s, "tp").map_or("no tp cookie".into(), |v| v.to_string()));
                // phase two, with Rove's changes
                *on.lock().unwrap() = true;
                watch(&w, "");
                view.load_url(&page("more")).unwrap();
                later(Ev::Step(3), 2500);
            }
            Ev::Step(3) => view.evaluate_script_with_callback("window.ref", { let l = later.clone(); move |s| l(Ev::Got(3, s), 0) }).unwrap(),
            Ev::Got(3, s) => {
                c.check("Rove: the frame reads the page's site alone", s.contains(&format!("http://127.0.0.1:{port}/")) && !s.contains("?q="), &s);
                let names = seen.lock().unwrap().clone();
                c.check("Fetch is never shown Set-Cookie (so cookies take WebResourceResponseReceived)", names.contains(&"referrer-policy".into()) && !names.contains(&"set-cookie".into()), format!("{names:?}"));
                ask(4, &w, "Storage.getCookies", json!({}));
            }
            Ev::Got(4, s) => {
                let tp = cookie(&s, "tp");
                let key = tp.as_ref().map(|v| v["partitionKey"].to_string()).unwrap_or_default();
                c.check("Rove: the frame's SameSite=None cookie is kept, partitioned for the page's site", key.contains("127.0.0.1"), format!("{} {:?}", tp.map_or("no tp cookie".into(), |v| v.to_string()), kept.lock().unwrap()));
                c.check("the frame's other cookie stays refused", cookie(&s, "plain").is_none(), "");
                c.exit();
            }
            _ => {}
        }
    });
}
