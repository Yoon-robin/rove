// What the address bar means: a cut-down main.cjs toUrl. Not yet ported: the public
// suffix check (node.js stays a search there, here it opens), mailto:/tel:/data:.

pub const HOME: &str = "rove://ui/newtab.html";
// wry serves a custom protocol "rove" at http://rove.<path> on Windows, so rove://ui/x is
// http://rove.ui/x inside the engine. The address bar keeps showing rove://ui/x.
const ENGINE_UI: &str = "http://rove.ui/";
const SHOWN_UI: &str = "rove://ui/";

pub const ENGINES: [(&str, &str, &str); 4] = [
    ("google", "Google", "https://www.google.com/search?q="),
    ("naver", "Naver", "https://search.naver.com/search.naver?query="),
    ("bing", "Bing", "https://www.bing.com/search?q="),
    ("duckduckgo", "DuckDuckGo", "https://duckduckgo.com/?q="),
];

pub fn to_url(text: &str, search: &str) -> Option<String> {
    let t = text.trim();
    if t.is_empty() {
        return None;
    }
    if let Some(q) = t.strip_prefix('?') {
        let q = q.trim();
        return (!q.is_empty()).then(|| format!("{search}{}", encode(q)));
    }
    let lower = t.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("file://") || lower == "about:blank" || lower.starts_with(SHOWN_UI) {
        return Some(t.to_string());
    }
    let host = t.split(['/', '?', '#']).next().unwrap_or("");
    let rest = t[host.len()..].replace(' ', "%20");
    if host.chars().any(char::is_whitespace) {
        return Some(format!("{search}{}", encode(t)));
    }
    let name = host.rsplit_once(':').filter(|(_, p)| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit())).map_or(host, |(h, _)| h);
    let has_port = name.len() != host.len();
    let ip = name.split('.').count() == 4 && name.split('.').all(|p| !p.is_empty() && p.len() <= 3 && p.chars().all(|c| c.is_ascii_digit()));
    let word = !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if name.eq_ignore_ascii_case("localhost") || ip || (word && (has_port || rest == "/")) {
        return Some(format!("http://{host}{rest}"));
    }
    let ending = name.rsplit_once('.').map(|(head, end)| !head.is_empty() && end.chars().count() >= 2 && end.chars().all(char::is_alphabetic));
    if ending == Some(true) {
        return Some(format!("https://{host}{rest}"));
    }
    Some(format!("{search}{}", encode(t)))
}

// the address the engine loads for one the bar shows, and back
pub fn to_engine(url: &str) -> String {
    url.strip_prefix(SHOWN_UI).map_or_else(|| url.to_string(), |p| format!("{ENGINE_UI}{p}"))
}
pub fn to_shown(url: &str) -> String {
    url.strip_prefix(ENGINE_UI).map_or_else(|| url.to_string(), |p| format!("{SHOWN_UI}{p}"))
}

// encodeURIComponent
pub fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

// decodeURIComponent for a go?q= value; None when it is not valid UTF-8
pub fn decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hex = std::str::from_utf8(&b[i + 1..i + 3]).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    const G: &str = "https://www.google.com/search?q=";

    #[test]
    fn sites_and_searches() {
        assert_eq!(to_url("example.com", G).unwrap(), "https://example.com");
        assert_eq!(to_url("example.com/a b", G).unwrap(), "https://example.com/a%20b");
        assert_eq!(to_url("localhost:8177", G).unwrap(), "http://localhost:8177");
        assert_eq!(to_url("192.168.0.1", G).unwrap(), "http://192.168.0.1");
        assert_eq!(to_url("intranet/", G).unwrap(), "http://intranet/");
        assert_eq!(to_url("네이버.한국", G).unwrap(), "https://네이버.한국");
        assert_eq!(to_url("rust 브라우저", G).unwrap(), format!("{G}rust%20%EB%B8%8C%EB%9D%BC%EC%9A%B0%EC%A0%80"));
        assert_eq!(to_url("?example.com", G).unwrap(), format!("{G}example.com"));
        assert_eq!(to_url("  ", G), None);
        assert_eq!(to_url("?", G), None);
        assert_eq!(to_url("https://a.b/c", G).unwrap(), "https://a.b/c");
        assert_eq!(to_url("v1.2", G).unwrap(), format!("{G}v1.2"));
    }

    #[test]
    fn ui_addresses_round_trip() {
        assert_eq!(to_engine(HOME), "http://rove.ui/newtab.html");
        assert_eq!(to_shown("http://rove.ui/newtab.html"), HOME);
        assert_eq!(to_shown("https://example.com/"), "https://example.com/");
    }

    #[test]
    fn decode_reverses_encode() {
        for s in ["rust 브라우저", "a+b&c=d", "100%"] {
            assert_eq!(decode(&encode(s)).unwrap(), s);
        }
        assert_eq!(decode("%E0%A4"), None);
        assert_eq!(decode("%zz"), None);
    }
}
