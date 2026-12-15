// Risk check: a tab moved to another window keeps its page (no reload, typed text and
// script state kept), as Rove's "탭을 새 창으로" does under Electron.
// cargo run --example move_tab  → prints ok/FAIL lines, exits 0 when all ok
use std::{thread, time::Duration};

use tao::{
    dpi::{LogicalPosition, LogicalSize},
    event::Event,
    event_loop::{ControlFlow, EventLoopBuilder},
    platform::windows::WindowExtWindows,
    window::WindowBuilder,
};
use windows::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Gdi::{CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetPixel, ReleaseDC, SelectObject},
    Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS},
    UI::WindowsAndMessaging::{GetAncestor, GetClientRect, GA_ROOT},
};
use wry::{http::Response, PageLoadEvent, Rect, WebViewBuilder, WebViewExtWindows};

const PAGE: &str = r#"<!doctype html><meta charset="utf-8"><title>move</title>
<style>html { background: #12c48b }</style>
<input id="i"><script>
const n = (+sessionStorage.n || 0) + 1; sessionStorage.n = n; window.loads = n;
</script>"#;

enum Ev { Loaded, Move, Read, Got(String) }

fn main() -> wry::Result<()> {
    let event_loop = EventLoopBuilder::<Ev>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let a = WindowBuilder::new().with_title("A").with_inner_size(LogicalSize::new(640.0, 420.0)).with_position(LogicalPosition::new(60.0, 60.0)).build(&event_loop).unwrap();
    let b = WindowBuilder::new().with_title("B").with_inner_size(LogicalSize::new(640.0, 420.0)).with_position(LogicalPosition::new(740.0, 60.0)).build(&event_loop).unwrap();
    let p = proxy.clone();
    let view = WebViewBuilder::new()
        .with_custom_protocol("spike".into(), |_, _| Response::builder().header("content-type", "text/html").body(PAGE.as_bytes().to_vec().into()).unwrap())
        .with_url("spike://page/")
        .with_on_page_load_handler(move |e, _| { if matches!(e, PageLoadEvent::Finished) { let _ = p.send_event(Ev::Loaded); } })
        .with_bounds(Rect { position: LogicalPosition::new(0.0, 0.0).into(), size: LogicalSize::new(640.0, 420.0).into() })
        .build_as_child(&a)?;

    let mut loaded = 0;
    let mut failed = 0;
    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        let later = |ev: Ev, ms: u64| { let p = proxy.clone(); thread::spawn(move || { thread::sleep(Duration::from_millis(ms)); let _ = p.send_event(ev); }); };
        let Event::UserEvent(ev) = event else { return };
        match ev {
            Ev::Loaded => {
                loaded += 1;
                if loaded == 1 {
                    view.evaluate_script(r#"document.getElementById("i").value = "한글 그대로"; window.mark = 7;"#).unwrap();
                    later(Ev::Move, 500);
                }
            }
            Ev::Move => {
                view.reparent(b.hwnd()).unwrap();
                view.focus().unwrap();
                view.set_bounds(Rect { position: LogicalPosition::new(0.0, 0.0).into(), size: LogicalSize::new(640.0, 420.0).into() }).unwrap();
                later(Ev::Read, 1500);
            }
            Ev::Read => {
                let p = proxy.clone();
                view.evaluate_script_with_callback(r#"JSON.stringify({ loads, mark: window.mark, value: document.getElementById("i").value, focus: document.hasFocus() })"#, move |s| { let _ = p.send_event(Ev::Got(s)); }).unwrap();
            }
            Ev::Got(s) => {
                // the callback gets the JSON of what the script gave, here a string holding JSON
                let v: String = serde_json::from_str(&s).unwrap_or_default();
                let got: serde_json::Value = serde_json::from_str(&v).unwrap_or_default();
                let root = unsafe { GetAncestor(view.hwnd(), GA_ROOT) };
                let mut check = |name: &str, ok: bool, what: String| { if !ok { failed += 1 } println!("{} {name}: {what}", if ok { "ok  " } else { "FAIL" }); };
                check("the page now sits in window B", root == HWND(b.hwnd() as _), format!("{root:?}"));
                check("not loaded again (one load, sessionStorage count 1)", loaded == 1 && got["loads"] == 1, format!("loads {loaded}, {got}"));
                check("typed text and script state kept", got["value"] == "한글 그대로" && got["mark"] == 7, got.to_string());
                check("the page has focus in B", got["focus"] == true, got["focus"].to_string());
                let (in_b, in_a) = (shade(HWND(b.hwnd() as _)), shade(HWND(a.hwnd() as _)));
                check("B paints the page (its green), A no longer does", in_b.is_some_and(green) && !in_a.is_some_and(green), format!("B {in_b:?}, A {in_a:?}"));
                std::process::exit(if failed == 0 { 0 } else { 1 });
            }
        }
    });
}

// #12c48b give or take the compositor's colour handling
fn green((r, g, b): (u8, u8, u8)) -> bool {
    g > 170 && r < 100 && (110..170).contains(&b)
}

// the colour at the middle of a window as it draws itself (PrintWindow, full content)
fn shade(hwnd: HWND) -> Option<(u8, u8, u8)> {
    unsafe {
        let mut r = RECT::default();
        GetClientRect(hwnd, &mut r).ok()?;
        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        let bmp = CreateCompatibleBitmap(screen, r.right, r.bottom);
        let old = SelectObject(dc, bmp.into());
        // PW_CLIENTONLY | PW_RENDERFULLCONTENT
        let drawn = PrintWindow(hwnd, dc, PRINT_WINDOW_FLAGS(1 | 2)).as_bool();
        let c = GetPixel(dc, r.right / 2, r.bottom * 3 / 4).0;
        SelectObject(dc, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(dc);
        ReleaseDC(None, screen);
        drawn.then_some(((c & 0xff) as u8, ((c >> 8) & 0xff) as u8, ((c >> 16) & 0xff) as u8))
    }
}
