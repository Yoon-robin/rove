// WebView2 itself, where wry has no word for it: Rove's own environment (rove:// a real scheme
// of its own, not wry's http://rove.ui), and rove:// guarded in each view. How the engine
// behaves here was tried first in examples/scheme.rs.
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
};

use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::{
    core::{Interface, BOOL, HSTRING, PCWSTR, PWSTR},
    Win32::UI::Shell::SHCreateMemStream,
};

pub type Env = ICoreWebView2Environment;

const UI: &str = "rove://ui/";
// what a tab may load from ui/: the new tab page and what it uses; the top bar gets all of it
const PAGE_FILES: [&str; 5] = ["newtab.html", "newtab.css", "newtab.js", "robin-ui.css", "icons.svg"];

pub fn environment(data: &Path, args: &str) -> windows::core::Result<Env> {
    let (tx, rx) = mpsc::channel();
    let options = CoreWebView2EnvironmentOptions::default();
    unsafe {
        // WebView2 lives in a single-threaded COM apartment: this thread's, as wry's own
        let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_APARTMENTTHREADED);
        // WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS (the tests' DevTools port) is still read by the engine
        options.set_additional_browser_arguments(args.to_string());
        let scheme = CoreWebView2CustomSchemeRegistration::new("rove".into());
        scheme.set_has_authority_component(true);
        scheme.set_treat_as_secure(true);
        options.set_scheme_registrations(vec![Some(scheme.into())]);
        CreateCoreWebView2EnvironmentWithOptions(
            PCWSTR::null(),
            &HSTRING::from(data.as_os_str()),
            &ICoreWebView2EnvironmentOptions::from(options),
            &CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |hr, env| {
                let _ = tx.send(hr.and_then(|_| env.ok_or_else(|| windows::core::Error::from(windows::Win32::Foundation::E_POINTER))));
                Ok(())
            })),
        )?;
    }
    wait_with_pump(rx).map_err(|e| windows::core::Error::new(windows::Win32::Foundation::E_FAIL, e.to_string()))?
}

pub fn text(p: PWSTR) -> String {
    take_pwstr(p)
}

// What one view may do with rove://. A web page there gets nothing from it: the engine already
// stops its fetch and XHR, but not its iframes and images, so only a rove:// page itself, or
// the rove:// page the host is opening, is served. Only the host opens rove:// pages: a page
// sending itself there, or a server's redirect there, is stopped.
pub struct Guard {
    // the rove:// addresses the host is about to open in this view (each let through once)
    pub allowed: Arc<Mutex<HashSet<String>>>,
}

