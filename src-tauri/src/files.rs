use ignore::{WalkBuilder, WalkState};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;

pub const MARKDOWN_EXT: &[&str] = &["md", "markdown", "mdown", "mkd", "mdx"];
const IMAGE_EXT: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico", "tif", "tiff", "heic",
];
const SKIPPED_DIRS: &[&str] = &["node_modules", "target", "__pycache__", "venv"];
const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_LISTED: usize = 20_000;
const MAX_HITS: usize = 1_000;

fn has_ext(path: &Path, list: &[&str]) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| list.iter().any(|x| x.eq_ignore_ascii_case(e)))
}

pub fn is_markdown(path: &Path) -> bool {
    has_ext(path, MARKDOWN_EXT)
}

pub fn is_image(path: &Path) -> bool {
    has_ext(path, IMAGE_EXT)
}

#[derive(Serialize)]
pub struct Doc {
    pub path: String,
    pub text: String,
}

/// UTF-8 and UTF-16 (with a byte-order mark). Invalid bytes become U+FFFD.
pub fn decode(bytes: Vec<u8>) -> String {
    let utf16 = |big: bool| {
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| if big { u16::from_be_bytes([c[0], c[1]]) } else { u16::from_le_bytes([c[0], c[1]]) })
            .collect();
        String::from_utf16_lossy(&units)
    };
    match bytes.as_slice() {
        [0xFF, 0xFE, ..] => utf16(false),
        [0xFE, 0xFF, ..] => utf16(true),
        [0xEF, 0xBB, 0xBF, rest @ ..] => String::from_utf8_lossy(rest).into_owned(),
        _ => String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned()),
    }
}

pub fn read_doc(path: &str) -> Result<Doc, String> {
    let path = dunce::canonicalize(path).map_err(|e| e.to_string())?;
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("This is not a file.".into());
    }
    if meta.len() > MAX_FILE_BYTES {
        return Err("This file is larger than 64 MB.".into());
    }
    let text = decode(fs::read(&path).map_err(|e| e.to_string())?);
    Ok(Doc { path: path.to_string_lossy().into_owned(), text })
}

fn walker(root: &Path) -> WalkBuilder {
    let mut b = WalkBuilder::new(root);
    // Hidden folders are skipped. Git ignore rules are not applied: an ignored note is still a note.
    b.standard_filters(false).hidden(true).filter_entry(|e| {
        !(e.depth() > 0
            && e.file_type().is_some_and(|t| t.is_dir())
            && e.file_name().to_str().is_some_and(|n| SKIPPED_DIRS.contains(&n)))
    });
    b
}

#[derive(Serialize)]
pub struct Listing {
    pub root: String,
    /// Paths relative to the root, always with `/`.
    pub files: Vec<String>,
    pub truncated: bool,
}

fn relative(root: &Path, path: &Path) -> String {
    let rel = path.strip_prefix(root).unwrap_or(path).to_string_lossy().into_owned();
    if cfg!(windows) { rel.replace('\\', "/") } else { rel }
}

pub fn list_folder(root: &str) -> Result<Listing, String> {
    let root = dunce::canonicalize(root).map_err(|e| e.to_string())?;
    if !root.is_dir() {
        return Err("This is not a folder.".into());
    }
    let mut files: Vec<String> = walker(&root)
        .build()
        .flatten()
        .filter(|e| e.file_type().is_some_and(|t| t.is_file()) && is_markdown(e.path()))
        .take(MAX_LISTED + 1)
        .map(|e| relative(&root, e.path()))
        .collect();
    let truncated = files.len() > MAX_LISTED;
    files.truncate(MAX_LISTED);
    Ok(Listing { root: root.to_string_lossy().into_owned(), files, truncated })
}

