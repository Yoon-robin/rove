// Risk check: sharing a tab. Electron Rove shows its own picker (its other tabs, with their
// sound; screens; windows) and hands the chosen one to the site. WebView2 asks with
// ScreenCaptureStarting, which can only let it go or stop it (no source to give), and then
// shows its own picker, which has windows and screens only: no tab (Chrome's tab list is
// Chrome's tab strip, which WebView2 has not). SHOT=1 lets the request go, to see that picker
// (it shows the other windows on the screen: look, don't keep a picture).
// Checked here: Rove hears the request and can stop it before any picker. Not checked: a
// window picked there reaching the site. --auto-select-desktop-capture-source, which would
// pick it with no one at the picker, leaves the asking page hung in this WebView2.
// cargo run --example screen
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
    dpi::{LogicalPosition, LogicalSize},
    event::Event,
    event_loop::{ControlFlow, EventLoopBuilder},
    window::WindowBuilder,
};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::core::{Interface, HSTRING};
use wry::{Rect, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

#[derive(Debug)]
enum Ev { Step(u32), Got(u32, String) }

const ASK: &str = r#"Promise.race([new Promise((r) => setTimeout(() => r({ timeout: 1 }), 8000)), navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })]).then((s) => {
  if (s.timeout) return "no answer in 8 s";
  const v = s.getVideoTracks()[0];
  const out = { surface: v.getSettings().displaySurface, label: v.label, audio: s.getAudioTracks().length };
  s.getTracks().forEach((t) => t.stop());
  return JSON.stringify(out);
}, (e) => "refused: " + e.name)"#;

fn main() -> wry::Result<()> {
    let shot = std::env::var("SHOT").is_ok();
    let port = server(|path| ("200 OK".into(), "Content-Type: text/html\r\n".into(), format!("<!doctype html><title>{path}</title><body style='background:#12c48b'>{path}")));
    let data = scratch("screen");
    let env = environment(Setup { data: &data, args: "", rove_scheme: false, extensions: false }).unwrap();

    let event_loop = EventLoopBuilder::<Ev>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let window = WindowBuilder::new().with_title("화면 공유 확인").with_inner_size(LogicalSize::new(900.0, 500.0)).build(&event_loop).unwrap();
    let rect = |x: f64| Rect { position: LogicalPosition::new(x, 0.0).into(), size: LogicalSize::new(450.0, 500.0).into() };
    let asker = WebViewBuilder::new().with_environment(env.clone()).with_url(format!("http://127.0.0.1:{port}/asker")).with_bounds(rect(0.0)).build_as_child(&window)?;
    // another Rove tab, which the engine's picker does not offer
    let other = WebViewBuilder::new().with_environment(env.clone()).with_url(format!("http://127.0.0.1:{port}/other-tab")).with_bounds(rect(450.0)).build_as_child(&window)?;
    let _ = &other;

    // Rove's say, per request: let it go, or stop it
    let heard: Arc<Mutex<u32>> = Default::default();
    let stop = Arc::new(Mutex::new(!shot));
    let mut token = 0i64;
    unsafe {
        let (h, s) = (heard.clone(), stop.clone());
        asker.webview().cast::<ICoreWebView2_27>().unwrap().add_ScreenCaptureStarting(&ScreenCaptureStartingEventHandler::create(Box::new(move |_, args| {
            *h.lock().unwrap() += 1;
            if let Some(args) = args { args.SetCancel(*s.lock().unwrap())?; }
            Ok(())
        })), &mut token).unwrap();
    }

    let w = asker.webview();
    let mut c = Checks(0);
    let later = move |ev: Ev, ms: u64| { let p = proxy.clone(); thread::spawn(move || { thread::sleep(Duration::from_millis(ms)); let _ = p.send_event(ev); }); };
    // as from a click: getDisplayMedia wants one
    let l2 = later.clone();
    let ask = move |n: u32, w: &ICoreWebView2| {
        let l = l2.clone();
        let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |_, json| {
            let v: Value = serde_json::from_str(&json).unwrap_or_default();
            l(Ev::Got(n, v["result"]["value"].as_str().unwrap_or(&json).to_string()), 0);
            Ok(())
        }));
        let p = json!({ "expression": ASK, "userGesture": true, "awaitPromise": true }).to_string();
        unsafe { w.CallDevToolsProtocolMethod(&HSTRING::from("Runtime.evaluate"), &HSTRING::from(p), &done).unwrap() };
    };
    later(Ev::Step(1), 2500);

    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        let Event::UserEvent(ev) = event else { return };
        match ev {
            Ev::Step(1) => { ask(1, &w); if shot { println!("picker up: look, then close the window"); } }
            Ev::Got(1, s) => {
                let n = *heard.lock().unwrap();
                c.check("Rove hears the site ask (ScreenCaptureStarting)", n == 1, n);
                c.check("Rove stops it before any picker", s.starts_with("refused"), &s);
                c.exit();
            }
            _ => {}
        }
    });
}
