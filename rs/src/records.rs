// What Rove keeps of where one has been: history, bookmarks and their sites' icons (main.cjs's
// history.json, bookmarks.json, icons.json, the same shapes), and what is drawn from them: the
// drawers' lists, the suggestions under the address bar, the new tab page's tiles. No window here:
// open tabs and the time are handed in.
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    time::{Duration, Instant, SystemTime},
};

use serde_json::{json, Value};

use crate::{address, store::Store};

const HISTORY_MAX: usize = 5000;
const DRAWN_MAX: usize = 400; // lines in the history drawer
const SAME_VISIT: u64 = 30 * 60 * 1000; // the same page again within this is one line
const ICON_MAX: usize = 20_000;
const TITLE_MAX: usize = 300;
const TILES: usize = 8;
const ROWS: usize = 8; // under the address bar, the typed text's own row too
// history and icons wait this long, so a burst of pages (or a title that keeps changing) is one write
const SAVE_AFTER: Duration = Duration::from_millis(800);

pub struct Page {
    pub url: String,
    pub title: String,
    pub at: u64, // ms since 1970
}

impl Page {
    fn new(url: &str, title: &str, at: u64) -> Page {
        Page { url: url.into(), title: if title.is_empty() { url } else { title }.into(), at }
    }
    // q in lower case
    fn matches(&self, q: &str) -> bool {
        matches(&self.url, &self.title, q)
    }
}

fn matches(url: &str, title: &str, q: &str) -> bool {
    format!("{url} {title}").to_lowercase().contains(q)
}

type Icons = BTreeMap<String, String>; // host → data:

trait Keep: Default {
    fn read(v: &Value) -> Self;
    fn json(&self) -> Value;
}
impl Keep for Vec<Page> {
    fn read(v: &Value) -> Self {
        let page = |p: &Value| Some(Page::new(p["url"].as_str()?, p["title"].as_str().unwrap_or(""), p["at"].as_u64().unwrap_or(0)));
        v.as_array().map(|a| a.iter().filter_map(page).collect()).unwrap_or_default()
    }
    fn json(&self) -> Value {
        self.iter().map(|p| json!({ "url": p.url, "title": p.title, "at": p.at })).collect()
    }
}
impl Keep for Icons {
    fn read(v: &Value) -> Self {
        v.as_object().map(|m| m.iter().filter_map(|(h, i)| Some((h.clone(), i.as_str()?.to_string()))).collect()).unwrap_or_default()
    }
    fn json(&self) -> Value {
        json!(self)
    }
}

// One file. A private window is a Rove of its own, so the file may have changed under this one:
// it is read again when it has, or a bookmark put in there would be lost to the next save here.
struct Kept<T> {
    name: &'static str,
    value: T,
    seen: Option<SystemTime>,
    unsaved: bool,
}

impl<T: Keep> Kept<T> {
    fn new(name: &'static str) -> Kept<T> {
        Kept { name, value: T::default(), seen: None, unsaved: false }
    }
    fn fresh(&mut self, store: &Store) -> &mut T {
        let now = store.changed(self.name);
        if !self.unsaved && now != self.seen {
            self.value = T::read(&store.load(self.name));
            self.seen = now;
        }
        &mut self.value
    }
    fn save(&mut self, store: &Store) {
        store.save(self.name, &self.value.json());
        self.seen = store.changed(self.name);
        self.unsaved = false;
    }
}

// a tab open in this window, for the suggestions
pub struct OpenTab<'a> {
    pub id: u32,
    pub url: &'a str,
    pub title: &'a str,
    pub icon: Option<&'a str>,
}

pub struct Records {
    store: Store,
    history: Kept<Vec<Page>>,   // newest last
    bookmarks: Kept<Vec<Page>>, // newest last
    icons: Kept<Icons>,
    due: Option<Instant>,
}

impl Records {
    pub fn new(store: Store) -> Records {
        Records { store, history: Kept::new("history.json"), bookmarks: Kept::new("bookmarks.json"), icons: Kept::new("icons.json"), due: None }
    }

