use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// Watches the parent folders of open files, because many editors save by replacing the file.
pub struct FileWatcher {
    watcher: Option<RecommendedWatcher>,
    files: Arc<Mutex<HashSet<PathBuf>>>,
    dirs: HashSet<PathBuf>,
}

impl FileWatcher {
    pub fn new(app: AppHandle) -> Self {
        let files: Arc<Mutex<HashSet<PathBuf>>> = Default::default();
        let (tx, rx) = mpsc::channel::<PathBuf>();
        let wanted = files.clone();
        let watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
            let Ok(event) = event else { return };
            if event.kind.is_access() {
                return;
            }
            let wanted = wanted.lock().unwrap();
            for path in event.paths {
                if wanted.contains(&path) {
                    let _ = tx.send(path);
                }
            }
        })
        .ok();
        std::thread::spawn(move || {
            while let Ok(first) = rx.recv() {
                let mut changed = HashSet::from([first]);
                while let Ok(path) = rx.recv_timeout(Duration::from_millis(120)) {
                    changed.insert(path);
                }
                for path in changed {
                    let _ = app.emit("file-changed", path.to_string_lossy());
                }
            }
        });
        Self { watcher, files, dirs: HashSet::new() }
    }

    pub fn set(&mut self, paths: Vec<String>) {
        let paths: HashSet<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
        let dirs: HashSet<PathBuf> = paths.iter().filter_map(|p| p.parent().map(Into::into)).collect();
        *self.files.lock().unwrap() = paths;
        let Some(watcher) = &mut self.watcher else { return };
        for dir in self.dirs.difference(&dirs) {
            let _ = watcher.unwatch(dir);
        }
        let mut active: HashSet<PathBuf> = self.dirs.intersection(&dirs).cloned().collect();
        for dir in dirs.difference(&self.dirs) {
            if watcher.watch(dir, RecursiveMode::NonRecursive).is_ok() {
                active.insert(dir.clone());
            }
        }
        self.dirs = active;
    }
}
