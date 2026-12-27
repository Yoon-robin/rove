// What the address bar means: a cut-down main.cjs toUrl. Not yet ported: the public
// suffix check (node.js stays a search there, here it opens), mailto:/tel:/data:.

pub const HOME: &str = "rove://ui/newtab.html";
const UI: &str = "rove://ui/";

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
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("file://") || lower == "about:blank" || lower.starts_with(UI) {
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

// a web page's address (http, https)
pub fn webby(url: &str) -> bool {
    let starts = |s: &str| url.get(..s.len()).is_some_and(|u| u.eq_ignore_ascii_case(s));
    starts("http://") || starts("https://")
}

// a web page's scheme, host and port, as the engine writes them (lower case, no usual port)
pub fn origin(url: &str) -> Option<String> {
    let scheme = url.split("://").next()?;
    authority(url).map(|a| format!("{scheme}://{a}"))
}

fn authority(url: &str) -> Option<&str> {
    let rest = webby(url).then(|| url.split_once("://"))??.1;
    let a = rest.split(['/', '?', '#']).next()?;
    Some(a.rsplit_once('@').map_or(a, |(_, host)| host)).filter(|a| !a.is_empty())
}

pub fn hostname(url: &str) -> Option<&str> {
    let a = authority(url)?;
    match a.find(']') {
        Some(end) => a.get(..=end), // an IPv6 address
        None => a.split(':').next(),
    }
}

// a site as Rove names it: its host without www.
pub fn site_host(url: &str) -> Option<&str> {
    hostname(url).map(|h| h.strip_prefix("www.").unwrap_or(h)).filter(|h| !h.is_empty())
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
    fn parts_of_an_address() {
        let of = |u| (site_host(u), origin(u));
        assert_eq!(of("https://www.a.test/x?y@z"), (Some("a.test"), Some("https://www.a.test".into())));
        assert_eq!(of("http://me:pw@a.test:8080/"), (Some("a.test"), Some("http://a.test:8080".into())));
        assert_eq!(of("http://[::1]:80/"), (Some("[::1]"), Some("http://[::1]:80".into())));
        assert_eq!(hostname("https://www.a.test"), Some("www.a.test"));
        for no in ["rove://ui/newtab.html", "about:blank", "file:///C:/x", "https://", "가나다라"] {
            assert_eq!(of(no), (None, None), "{no}");
        }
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
