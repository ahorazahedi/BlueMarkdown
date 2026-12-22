use crate::files::write_atomic;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};

/// Google Fonts returns woff2 only to browsers it recognises.
const USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const MAX_FONT_BYTES: u64 = 40 * 1024 * 1024;

static LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Face {
    /// File name in the fonts folder.
    pub file: String,
    pub style: String,
    pub weight: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub range: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Font {
    pub family: String,
    /// "google" or "custom"
    pub source: String,
    pub faces: Vec<Face>,
}

fn index_path(dir: &Path) -> PathBuf {
    dir.join("index.json")
}

pub fn list(dir: &Path) -> Vec<Font> {
    fs::read(index_path(dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn save(dir: &Path, fonts: &[Font]) -> Result<(), String> {
    write_atomic(&index_path(dir), &serde_json::to_vec_pretty(fonts).map_err(|e| e.to_string())?)
}

fn slug(name: &str) -> String {
    name.chars().map(|c| if c.is_alphanumeric() { c } else { '-' }).collect()
}

fn css_value<'a>(block: &'a str, key: &str) -> Option<&'a str> {
    let start = block.find(&format!("{key}:"))? + key.len() + 1;
    let rest = &block[start..];
    Some(rest[..rest.find(';')?].trim())
}

/// Returns the woff2 address and the face for each `@font-face` block.
pub fn parse_css(css: &str) -> Vec<(String, Face)> {
    css.split("@font-face")
        .skip(1)
        .filter_map(|part| {
            let block = &part[..part.find('}')?];
            let src = css_value(block, "src")?;
            let url = src.split("url(").nth(1)?.split(')').next()?.trim_matches(['"', '\'']);
            if !url.starts_with("https://fonts.gstatic.com/") {
                return None;
            }
            Some((
                url.to_string(),
                Face {
                    file: String::new(),
                    style: css_value(block, "font-style").unwrap_or("normal").to_string(),
                    weight: css_value(block, "font-weight").unwrap_or("400").to_string(),
                    range: css_value(block, "unicode-range").map(String::from),
                },
            ))
        })
        .collect()
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(60)))
        .user_agent(USER_AGENT)
        .tls_config(
            TlsConfig::builder()
                .provider(TlsProvider::NativeTls)
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .build()
        .into()
}

/// `axes` is the part after the family name in a css2 request, such as `wght@400;700`.
pub fn install_google(dir: &Path, family: &str, axes: &str) -> Result<Font, String> {
    let ok = |s: &str, extra: &str| s.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(c));
    if family.is_empty() || !ok(family, " -_") || !ok(axes, "@,;.") {
        return Err("Invalid font name.".into());
    }
    let agent = agent();
    let mut url = format!("https://fonts.googleapis.com/css2?family={}", family.replace(' ', "+"));
    if !axes.is_empty() {
        url.push(':');
        url.push_str(axes);
    }
    let fail = |e: ureq::Error| format!("Could not download {family}: {e}");
    let css = agent.get(&url).call().map_err(fail)?.body_mut().read_to_string().map_err(fail)?;
    let parsed = parse_css(&css);
    if parsed.is_empty() {
        return Err(format!("Google Fonts returned no files for {family}."));
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;

    // Variable fonts list the same file once per weight, so download each address once.
    let mut urls: Vec<&String> = parsed.iter().map(|(u, _)| u).collect();
    urls.sort();
    urls.dedup();
    let base = slug(family);
    let name_of = |u: &String| format!("g-{base}-{}.woff2", urls.binary_search(&u).unwrap());
    let next = std::sync::atomic::AtomicUsize::new(0);
    let error = Mutex::new(None::<String>);
    std::thread::scope(|s| {
        for _ in 0..urls.len().min(8) {
            s.spawn(|| loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let Some(url) = urls.get(i) else { break };
                if error.lock().unwrap().is_some() {
                    break;
                }
                let result = agent
                    .get(url.as_str())
                    .call()
                    .and_then(|mut r| r.body_mut().with_config().limit(MAX_FONT_BYTES).read_to_vec())
                    .map_err(fail)
                    .and_then(|data| fs::write(dir.join(name_of(url)), data).map_err(|e| e.to_string()));
                if let Err(e) = result {
                    *error.lock().unwrap() = Some(e);
                }
            });
        }
    });
    if let Some(e) = error.into_inner().unwrap() {
        return Err(e);
    }
    let faces = parsed.iter().map(|(u, f)| Face { file: name_of(u), ..f.clone() }).collect();
    let font = Font { family: family.into(), source: "google".into(), faces };
    let _guard = LOCK.lock().unwrap();
    let mut fonts = list(dir);
    fonts.retain(|f| f.family != font.family);
    fonts.push(font.clone());
    save(dir, &fonts)?;
    Ok(font)
}