    // when what waits is to be written (flush), if anything waits
    pub fn due(&self) -> Option<Instant> {
        self.due
    }
    pub fn flush(&mut self) {
        self.due = None;
        if self.history.unsaved {
            self.history.save(&self.store);
        }
        if self.icons.unsaved {
            self.icons.save(&self.store);
        }
    }
    fn save_later(&mut self) {
        self.due.get_or_insert_with(|| Instant::now() + SAVE_AFTER);
    }

    // ---- history

    // a page come to; its title follows (rename_last)
    pub fn visit(&mut self, url: &str, now: u64) {
        if !address::webby(url) {
            return;
        }
        let history = self.history.fresh(&self.store);
        match history.last_mut() {
            Some(last) if last.url == url && now.saturating_sub(last.at) < SAME_VISIT => last.at = now,
            _ => history.push(Page::new(url, "", now)),
        }
        let over = history.len().saturating_sub(HISTORY_MAX);
        history.drain(..over);
        self.history.unsaved = true;
        self.save_later();
        if over > 0 {
            self.prune_icons();
        }
    }

    // the title of the page last come to, if it is still that one
    pub fn rename_last(&mut self, url: &str, title: &str) {
        let Some(last) = self.history.fresh(&self.store).last_mut() else { return };
        if last.url != url || title.is_empty() || last.title == title {
            return;
        }
        last.title = title.into();
        self.history.unsaved = true;
        self.save_later();
    }

    pub fn forget(&mut self, url: &str) {
        self.history.fresh(&self.store).retain(|p| p.url != url);
        self.history.save(&self.store);
        self.prune_icons();
    }

    // everything, on disk too, now
    pub fn forget_all(&mut self) {
        self.history.fresh(&self.store).clear();
        self.history.save(&self.store);
        self.prune_icons();
        self.flush();
    }

    // the history drawer: newest first
    pub fn history(&mut self, q: &str) -> Value {
        let icons = self.icons.fresh(&self.store);
        list(self.history.fresh(&self.store), icons, q, DRAWN_MAX)
    }

    // ---- bookmarks

    pub fn is_starred(&mut self, url: &str) -> bool {
        self.bookmarks.fresh(&self.store).iter().any(|b| b.url == url)
    }

    // on, or off again
    pub fn star(&mut self, url: &str, title: &str, now: u64) {
        if !address::webby(url) {
            return;
        }
        if self.is_starred(url) {
            return self.unstar(url);
        }
        self.bookmarks.value.push(Page::new(url, title, now));
        self.bookmarks.save(&self.store);
    }

