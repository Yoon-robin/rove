// What the risk checks share: a WebView2 environment made here (wry's cannot register a
// scheme or turn extensions on), responses for WebResourceRequested, a local test server,
// and ok/FAIL lines.
#![allow(dead_code)]

use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    path::Path,
    sync::mpsc,
    thread,
};

use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::{
    core::{BOOL, HSTRING, PCWSTR, PWSTR},
    Win32::UI::Shell::SHCreateMemStream,
};

pub struct Setup<'a> {
    pub data: &'a Path,
    pub args: &'a str,
    pub rove_scheme: bool,
    pub extensions: bool,
}

pub fn environment(s: Setup) -> windows::core::Result<ICoreWebView2Environment> {
    let (tx, rx) = mpsc::channel();
    let options = CoreWebView2EnvironmentOptions::default();
    unsafe {
        // WebView2 lives in a single-threaded COM apartment; this thread's, as wry's
        let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_APARTMENTTHREADED);
        options.set_additional_browser_arguments(format!("--mute-audio {}", s.args));
        options.set_are_browser_extensions_enabled(s.extensions);
        if s.rove_scheme {
            // rove://ui/x: a real origin of its own (rove://ui), secure, fetchable by no other origin
            let r = CoreWebView2CustomSchemeRegistration::new("rove".into());
            r.set_has_authority_component(true);
            r.set_treat_as_secure(true);
            options.set_scheme_registrations(vec![Some(r.into())]);
        }
        CreateCoreWebView2EnvironmentWithOptions(
            PCWSTR::null(),
            &HSTRING::from(s.data.as_os_str()),
            &ICoreWebView2EnvironmentOptions::from(options),
            &CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |hr, env| {
                let _ = tx.send(hr.and_then(|_| env.ok_or_else(|| windows::core::Error::from(windows::Win32::Foundation::E_POINTER))));
                Ok(())
            })),
        )?;
    }
    wait_with_pump(rx).map_err(|e| windows::core::Error::new(windows::Win32::Foundation::E_FAIL, e.to_string()))?
}

// A check's own folder in %TEMP%. The engine holds it until this process is gone, so it is
// emptied as the next run starts, not as this one ends.
pub fn scratch(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("rove-rs-{name}"));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

pub fn response(env: &ICoreWebView2Environment, status: i32, mime: &str, body: &[u8]) -> windows::core::Result<ICoreWebView2WebResourceResponse> {
    unsafe {
        let stream = (!body.is_empty()).then(|| SHCreateMemStream(Some(body))).flatten();
        let reason = if status == 200 { "OK" } else { "Not Found" };
        env.CreateWebResourceResponse(stream.as_ref(), status, &HSTRING::from(reason), &HSTRING::from(format!("Content-Type: {mime}")))
    }
}

pub fn text(p: PWSTR) -> String {
    take_pwstr(p)
}
pub fn yes(b: BOOL) -> bool {
    b.as_bool()
}

// A tiny HTTP/1.1 server on 127.0.0.1: route(path) → (status line, extra headers, body)
// A connection each on its own thread: the engine opens sockets ahead and may leave one idle.
pub fn server(route: impl Fn(&str) -> (String, String, String) + Send + Sync + 'static) -> u16 {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let route = std::sync::Arc::new(route);
    thread::spawn(move || {
        for s in l.incoming().flatten() {
            let route = route.clone();
            thread::spawn(move || {
                let mut r = BufReader::new(s.try_clone().unwrap());
                let mut first = String::new();
                if r.read_line(&mut first).unwrap_or(0) == 0 { return; }
                loop { let mut h = String::new(); if r.read_line(&mut h).is_err() || h == "\r\n" || h.is_empty() { break; } }
                let path = first.split(' ').nth(1).unwrap_or("/").to_string();
                let (status, headers, body) = route(&path);
                let mut s = s;
                let _ = write!(s, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n{headers}\r\n{body}", body.len());
            });
        }
    });
    port
}

pub struct Checks(pub u32);
impl Checks {
    pub fn check(&mut self, name: &str, ok: bool, got: impl std::fmt::Display) {
        if !ok { self.0 += 1; }
        println!("{} {name}: {got}", if ok { "ok  " } else { "FAIL" });
    }
    pub fn exit(&self) -> ! {
        std::process::exit(if self.0 == 0 { 0 } else { 1 })
    }
}
