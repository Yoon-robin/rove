// Bookmarks from another browser (main.cjs importSources). The Chromium ones keep theirs in
// <User Data>/<profile>/Bookmarks (JSON) and a profile's name in <User Data>/Local State. They are
// only read. Folders are not kept (Rove's is one list). Firefox's (SQLite) are not here yet.
use std::{collections::HashSet, fs, path::Path};

use serde_json::Value;

use crate::address;

pub struct Source {
    pub id: String,
    pub name: String,
    pub list: Vec<(String, String)>, // url, title
}

// local, roaming: %LOCALAPPDATA%, %APPDATA%
pub fn sources(local: &Path, roaming: &Path) -> Vec<Source> {
    let browsers = [
        ("chrome", "Chrome", local.join("Google/Chrome/User Data")),
        ("edge", "Edge", local.join("Microsoft/Edge/User Data")),
        ("brave", "Brave", local.join("BraveSoftware/Brave-Browser/User Data")),
        ("vivaldi", "Vivaldi", local.join("Vivaldi/User Data")),
        ("opera", "Opera", roaming.join("Opera Software/Opera Stable")),
    ];
    let mut out = Vec::new();
    for (key, name, dir) in browsers {
        let known = json(&dir.join("Local State")).map(|s| s["profile"]["info_cache"].clone()).unwrap_or(Value::Null);
        let profiles: Vec<&str> = if key == "opera" {
            vec![""]
        } else {
            let others = known.as_object().into_iter().flat_map(|m| m.keys()).map(String::as_str).filter(|p| *p != "Default");
            std::iter::once("Default").chain(others).collect()
        };
        for p in &profiles {
            let Some(list) = json(&dir.join(p).join("Bookmarks")).map(|b| marks(&b)) else { continue };
            let own = known[p]["name"].as_str().filter(|n| profiles.len() > 1 && !n.is_empty());
            out.push(Source { id: format!("{key}:{p}"), name: own.map_or(name.to_string(), |n| format!("{name} · {n}")), list });
        }
    }
    out
}

fn json(file: &Path) -> Option<Value> {
    fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok())
}

// the same page in two folders is one bookmark here
fn marks(file: &Value) -> Vec<(String, String)> {
    fn walk(n: &Value, seen: &mut HashSet<String>, out: &mut Vec<(String, String)>) {
        if let (Some("url"), Some(url)) = (n["type"].as_str(), n["url"].as_str()) {
            if address::webby(url) && seen.insert(url.into()) {
                out.push((url.into(), n["name"].as_str().filter(|t| !t.is_empty()).unwrap_or(url).into()));
            }
        }
        for c in n["children"].as_array().into_iter().flatten() {
            walk(c, seen, out);
        }
    }
    let (mut seen, mut out) = (HashSet::new(), Vec::new());
    for root in file["roots"].as_object().into_iter().flat_map(|m| m.values()) {
        walk(root, &mut seen, &mut out);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn chromium_profiles() {
        let root = std::env::temp_dir().join(format!("rove-rs-import-{}", std::process::id()));
        let (local, roaming) = (root.join("local"), root.join("roaming"));
        let put = |file: std::path::PathBuf, v: Value| {
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, v.to_string()).unwrap();
        };
        let chrome = local.join("Google/Chrome/User Data");
        put(chrome.join("Local State"), json!({ "profile": { "info_cache": { "Default": { "name": "나" }, "Profile 1": { "name": "일" }, "Profile 2": { "name": "빈 것" } } } }));
        let link = |url: &str, name: &str| json!({ "type": "url", "url": url, "name": name });
        put(chrome.join("Default/Bookmarks"), json!({ "roots": {
            "bookmark_bar": { "type": "folder", "children": [link("https://a.test/", "A"), { "type": "folder", "children": [link("https://b.test/", ""), link("https://a.test/", "또 A")] }] },
            "other": { "type": "folder", "children": [link("chrome://settings/", "설정")] },
            "sync_transaction_version": "1",
        } }));
        put(chrome.join("Profile 1/Bookmarks"), json!({ "roots": {} }));
        put(roaming.join("Opera Software/Opera Stable/Bookmarks"), json!({ "roots": { "other": { "children": [link("http://o.test/", "O")] } } }));
        let got = sources(&local, &roaming);
        assert_eq!(got.iter().map(|s| (s.id.as_str(), s.name.as_str(), s.list.len())).collect::<Vec<_>>(),
            [("chrome:Default", "Chrome · 나", 2), ("chrome:Profile 1", "Chrome · 일", 0), ("opera:", "Opera", 1)]);
        assert_eq!(got[0].list, [("https://a.test/".to_string(), "A".to_string()), ("https://b.test/".to_string(), "https://b.test/".to_string())]);
        let _ = fs::remove_dir_all(root);
    }
}