    // every tab of the window (Ctrl+Shift+D): none taken off
    pub fn star_all<'a>(&mut self, tabs: impl Iterator<Item = (&'a str, &'a str)>, now: u64) {
        for (url, title) in tabs {
            if address::webby(url) && !self.is_starred(url) {
                self.bookmarks.value.push(Page::new(url, title, now));
                self.bookmarks.save(&self.store);
            }
        }
    }

    pub fn unstar(&mut self, url: &str) {
        self.bookmarks.fresh(&self.store).retain(|b| b.url != url);
        self.bookmarks.save(&self.store);
        self.prune_icons();
    }

    // an empty name: the address stands for it
    pub fn rename_bookmark(&mut self, url: &str, title: &str) {
        let Some(b) = self.bookmarks.fresh(&self.store).iter_mut().find(|b| b.url == url) else { return };
        let title: String = title.trim().chars().take(TITLE_MAX).collect();
        b.title = if title.is_empty() { b.url.clone() } else { title };
        self.bookmarks.save(&self.store);
    }

    pub fn bookmarks(&mut self, q: &str) -> Value {
        let icons = self.icons.fresh(&self.store);
        list(self.bookmarks.fresh(&self.store), icons, q, usize::MAX)
    }

    // another browser's (import.rs): under what is here already; how many came in
    pub fn add_bookmarks(&mut self, from: &[(String, String)], now: u64) -> usize {
        let have = self.bookmarks.fresh(&self.store);
        let mut urls: HashSet<String> = have.iter().map(|b| b.url.clone()).collect();
        let start = now.saturating_sub(from.len() as u64);
        let new: Vec<&(String, String)> = from.iter().filter(|(url, _)| urls.insert(url.clone())).collect();
        // the drawers draw the list backwards: the other browser's first one is to come out first
        let pages: Vec<Page> = new.iter().enumerate().map(|(i, (url, title))| Page::new(url, title, start + i as u64)).rev().collect();
        have.splice(0..0, pages);
        if !new.is_empty() {
            self.bookmarks.save(&self.store);
        }
        new.len()
    }

    // ---- icons

    // a page's icon, kept for its host while the host is in history or bookmarks
    pub fn set_icon(&mut self, url: &str, icon: &str) {
        let Some(host) = address::site_host(url) else { return };
        if icon.len() >= ICON_MAX || self.icons.fresh(&self.store).get(host).is_some_and(|i| i == icon) {
            return;
        }
        self.icons.value.insert(host.into(), icon.into());
        self.icons.unsaved = true;
        self.save_later();
        self.prune_icons();
    }

    fn prune_icons(&mut self) {
        let history = self.history.fresh(&self.store);
        let bookmarks = self.bookmarks.fresh(&self.store);
        let kept: HashSet<&str> = history.iter().chain(bookmarks.iter()).filter_map(|p| address::site_host(&p.url)).collect();
        let icons = self.icons.fresh(&self.store);
        let was = icons.len();
        icons.retain(|h, _| kept.contains(h.as_str()));
        if icons.len() != was {
            self.icons.unsaved = true;
            self.save_later();
        }
    }

    // ---- what is drawn from them

    // the start of a site visited or kept, typed: its whole name ("git" → "github.com"; www. left
    // off unless typed), filled in the address bar as Chrome does
    pub fn completion(&mut self, text: &str, off: &[&str]) -> Option<String> {
        let q = text.to_lowercase();
        if q.is_empty() || q.contains(|c: char| c.is_whitespace() || c == '/' || c == ':') {
            return None;
        }
        let name = |url: &str| -> Option<String> {
            let h = if q.starts_with("www.") { address::hostname(url) } else { address::site_host(url) }?;
            (address::webby(url) && h.starts_with(&q) && h != q).then(|| h.to_string())
        };
        let mut found = None;
        if !off.contains(&"history") {
            found = self.history.fresh(&self.store).iter().rev().find_map(|p| name(&p.url));
        }
        if found.is_none() && !off.contains(&"bookmark") {
            found = self.bookmarks.fresh(&self.store).iter().rev().find_map(|p| name(&p.url));
        }
        found
    }

    // the rows under the address bar: the typed text itself (a site or a search), open tabs,
    // bookmarks, history. inline: what completion filled in. off: the kinds turned off in
    // 설정 › 검색엔진. tabs: newest last, without the one in front.
    pub fn suggestions(&mut self, text: &str, inline: Option<&str>, tabs: &[OpenTab], off: &[&str], search: &str) -> Vec<Value> {
        let q = text.trim().to_lowercase();
        if q.is_empty() {
            return Vec::new();
        }
        let words = text.trim();
        let first = match address::to_url(inline.unwrap_or(text), search).filter(|u| !u.starts_with(search)) {
            Some(url) => json!({ "kind": "go", "url": url, "title": url }),
            None => json!({
                "kind": "search",
                "url": address::to_url(text, search).unwrap_or_else(|| format!("{search}{}", address::encode(words))),
                "title": words.strip_prefix('?').unwrap_or(words).trim_start(),
            }),
        };
        let icons = self.icons.fresh(&self.store);
        let on = |kind: &str| !off.contains(&kind);
        let mut seen = HashSet::new();
        let mut rows = Vec::new();
        if on("tab") {
            for t in tabs.iter().rev().filter(|t| address::webby(t.url) && matches(t.url, t.title, &q)) {
                if rows.len() < ROWS - 1 && seen.insert(t.url.to_string()) {
                    rows.push(json!({ "kind": "tab", "url": t.url, "title": if t.title.is_empty() { t.url } else { t.title }, "icon": t.icon, "tab": t.id }));
                }
            }
        }
        for (kind, kept) in [("bookmark", &mut self.bookmarks), ("history", &mut self.history)] {
            if !on(kind) {
                continue;
            }
            for p in kept.fresh(&self.store).iter().rev() {
                if rows.len() == ROWS - 1 {
                    break;
                }
                if !seen.contains(&p.url) && p.matches(&q) {
                    seen.insert(p.url.clone());
                    rows.push(json!({ "kind": kind, "url": p.url, "title": p.title, "icon": icon_of(icons, &p.url) }));
                }
            }
        }
        // the page the typed text already goes to is not said twice, but for its open tab
        rows.retain(|r| r["kind"] == "tab" || r["url"] != first["url"]);
        rows.insert(0, first);
        rows
    }

    // the new tab page's tiles: the sites gone to most, but for the ones taken off it
    pub fn top_sites(&mut self, hidden: &[String]) -> Value {
        let icons = self.icons.fresh(&self.store);
        let mut at: HashMap<&str, usize> = HashMap::new();
        let mut sites: Vec<(&str, String, usize)> = Vec::new();
        for p in self.history.fresh(&self.store).iter() {
            let (Some(host), Some(origin)) = (address::site_host(&p.url), address::origin(&p.url)) else { continue };
            if hidden.iter().any(|h| h == host) {
                continue;
            }
            let i = *at.entry(host).or_insert_with(|| {
                sites.push((host, format!("{origin}/"), 0));
                sites.len() - 1
            });
            sites[i].2 += 1;
        }
        sites.sort_by(|a, b| b.2.cmp(&a.2)); // a stable sort: as many visits, the one gone to first
        sites.iter().take(TILES).map(|(host, url, _)| json!({ "url": url, "host": host, "icon": icons.get(*host) })).collect()
    }
}

