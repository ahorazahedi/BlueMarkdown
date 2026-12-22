//! macOS menu bar. Other systems use the toolbar and keyboard shortcuts handled in the page.
use tauri::menu::{AboutMetadata, Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Wry};

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let item = |id: &str, text: &str, keys: &str| {
        let b = MenuItemBuilder::with_id(id, text);
        if keys.is_empty() { b } else { b.accelerator(keys) }.build(app)
    };
    let main = SubmenuBuilder::new(app, "BlueMarkdown")
        .about(Some(AboutMetadata::default()))
        .separator()
        .item(&item("settings", "Settings…", "Cmd+,")?)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let file = SubmenuBuilder::new(app, "File")
        .item(&item("open", "Open…", "Cmd+O")?)
        .item(&item("open-folder", "Open Folder…", "Cmd+Shift+O")?)
        .separator()
        .item(&item("export-pdf", "Export as PDF…", "Cmd+P")?)
        .separator()
        .item(&item("close-tab", "Close Tab", "Cmd+W")?)
        .item(&item("reopen-tab", "Reopen Closed Tab", "Cmd+Shift+T")?)
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&item("find", "Find in Page…", "Cmd+F")?)
        .item(&item("find-next", "Find Next", "Cmd+G")?)
        .item(&item("find-prev", "Find Previous", "Cmd+Shift+G")?)
        .item(&item("search-folder", "Search in Folder…", "Cmd+Shift+F")?)
        .build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("zoom-in", "Zoom In", "Cmd+=")?)
        .item(&item("zoom-out", "Zoom Out", "Cmd+-")?)
        .item(&item("zoom-reset", "Actual Size", "Cmd+0")?)
        .separator()
        .item(&item("toggle-sidebar", "Toggle Sidebar", "Cmd+B")?)
        .item(&item("show-outline", "Show Outline", "Cmd+Shift+L")?)
        .separator()
        .fullscreen()
        .build()?;
    let window = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .separator()
        .item(&item("next-tab", "Next Tab", "Ctrl+Tab")?)
        .item(&item("prev-tab", "Previous Tab", "Ctrl+Shift+Tab")?)
        .build()?;
    MenuBuilder::new(app).items(&[&main, &file, &edit, &view, &window]).build()
}
