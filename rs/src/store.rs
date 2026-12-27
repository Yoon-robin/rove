// Rove's own files in its data folder (main.cjs load/save): JSON, written whole through a
// temporary file so a crash mid-write leaves the last good one.
use std::{fs, path::{Path, PathBuf}, time::SystemTime};

use serde_json::Value;

#[derive(Clone)]
pub struct Store(PathBuf);

impl Store {
    pub fn new(dir: &Path) -> Store {
        let _ = fs::create_dir_all(dir);
        Store(dir.to_path_buf())
    }

    pub fn load(&self, name: &str) -> Value {
        fs::read(self.0.join(name)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null)
    }

    // when the file was last written (None: there is none)
    pub fn changed(&self, name: &str) -> Option<SystemTime> {
        fs::metadata(self.0.join(name)).and_then(|m| m.modified()).ok()
    }

    pub fn save(&self, name: &str, v: &Value) {
        let (to, tmp) = (self.0.join(name), self.0.join(format!("{name}.tmp")));
        let done = fs::write(&tmp, v.to_string()).and_then(|_| fs::rename(&tmp, &to));
        if let Err(e) = done {
            eprintln!("rove: {name} 저장 못 함: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Store;
    use serde_json::json;

    #[test]
    fn round_trip_and_missing() {
        let dir = std::env::temp_dir().join(format!("rove-rs-store-{}", std::process::id()));
        let s = Store::new(&dir);
        assert!(s.load("tabs.json").is_null());
        s.save("tabs.json", &json!({ "urls": ["https://example.com/"] }));
        assert_eq!(s.load("tabs.json")["urls"][0], "https://example.com/");
        std::fs::write(dir.join("bad.json"), "{").unwrap();
        assert!(s.load("bad.json").is_null());
        let _ = std::fs::remove_dir_all(dir);
    }
}