fn icon_of<'a>(icons: &'a Icons, url: &str) -> Option<&'a String> {
    address::site_host(url).and_then(|h| icons.get(h))
}

fn list(pages: &[Page], icons: &Icons, q: &str, max: usize) -> Value {
    let q = q.trim().to_lowercase();
    pages.iter().rev().filter(|p| q.is_empty() || p.matches(&q)).take(max)
        .map(|p| json!({ "url": p.url, "title": p.title, "at": p.at, "icon": icon_of(icons, &p.url) })).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const G: &str = "https://www.google.com/search?q=";
    const MIN: u64 = 60 * 1000;

    struct Dir(PathBuf);
    impl Dir {
        fn new(name: &str) -> Dir {
            let d = std::env::temp_dir().join(format!("rove-rs-records-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&d);
            Dir(d)
        }
        fn open(&self) -> Records {
            Records::new(Store::new(&self.0))
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn all(v: &Value, key: &str) -> Vec<String> {
        v.as_array().unwrap().iter().map(|x| x[key].as_str().unwrap_or("").to_string()).collect()
    }
    fn rows(v: &[Value]) -> Vec<String> {
        v.iter().map(|x| format!("{} {}", x["kind"].as_str().unwrap(), x["url"].as_str().unwrap())).collect()
    }

    #[test]
    fn a_visit_is_kept_with_its_own_title() {
        let d = Dir::new("visit");
        let mut r = d.open();
        r.visit("https://a.test/", 1);
        r.rename_last("https://a.test/", "A");
        r.visit("https://b.test/", 2);
        r.rename_last("https://a.test/", "늦게 온 제목"); // the page before's, late
        r.visit("rove://ui/newtab.html", 3);
        r.visit("file:///C:/x.html", 4);
        let h = r.history("");
        assert_eq!(all(&h, "url"), ["https://b.test/", "https://a.test/"]);
        assert_eq!(all(&h, "title"), ["https://b.test/", "A"]);
        r.flush();
        assert_eq!(all(&d.open().history(""), "title"), ["https://b.test/", "A"]);
    }

    #[test]
    fn the_same_page_soon_is_one_line() {
        let d = Dir::new("again");
        let mut r = d.open();
        r.visit("https://a.test/", MIN);
        r.rename_last("https://a.test/", "A");
        r.visit("https://a.test/", 20 * MIN);
        let h = r.history("");
        assert_eq!((h.as_array().unwrap().len(), h[0]["at"].as_u64(), h[0]["title"].as_str()), (1, Some(20 * MIN), Some("A")));
        r.visit("https://a.test/", 50 * MIN);
        assert_eq!(r.history("").as_array().unwrap().len(), 2);
    }

    #[test]
    fn history_has_an_end() {
        let d = Dir::new("max");
        let mut r = d.open();
        for i in 0..HISTORY_MAX as u64 + 3 {
            r.visit(&format!("https://a.test/{i}"), i);
        }
        assert_eq!(r.history.value.len(), HISTORY_MAX);
        assert_eq!(r.history.value[0].url, "https://a.test/3");
        assert_eq!(r.history("").as_array().unwrap().len(), DRAWN_MAX);
    }

    #[test]
    fn forgotten_on_disk_too() {
        let d = Dir::new("forget");
        let mut r = d.open();
        r.visit("https://a.test/", 1);
        r.visit("https://b.test/", 2);
        r.set_icon("https://a.test/", "data:a");
        r.forget("https://a.test/");
        assert_eq!(all(&d.open().history(""), "url"), ["https://b.test/"]);
        r.forget_all();
        assert_eq!(d.open().history(""), json!([]));
        assert_eq!(Store::new(&d.0).load("icons.json"), json!({}));
        assert!(r.due().is_none());
    }

    #[test]
    fn bookmarks_on_and_off_named_and_found() {
        let d = Dir::new("star");
        let mut r = d.open();
        r.star("https://weather.test/", "서울 날씨", 1);
        r.star("https://music.test/", "Music", 2);
        r.star("rove://ui/newtab.html", "새 탭", 3);
        assert!(r.is_starred("https://music.test/"));
        assert_eq!(all(&d.open().bookmarks(""), "title"), ["Music", "서울 날씨"]);
        assert_eq!(all(&r.bookmarks(" 날씨 "), "url"), ["https://weather.test/"]);
        assert_eq!(all(&r.bookmarks("MUSIC.t"), "url"), ["https://music.test/"]);
        r.rename_bookmark("https://music.test/", "  음악 ");
        r.rename_bookmark("https://weather.test/", "   ");
        assert_eq!(all(&d.open().bookmarks(""), "title"), ["음악", "https://weather.test/"]);
        r.star("https://music.test/", "Music", 4);
        assert!(!d.open().is_starred("https://music.test/"));
        r.star_all([("https://weather.test/", "x"), ("https://c.test/", "C"), ("about:blank", "")].into_iter(), 5);
        assert_eq!(all(&r.bookmarks(""), "url"), ["https://c.test/", "https://weather.test/"]);
    }

    #[test]
    fn another_window_s_bookmark_is_not_lost() {
        let d = Dir::new("two");
        let (mut a, mut b) = (d.open(), d.open());
        a.star("https://a.test/", "A", 1);
        assert!(b.is_starred("https://a.test/"));
        std::thread::sleep(Duration::from_millis(30)); // file times are coarser than a test
        b.star("https://b.test/", "B", 2);
        std::thread::sleep(Duration::from_millis(30));
        a.star("https://c.test/", "C", 3);
        assert_eq!(all(&d.open().bookmarks(""), "title"), ["C", "B", "A"]);
    }

    #[test]
    fn brought_in_bookmarks_go_under_ours() {
        let d = Dir::new("import");
        let mut r = d.open();
        r.star("https://mine.test/", "내 것", 100);
        let from = [("https://x.test/", "X"), ("https://mine.test/", "Mine"), ("https://y.test/", "Y")].map(|(u, t)| (u.to_string(), t.to_string()));
        assert_eq!(r.add_bookmarks(&from, 200), 2);
        assert_eq!(all(&r.bookmarks(""), "title"), ["내 것", "X", "Y"]);
        assert_eq!(r.add_bookmarks(&from, 300), 0);
    }

    #[test]
    fn icons_stay_with_their_sites() {
        let d = Dir::new("icons");
        let mut r = d.open();
        r.set_icon("https://nowhere.test/", "data:n");
        r.visit("https://www.a.test/x", 1);
        r.set_icon("https://a.test/", "data:a");
        r.set_icon("https://a.test/", &"x".repeat(ICON_MAX));
        assert_eq!(r.history("")[0]["icon"], "data:a");
        r.flush();
        assert_eq!(Store::new(&d.0).load("icons.json"), json!({ "a.test": "data:a" }));
    }

    #[test]
    fn a_site_filled_in() {
        let d = Dir::new("fill");
        let mut r = d.open();
        r.star("https://gitlab.com/x", "GitLab", 1);
        assert_eq!(r.completion("git", &[]).as_deref(), Some("gitlab.com"));
        r.visit("https://www.github.com/", 1);
        assert_eq!(r.completion("Git", &[]).as_deref(), Some("github.com"));
        assert_eq!(r.completion("www.g", &[]).as_deref(), Some("www.github.com"));
        assert_eq!(r.completion("git", &["history"]).as_deref(), Some("gitlab.com"));
        for no in ["github.com", "git hub", "github.com/", "http:", ""] {
            assert_eq!(r.completion(no, &[]), None, "{no}");
        }
    }

    #[test]
    fn the_rows_under_the_address_bar() {
        let d = Dir::new("rows");
        let mut r = d.open();
        r.visit("https://rove.test/old", 1);
        r.visit("https://rove.test/new", 2);
        r.star("https://rove.test/kept", "kept", 3);
        let tabs = [OpenTab { id: 7, url: "https://rove.test/new", title: "", icon: None }, OpenTab { id: 8, url: "rove://ui/newtab.html", title: "새 탭", icon: None }];
        let v = r.suggestions("ROVE", None, &tabs, &[], G);
        assert_eq!(rows(&v), [format!("search {G}ROVE").as_str(), "tab https://rove.test/new", "bookmark https://rove.test/kept", "history https://rove.test/old"]);
        assert_eq!((v[1]["tab"].as_u64(), v[1]["title"].as_str()), (Some(7), Some("https://rove.test/new")));
        let v = r.suggestions("rove", None, &tabs, &["tab", "bookmark"], G);
        assert_eq!(rows(&v)[1..], ["history https://rove.test/new", "history https://rove.test/old"]);
        // filled in: the first row goes there
        assert_eq!(rows(&r.suggestions("rov", Some("rove.test"), &[], &["history", "bookmark"], G)), ["go https://rove.test"]);
        // the typed address itself is not said twice
        assert_eq!(rows(&r.suggestions("https://rove.test/old", None, &[], &[], G)), ["go https://rove.test/old"]);
        assert_eq!(r.suggestions("? 날씨", None, &[], &[], G)[0]["title"], "날씨");
        assert!(r.suggestions("  ", None, &tabs, &[], G).is_empty());
        for i in 0..20 {
            r.visit(&format!("https://many.test/{i}"), 10 + i);
        }
        assert_eq!(r.suggestions("many", None, &[], &[], G).len(), ROWS);
    }

    #[test]
    fn tiles() {
        let d = Dir::new("tiles");
        let mut r = d.open();
        for (i, u) in ["https://once.test/", "https://www.often.test/a", "https://www.often.test/b", "http://port.test:8080/", "https://off.test/", "https://off.test/1"].iter().enumerate() {
            r.visit(u, i as u64);
        }
        let t = r.top_sites(&["off.test".into()]);
        assert_eq!(all(&t, "host"), ["often.test", "once.test", "port.test"]);
        assert_eq!(all(&t, "url"), ["https://www.often.test/", "https://once.test/", "http://port.test:8080/"]);
    }
}
