// Rove's shortcuts: main.cjs keyAction, for what is ported. Keys come as Windows virtual-key
// codes from WebView2's AcceleratorKeyPressed (a key with Ctrl or Alt, or a function key).

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Action {
    NewTab,
    ReopenClosed,
    CloseTab,
    Step(i32),
    Nth(usize), // 0..7; 8 is the last tab (Ctrl+9)
    FocusAddress,
    SearchAddress,
    FocusPage,
    Reload(bool), // hard
    Back,
    Forward,
    Home,
    Find,
    FindAgain(bool), // forward
    Zoom(i32),       // 0: back to 100%
    Full,
    DevTools,
    Menu,
    TabFinder,
    NewPrivate,
    Print,
    SavePage,
    Star,
    StarAll,
    History,
    Bookmarks,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Mods {
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
}

const TAB: u32 = 0x09;
const PAGE_UP: u32 = 0x21;
const PAGE_DOWN: u32 = 0x22;
const HOME: u32 = 0x24;
const LEFT: u32 = 0x25;
const RIGHT: u32 = 0x27;
const F3: u32 = 0x72;
const F4: u32 = 0x73;
const F5: u32 = 0x74;
const F6: u32 = 0x75;
const F11: u32 = 0x7A;
const F12: u32 = 0x7B;
const PLUS: u32 = 0xBB; // =/+ by Backspace
const MINUS: u32 = 0xBD;
const ADD: u32 = 0x6B; // the number pad's
const SUBTRACT: u32 = 0x6D;

pub fn action(vk: u32, m: Mods, from_bar: bool) -> Option<Action> {
    use Action::*;
    let c = m.ctrl;
    let key = |ch: char| vk == ch as u32; // letters and digits are their capital ASCII
    Some(match () {
        _ if c && !m.shift && key('T') => NewTab,
        _ if c && m.shift && key('T') => ReopenClosed,
        _ if c && m.shift && key('A') => TabFinder,
        _ if c && m.shift && key('N') => NewPrivate,
        _ if m.alt && !c && (key('F') || key('E')) => Menu,
        _ if c && !m.shift && (key('W') || vk == F4) => CloseTab,
        _ if c && vk == TAB => Step(if m.shift { -1 } else { 1 }),
        _ if c && !m.shift && (vk == PAGE_DOWN || vk == PAGE_UP) => Step(if vk == PAGE_DOWN { 1 } else { -1 }),
        _ if c && ('1'..='9').any(key) => Nth(vk as usize - '1' as usize),
        // F6 goes back and forth between the address bar and the page, as in Chrome
        _ if vk == F6 && !c && !m.alt && from_bar => FocusPage,
        _ if (c && key('L')) || (m.alt && key('D')) || vk == F6 => FocusAddress,
        _ if c && !m.shift && (key('K') || key('E')) => SearchAddress,
        _ if (c && key('R')) || vk == F5 => Reload(m.shift || (c && vk == F5)),
        _ if m.alt && vk == LEFT => Back,
        _ if m.alt && vk == RIGHT => Forward,
        _ if m.alt && vk == HOME => Home,
        _ if c && key('F') => Find,
        _ if c && key('D') => if m.shift { StarAll } else { Star },
        _ if c && key('H') => History,
        _ if c && m.shift && key('O') => Bookmarks,
        _ if c && key('P') => Print,
        _ if c && !m.shift && key('S') => SavePage,
        _ if vk == F3 || (c && key('G')) => FindAgain(!m.shift),
        _ if c && (vk == PLUS || vk == ADD) => Zoom(1),
        _ if c && (vk == MINUS || vk == SUBTRACT) => Zoom(-1),
        _ if c && key('0') => Zoom(0),
        _ if vk == F11 => Full,
        _ if vk == F12 || (c && m.shift && key('I')) => DevTools,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::{action, Action::*, Mods};
    const C: Mods = Mods { ctrl: true, shift: false, alt: false };
    const CS: Mods = Mods { ctrl: true, shift: true, alt: false };
    const A: Mods = Mods { ctrl: false, shift: false, alt: true };
    const N: Mods = Mods { ctrl: false, shift: false, alt: false };

    #[test]
    fn chrome_keys() {
        assert_eq!(action('T' as u32, C, false), Some(NewTab));
        assert_eq!(action('T' as u32, CS, false), Some(ReopenClosed));
        assert_eq!(action('W' as u32, C, false), Some(CloseTab));
        assert_eq!(action(0x09, CS, false), Some(Step(-1)));
        assert_eq!(action('1' as u32, C, false), Some(Nth(0)));
        assert_eq!(action('9' as u32, C, false), Some(Nth(8)));
        assert_eq!(action('0' as u32, C, false), Some(Zoom(0)));
        assert_eq!(action('D' as u32, A, false), Some(FocusAddress));
        assert_eq!(action(0x75, N, false), Some(FocusAddress));
        assert_eq!(action(0x75, N, true), Some(FocusPage));
        assert_eq!(action('R' as u32, CS, false), Some(Reload(true)));
        assert_eq!(action(0x74, N, false), Some(Reload(false)));
        assert_eq!(action(0x72, Mods { shift: true, ..N }, false), Some(FindAgain(false)));
        assert_eq!(action('F' as u32, A, true), Some(Menu));
        assert_eq!(action('A' as u32, CS, false), Some(TabFinder));
        assert_eq!(action('N' as u32, CS, false), Some(NewPrivate));
        assert_eq!(action('S' as u32, C, false), Some(SavePage));
        assert_eq!(action('S' as u32, CS, false), None);
        assert_eq!(action('D' as u32, C, false), Some(Star));
        assert_eq!(action('D' as u32, CS, false), Some(StarAll));
        assert_eq!(action('H' as u32, C, false), Some(History));
        assert_eq!(action('O' as u32, CS, false), Some(Bookmarks));
        assert_eq!(action('O' as u32, C, false), None); // a file opened: not here yet
    }

    #[test]
    fn others_pass() {
        // typing and editing keys are the page's (and the address bar's)
        assert_eq!(action('C' as u32, C, false), None);
        assert_eq!(action('V' as u32, C, true), None);
        assert_eq!(action('A' as u32, N, false), None);
        assert_eq!(action('A' as u32, C, true), None); // select all
        assert_eq!(action('W' as u32, CS, false), None); // the whole window: not here yet
    }
}