/// Folds case and Arabic/Persian letter variants. One char in gives exactly one char out,
/// so char positions in folded text match the original.
pub fn fold(c: char) -> char {
    match c {
        '\u{064A}' | '\u{0649}' => '\u{06CC}', // Arabic yeh, alef maksura -> Persian yeh
        '\u{0643}' => '\u{06A9}',              // Arabic kaf -> Persian keheh
        c if c.is_ascii() => c.to_ascii_lowercase(),
        c => {
            let mut lower = c.to_lowercase();
            match (lower.next(), lower.next()) {
                (Some(l), None) => l,
                _ => c,
            }
        }
    }
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Hit {
    /// Zero-based source line.
    pub line: usize,
    pub before: String,
    pub hit: String,
    pub after: String,
}

#[derive(Serialize)]
pub struct FileHits {
    pub file: String,
    pub hits: Vec<Hit>,
}

#[derive(Serialize)]
pub struct SearchResult {
    pub files: Vec<FileHits>,
    pub truncated: bool,
}

pub fn search_text(text: &str, needle: &str) -> Vec<Hit> {
    let needle_len = needle.chars().count();
    let mut hits = Vec::new();
    for (line_no, line) in text.lines().enumerate() {
        let folded: String = line.chars().map(fold).collect();
        let Some(at) = folded.find(needle) else { continue };
        let start = folded[..at].chars().count();
        let from = start.saturating_sub(32);
        let mut before: String = line.chars().skip(from).take(start - from).collect();
        if from > 0 {
            before.insert(0, '…');
        }
        hits.push(Hit {
            line: line_no,
            before: before.trim_start().to_string(),
            hit: line.chars().skip(start).take(needle_len).collect(),
            after: line.chars().skip(start + needle_len).take(100).collect(),
        });
    }
    hits
}

/// `latest` holds the newest query id. A search stops when a newer one has started.
pub fn search_folder(root: &str, query: &str, id: u64, latest: &AtomicU64) -> Result<SearchResult, String> {
    let root: PathBuf = dunce::canonicalize(root).map_err(|e| e.to_string())?;
    let needle: String = query.trim().chars().map(fold).collect();
    if needle.is_empty() {
        return Ok(SearchResult { files: vec![], truncated: false });
    }
    let found = Mutex::new(Vec::new());
    let count = AtomicUsize::new(0);
    walker(&root).build_parallel().run(|| {
        Box::new(|entry| {
            if latest.load(Ordering::Relaxed) != id || count.load(Ordering::Relaxed) >= MAX_HITS {
                return WalkState::Quit;
            }
            let Ok(entry) = entry else { return WalkState::Continue };
            let small = entry.metadata().is_ok_and(|m| m.is_file() && m.len() <= MAX_FILE_BYTES);
            if !small || !is_markdown(entry.path()) {
                return WalkState::Continue;
            }
            if let Ok(bytes) = fs::read(entry.path()) {
                let hits = search_text(&decode(bytes), &needle);
                if !hits.is_empty() {
                    count.fetch_add(hits.len(), Ordering::Relaxed);
                    found.lock().unwrap().push(FileHits { file: relative(&root, entry.path()), hits });
                }
            }
            WalkState::Continue
        })
    });
    let mut files: Vec<FileHits> = found.into_inner().unwrap();
    files.sort_by(|a, b| a.file.cmp(&b.file));
    let mut left = MAX_HITS;
    for f in &mut files {
        f.hits.truncate(left);
        left -= f.hits.len();
    }
    files.retain(|f| !f.hits.is_empty());
    Ok(SearchResult { files, truncated: count.load(Ordering::Relaxed) >= MAX_HITS })
}

/// Writes through a temporary file so a crash cannot leave a half-written file.
pub fn write_atomic(path: &Path, data: &[u8]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, data).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_encodings() {
        assert_eq!(decode("سلام".as_bytes().to_vec()), "سلام");
        assert_eq!(decode(b"\xEF\xBB\xBFhi".to_vec()), "hi");
        assert_eq!(decode(b"\xFF\xFEh\0i\0".to_vec()), "hi");
        assert_eq!(decode(b"a\xFFb".to_vec()), "a\u{FFFD}b");
    }

    #[test]
    fn search_folds_case_and_persian_letters() {
        let hits = search_text("One\nHello World again", "world");
        assert_eq!(hits, vec![Hit { line: 1, before: "Hello ".into(), hit: "World".into(), after: " again".into() }]);
        let needle: String = "كتاب".chars().map(fold).collect(); // Arabic kaf
        assert_eq!(search_text("این کتاب است", &needle)[0].hit, "کتاب");
        assert_eq!(search_text("İstanbul abc", "abc")[0].hit, "abc");
    }

    #[test]
    fn lists_and_searches_folder() {
        let dir = std::env::temp_dir().join(format!("bm-test-{}", std::process::id()));
        fs::create_dir_all(dir.join("sub")).unwrap();
        fs::create_dir_all(dir.join("node_modules")).unwrap();
        fs::write(dir.join("a.md"), "alpha").unwrap();
        fs::write(dir.join("sub/b.MD"), "x\nAlpha beta").unwrap();
        fs::write(dir.join("c.txt"), "alpha").unwrap();
        fs::write(dir.join("node_modules/d.md"), "alpha").unwrap();
        let root = dir.to_str().unwrap();
        let mut files = list_folder(root).unwrap().files;
        files.sort();
        assert_eq!(files, ["a.md", "sub/b.MD"]);
        let r = search_folder(root, "ALPHA", 1, &AtomicU64::new(1)).unwrap();
        assert_eq!(r.files.iter().map(|f| f.file.as_str()).collect::<Vec<_>>(), ["a.md", "sub/b.MD"]);
        assert_eq!(r.files[1].hits[0].line, 1);
        assert!(search_folder(root, "alpha", 1, &AtomicU64::new(2)).unwrap().files.is_empty());
        fs::remove_dir_all(dir).unwrap();
    }
}