/// Works out family, weight and style from a file name such as `Vazir-BoldItalic.ttf`.
pub fn describe_file(stem: &str) -> (String, String, String) {
    const WEIGHTS: &[(&str, &str)] = &[
        ("extralight", "200"), ("ultralight", "200"), ("semibold", "600"), ("demibold", "600"),
        ("extrabold", "800"), ("ultrabold", "800"), ("thin", "100"), ("hairline", "100"),
        ("light", "300"), ("regular", "400"), ("normal", "400"), ("book", "400"), ("medium", "500"),
        ("bold", "700"), ("black", "900"), ("heavy", "900"),
    ];
    let lower = stem.to_ascii_lowercase();
    let variable = lower.contains("[wght") || lower.contains("variable") || lower.contains(",wght");
    let mut name = stem.split('[').next().unwrap_or(stem).to_string();
    let mut weight = "400";
    let mut style = "normal";
    // The style is the last part after a separator; "Black Ops" alone must stay a family name.
    if let Some(at) = name.rfind(['-', '_', ' ']).filter(|&at| at > 0) {
        let mut tail = name[at + 1..].to_ascii_lowercase();
        let whole = tail.clone();
        for word in ["italic", "oblique"] {
            if tail.contains(word) {
                style = "italic";
                tail = tail.replace(word, "");
            }
        }
        if let Some((_, w)) = WEIGHTS.iter().find(|(k, _)| *k == tail) {
            weight = w;
            tail.clear();
        } else if tail == "variablefont" || tail == "variable" || tail == "wght" {
            tail.clear();
        }
        if tail.is_empty() && !whole.is_empty() {
            name.truncate(at);
        }
    }
    if let Some(at) = name.to_ascii_lowercase().find("-variablefont") {
        name.truncate(at);
    }
    let family = name.replace('_', " ").trim_matches(['-', ' ']).to_string();
    let family = if family.is_empty() { stem.to_string() } else { family };
    (family, if variable { "100 900".into() } else { weight.into() }, style.into())
}

fn looks_like_font(data: &[u8]) -> bool {
    matches!(data.get(..4), Some(b"\0\x01\0\0" | b"OTTO" | b"true" | b"wOF2" | b"wOFF"))
}

pub fn import(dir: &Path, paths: &[String]) -> Result<Vec<Font>, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let _guard = LOCK.lock().unwrap();
    let mut fonts = list(dir);
    let mut touched: Vec<String> = vec![];
    for path in paths.iter().map(Path::new) {
        let shown = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        if !["ttf", "otf", "woff", "woff2"].contains(&ext.as_str()) {
            return Err(format!("{shown} is not a TTF, OTF, WOFF or WOFF2 file."));
        }
        let data = fs::read(path).map_err(|e| format!("{shown}: {e}"))?;
        if !looks_like_font(&data) {
            return Err(format!("{shown} is not a valid font file."));
        }
        let stem = path.file_stem().unwrap_or_default().to_string_lossy();
        let (mut family, weight, style) = describe_file(&stem);
        if fonts.iter().any(|f| f.family == family && f.source == "google") {
            family.push_str(" (file)");
        }
        let file = format!("c-{}-{}-{style}.{ext}", slug(&family), weight.replace(' ', "_"));
        fs::write(dir.join(&file), data).map_err(|e| e.to_string())?;
        let face = Face { file, style, weight, range: None };
        match fonts.iter_mut().find(|f| f.family == family) {
            Some(font) => {
                font.faces.retain(|f| (&f.weight, &f.style) != (&face.weight, &face.style));
                font.faces.push(face);
            }
            None => fonts.push(Font { family: family.clone(), source: "custom".into(), faces: vec![face] }),
        }
        touched.push(family);
    }
    save(dir, &fonts)?;
    Ok(fonts.into_iter().filter(|f| touched.contains(&f.family)).collect())
}

pub fn remove(dir: &Path, family: &str) -> Result<(), String> {
    let _guard = LOCK.lock().unwrap();
    let mut fonts = list(dir);
    if let Some(at) = fonts.iter().position(|f| f.family == family) {
        let font = fonts.remove(at);
        save(dir, &fonts)?;
        for face in font.faces {
            // The index is a plain file, so never follow a name out of the fonts folder.
            if !face.file.contains(['/', '\\']) {
                let _ = fs::remove_file(dir.join(face.file));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_google_css() {
        let css = "/* arabic */\n@font-face {\n font-family: 'V';\n font-style: normal;\n font-weight: 100 900;\n src: url(https://fonts.gstatic.com/s/v/a.woff2) format('woff2');\n unicode-range: U+0600-06FF, U+200C;\n}\n@font-face { src: url(https://evil.example/x.woff2); }";
        let faces = parse_css(css);
        assert_eq!(faces.len(), 1);
        assert_eq!(faces[0].0, "https://fonts.gstatic.com/s/v/a.woff2");
        assert_eq!(faces[0].1.weight, "100 900");
        assert_eq!(faces[0].1.range.as_deref(), Some("U+0600-06FF, U+200C"));
    }

    #[test]
    fn describes_font_files() {
        let d = |s| { let (a, b, c) = describe_file(s); format!("{a}|{b}|{c}") };
        assert_eq!(d("Vazir-BoldItalic"), "Vazir|700|italic");
        assert_eq!(d("Vazir-Italic"), "Vazir|400|italic");
        assert_eq!(d("Vazirmatn[wght]"), "Vazirmatn|100 900|normal");
        assert_eq!(d("Inter-VariableFont_wght"), "Inter|100 900|normal");
        assert_eq!(d("IRANSans"), "IRANSans|400|normal");
        assert_eq!(d("My_Font-Medium"), "My Font|500|normal");
        assert_eq!(d("B Nazanin"), "B Nazanin|400|normal");
    }

    #[test]
    #[ignore = "uses the network"]
    fn installs_and_removes_google_font() {
        let dir = std::env::temp_dir().join(format!("bm-fonts-{}", std::process::id()));
        let font = install_google(&dir, "Vazirmatn", "wght@100..900").unwrap();
        assert!(font.faces.len() >= 3);
        assert!(font.faces.iter().all(|f| looks_like_font(&fs::read(dir.join(&f.file)).unwrap())));
        assert_eq!(list(&dir).len(), 1);
        assert!(install_google(&dir, "No Such Font Xyz", "").is_err());
        remove(&dir, "Vazirmatn").unwrap();
        assert!(list(&dir).is_empty());
        fs::remove_dir_all(dir).unwrap();
    }
}