pub struct Rules {
    pub ui: PathBuf,
    pub top: bool,
    pub newtab: Box<dyn Fn() -> String>,
    // what this view's own new tab page asks for (newtab.js), never loaded
    pub ask: Box<dyn Fn(Ask, String)>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Ask {
    Go,   // go?q=: a search or an address
    Hide, // hide?host=: a site off the tiles
    Show, // show?host=: back on them
}

fn page_ask(uri: &str) -> Option<(Ask, &str)> {
    let rest = uri.strip_prefix(UI)?;
    [(Ask::Go, "go?q="), (Ask::Hide, "hide?host="), (Ask::Show, "show?host=")].into_iter().find_map(|(ask, start)| Some((ask, rest.strip_prefix(start)?)))
}

impl Guard {
    pub fn new(w: &ICoreWebView2, env: &Env, rules: Rules) -> windows::core::Result<Guard> {
        let allowed: Arc<Mutex<HashSet<String>>> = Default::default();
        let opening: Arc<Mutex<Option<String>>> = Default::default();
        let rules = Arc::new(rules);
        let mut token = 0i64;
        unsafe {
            w.cast::<ICoreWebView2_22>()?.AddWebResourceRequestedFilterWithRequestSourceKinds(
                &HSTRING::from("rove://*"),
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
            )?;
            let (env, opened, r) = (env.clone(), opening.clone(), rules.clone());
            w.add_WebResourceRequested(&WebResourceRequestedEventHandler::create(Box::new(move |sender, args| {
                let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
                let mut uri = PWSTR::null();
                args.Request()?.Uri(&mut uri)?;
                let uri = text(uri);
                let mut src = PWSTR::null();
                sender.Source(&mut src)?;
                let mine = text(src).starts_with(UI) || opened.lock().unwrap().take_if(|o| *o == uri).is_some();
                let (status, mime, body) = if mine { serve(&r, &uri) } else { (403, "text/plain", Vec::new()) };
                args.SetResponse(&response(&env, status, mime, body)?)?;
                Ok(())
            })), &mut token)?;
            let (ok, r) = (allowed.clone(), rules.clone());
            w.add_NavigationStarting(&NavigationStartingEventHandler::create(Box::new(move |sender, args| {
                let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
                let mut uri = PWSTR::null();
                args.Uri(&mut uri)?;
                let uri = text(uri);
                let mut redirected = BOOL(0);
                args.IsRedirected(&mut redirected)?;
                let redirected = redirected.as_bool();
                // the top bar is index.html, and never anything else
                if !uri.starts_with("rove:") {
                    // the top bar is index.html, and never anything else
                    return if r.top { args.SetCancel(true) } else { Ok(()) };
                }
                if let Some((ask, words)) = page_ask(&uri).filter(|_| !r.top) {
                    let mut src = PWSTR::null();
                    sender.Source(&mut src)?;
                    if !redirected && text(src).starts_with("rove://ui/newtab.html") {
                        if let Some(words) = crate::address::decode(words) { (r.ask)(ask, words) }
                    }
                    return args.SetCancel(true);
                }
                if !redirected && ok.lock().unwrap().remove(&uri) {
                    *opening.lock().unwrap() = Some(uri);
                    return Ok(());
                }
                args.SetCancel(true)
            })), &mut token)?;
        }
        Ok(Guard { allowed })
    }

    // the host is opening this address in the view
    pub fn open(&self, url: &str) {
        if url.starts_with("rove:") {
            self.allowed.lock().unwrap().insert(url.to_string());
        }
    }
}

fn response(env: &Env, status: i32, mime: &str, body: Vec<u8>) -> windows::core::Result<ICoreWebView2WebResourceResponse> {
    unsafe {
        let stream = (!body.is_empty()).then(|| SHCreateMemStream(Some(&body))).flatten();
        let reason = match status { 200 => "OK", 403 => "Forbidden", _ => "Not Found" };
        env.CreateWebResourceResponse(stream.as_ref(), status, &HSTRING::from(reason), &HSTRING::from(format!("Content-Type: {mime}")))
    }
}

// rove://ui/x: files from ui/ (a tab: the new tab page's only), and newtab.json
fn serve(r: &Rules, uri: &str) -> (i32, &'static str, Vec<u8>) {
    let not_found = (404, "text/plain", Vec::new());
    let Some(path) = uri.strip_prefix(UI) else { return not_found };
    let path = path.split(['?', '#']).next().unwrap_or("");
    if path == "newtab.json" {
        return (200, "application/json", (r.newtab)().into_bytes());
    }
    let safe = !path.is_empty() && !path.contains(['\\', ':', '%']) && path.split('/').all(|p| !p.is_empty() && p != "." && p != "..");
    let allowed = r.top || PAGE_FILES.contains(&path) || path.starts_with("fonts/");
    if !safe || !allowed {
        return not_found;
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
    match fs::read(r.ui.join(path)) {
        Ok(bytes) => (200, mime, bytes),
        Err(_) => not_found,
    }
}

#[cfg(test)]
mod tests {
    use super::{page_ask, Ask};

    #[test]
    fn what_the_new_tab_page_asks() {
        assert_eq!(page_ask("rove://ui/go?q=a%20b"), Some((Ask::Go, "a%20b")));
        assert_eq!(page_ask("rove://ui/hide?host=a.test"), Some((Ask::Hide, "a.test")));
        assert_eq!(page_ask("rove://ui/show?host=a.test"), Some((Ask::Show, "a.test")));
        assert_eq!(page_ask("rove://ui/newtab.html"), None);
        assert_eq!(page_ask("https://a.test/go?q=x"), None);
    }
}
