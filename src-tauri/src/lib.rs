mod files;
mod fonts;
#[cfg(target_os = "macos")]
mod menu;
mod pdf;
mod watch;

use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Paths to open. macOS can send these before setup has run or the page is ready,
/// so they wait here until the page collects them.
static PENDING: Mutex<Vec<String>> = Mutex::new(Vec::new());

struct App {
    pdf: Option<String>,
    search: AtomicU64,
    watcher: Mutex<watch::FileWatcher>,
}

#[derive(Serialize)]
struct Startup {
    settings: Value,
    session: Value,
    fonts: Vec<fonts::Font>,
    fonts_dir: String,
    /// Set by `--pdf`: export the opened file here, then quit.
    pdf: Option<String>,
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn fonts_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("fonts"))
}

fn read_json(path: &Path) -> Value {
    std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null)
}

/// Turns command-line arguments into absolute paths and an optional `--pdf` target.
fn parse_args(args: &[String], cwd: &Path) -> (Vec<String>, Option<String>) {
    let mut paths = vec![];
    let mut pdf = None;
    let mut it = args.iter().skip(1);
    while let Some(arg) = it.next() {
        if arg == "--pdf" {
            pdf = it.next().map(|p| cwd.join(p).to_string_lossy().into_owned());
        } else if !arg.starts_with('-') {
            paths.push(cwd.join(arg).to_string_lossy().into_owned());
        }
    }
    (paths, pdf)
}

fn queue_open(app: &AppHandle, paths: Vec<String>) {
    PENDING.lock().unwrap().extend(paths);
    let _ = app.emit("open-pending", ());
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[tauri::command(async)]
fn startup(app: AppHandle, state: State<App>) -> Result<Startup, String> {
    let dir = data_dir(&app)?;
    let fonts_dir = fonts_dir(&app)?;
    Ok(Startup {
        settings: read_json(&dir.join("settings.json")),
        session: read_json(&dir.join("session.json")),
        fonts: fonts::list(&fonts_dir),
        fonts_dir: fonts_dir.to_string_lossy().into_owned(),
        pdf: state.pdf.clone(),
    })
}

#[tauri::command]
fn take_pending() -> Vec<String> {
    std::mem::take(&mut *PENDING.lock().unwrap())
}

#[tauri::command(async)]
fn save_settings(app: AppHandle, value: Value) -> Result<(), String> {
    files::write_atomic(&data_dir(&app)?.join("settings.json"), value.to_string().as_bytes())
}

#[tauri::command(async)]
fn save_session(app: AppHandle, value: Value) -> Result<(), String> {
    files::write_atomic(&data_dir(&app)?.join("session.json"), value.to_string().as_bytes())
}

#[tauri::command(async)]
fn read_doc(path: String) -> Result<files::Doc, String> {
    files::read_doc(&path)
}

#[tauri::command(async)]
fn is_dir(path: String) -> bool {
    Path::new(&path).is_dir()
}

/// Lets the page display these image files. Anything that is not an image is refused.
#[tauri::command(async)]
fn allow_images(app: AppHandle, paths: Vec<String>) {
    let scope = app.asset_protocol_scope();
    for path in paths.iter().map(Path::new) {
        if files::is_image(path) {
            // Check the real target too, so a link named .png cannot expose another file type.
            if dunce::canonicalize(path).is_ok_and(|real| files::is_image(&real)) {
                let _ = scope.allow_file(path);
            }
        }
    }
}

#[tauri::command(async)]
fn list_folder(path: String) -> Result<files::Listing, String> {
    files::list_folder(&path)
}

#[tauri::command(async)]
fn search_folder(state: State<App>, root: String, query: String) -> Result<files::SearchResult, String> {
    let id = state.search.fetch_add(1, Ordering::Relaxed) + 1;
    files::search_folder(&root, &query, id, &state.search)
}

#[tauri::command(async)]
fn watch_files(state: State<App>, paths: Vec<String>) {
    state.watcher.lock().unwrap().set(paths);
}

#[tauri::command(async)]
fn install_google_font(app: AppHandle, family: String, axes: String) -> Result<fonts::Font, String> {
    fonts::install_google(&fonts_dir(&app)?, &family, &axes)
}

#[tauri::command(async)]
fn import_fonts(app: AppHandle, paths: Vec<String>) -> Result<Vec<fonts::Font>, String> {
    fonts::import(&fonts_dir(&app)?, &paths)
}

#[tauri::command(async)]
fn remove_font(app: AppHandle, family: String) -> Result<(), String> {
    fonts::remove(&fonts_dir(&app)?, &family)
}

/// Opens a web or mail link in the system's default app.
#[tauri::command(async)]
fn open_link(url: String) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if !["http://", "https://", "mailto:"].iter().any(|p| lower.starts_with(p)) {
        return Err("Only web and mail links can be opened.".into());
    }
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Shows a file in the file manager. Linked files are never launched.
#[tauri::command(async)]
fn reveal(path: String) -> Result<(), String> {
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn export_pdf(window: WebviewWindow, path: String, paper: String) -> Result<(), String> {
    let (tx, rx) = mpsc::channel();
    let size = pdf::paper(&paper);
    let target = PathBuf::from(&path);
    window.with_webview(move |w| pdf::export(w, path, size, tx)).map_err(|e| e.to_string())?;
    rx.recv_timeout(Duration::from_secs(180)).map_err(|_| "The PDF export did not finish.".to_string())??;
    match std::fs::metadata(&target) {
        Ok(m) if m.len() > 0 => Ok(()),
        _ => Err("The PDF file was not written.".into()),
    }
}

#[tauri::command]
fn quit(app: AppHandle, code: i32) {
    app.exit(code);
}

fn create_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("BlueMarkdown")
        .inner_size(1120.0, 780.0)
        .min_inner_size(480.0, 360.0)
        // The page shows the window once theme and fonts are applied, which avoids a white flash.
        .visible(false)
        .on_navigation(|url| {
            matches!(url.scheme(), "tauri" | "about")
                || matches!(url.host_str(), Some("tauri.localhost") | Some("localhost"))
        });
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(16.0, 24.0));
    builder.build()
}

pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let cwd = std::env::current_dir().unwrap_or_default();
    let (paths, pdf) = parse_args(&args, &cwd);
    let mut builder = tauri::Builder::default();
    if pdf.is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            queue_open(app, parse_args(&args, Path::new(&cwd)).0);
        }));
    }
    #[cfg(target_os = "macos")]
    {
        builder = builder.menu(menu::build).on_menu_event(|app, event| {
            let _ = app.emit("menu", event.id().as_ref());
        });
    }
    PENDING.lock().unwrap().extend(paths);
    builder
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            startup, take_pending, save_settings, save_session, read_doc, is_dir, allow_images,
            list_folder, search_folder, watch_files, install_google_font, import_fonts, remove_font,
            open_link, reveal, export_pdf, quit
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            app.manage(App {
                pdf: pdf.clone(),
                search: AtomicU64::new(0),
                watcher: Mutex::new(watch::FileWatcher::new(handle.clone())),
            });
            let window = create_window(&handle)?;
            // If the page fails to start, show the window anyway.
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(4));
                let _ = window.show();
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("BlueMarkdown could not start")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                let paths = urls
                    .iter()
                    .filter_map(|u| u.to_file_path().ok())
                    .map(|p| p.to_string_lossy().into_owned())
                    .collect();
                queue_open(_app, paths);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_arguments() {
        let args: Vec<String> = ["app", "a.md", "-psn_0_1", "--pdf", "o.pdf", "/x/b.md"].map(String::from).into();
        let (paths, pdf) = parse_args(&args, Path::new("/w"));
        // Windows joins with a backslash. Comparing as paths accepts both separators.
        assert_eq!(paths.iter().map(Path::new).collect::<Vec<_>>(), [Path::new("/w/a.md"), Path::new("/x/b.md")]);
        assert_eq!(pdf.as_deref().map(Path::new), Some(Path::new("/w/o.pdf")));
    }
}
