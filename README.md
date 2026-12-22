<h1><img src="docs/banner.png" alt="BlueMarkdown, created with love by the BlueDopamine team" width="100%"></h1>

A light, fast Markdown viewer for macOS, Ubuntu and Windows.

- **Rendering:** GitHub-style tables, task lists, footnotes and alerts, highlighted code, LaTeX math, Mermaid diagrams.
- **Persian and other right-to-left text:** each paragraph, list and table gets its own direction.
- **Tabs,** folder sidebar, outline, find in page, search across a folder, and session restore.
- **Live reload** when another editor saves the file.
- **Your sizes:** zoom, plus separate size, font and spacing for text, headings, code and tables.
- **Your fonts:** any Google Font (downloaded once, then offline) or your own TTF, OTF, WOFF and WOFF2 files. Persian text has its own font setting.
- **PDF export** with selectable text, on A4 or Letter paper.

## Install

Installers are not signed, so the system warns you the first time.

- **macOS:** open the `.dmg` and drag the app to Applications. At the first start macOS blocks it. Go to System Settings, Privacy & Security, and choose Open Anyway.
- **Ubuntu 22.04 or newer:** `sudo apt install ./BlueMarkdown_*.deb`, or make the AppImage executable and run it.
- **Windows:** run the installer. If SmartScreen appears, choose More info, then Run anyway.

## Shortcuts

Use `Cmd` on macOS and `Ctrl` on Ubuntu and Windows.

| Action | Keys |
|---|---|
| Open file / folder | `Cmd O` / `Cmd Shift O` |
| Find in page / search folder | `Cmd F` / `Cmd Shift F` |
| Next / previous match | `Cmd G` / `Cmd Shift G` |
| Zoom in, out, reset | `Cmd +`, `Cmd -`, `Cmd 0` |
| Close / reopen tab | `Cmd W` / `Cmd Shift T` |
| Next / previous tab | `Ctrl Tab` / `Ctrl Shift Tab` |
| Go to tab 1 to 8, last tab | `Cmd 1` to `Cmd 8`, `Cmd 9` |
| Sidebar / outline / settings | `Cmd B` / `Cmd Shift L` / `Cmd ,` |
| Export as PDF | `Cmd P` |

## Command line

```bash
bluemarkdown notes.md docs/              # open files and a folder
bluemarkdown notes.md --pdf notes.pdf    # export without opening the app
```

On macOS the program is `BlueMarkdown.app/Contents/MacOS/bluemarkdown`.

## Good to know

- Folder lists and search skip hidden folders, `node_modules`, `target`, `venv` and `__pycache__`.
- Scripts in Markdown files never run. Links to other local files show them in the file manager and never start them.
- There is no telemetry. The app connects to Google only when you download a font. Images that a document links from the web load from their own servers.

## Build from source

You need Node 22+, Rust, and the [Tauri system packages](https://v2.tauri.app/start/prerequisites/).

```bash
npm ci
npm run tauri dev      # run
npm test               # test rendering
npm run tauri build    # make installers for this system
```

`npm run dev` opens the interface in a normal browser with sample files and a simulated backend.

## License

MIT. The bundled Vazirmatn font uses the SIL Open Font License.
