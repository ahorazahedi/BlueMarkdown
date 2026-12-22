/** Fakes the Rust side so the page can run in a normal browser during development. */
import { mockConvertFileSrc, mockIPC, mockWindows } from "@tauri-apps/api/mocks";

export async function install(): Promise<void> {
  const files: Record<string, string> = {};
  for (const [path, load] of Object.entries(import.meta.glob("../samples/**/*.md", { query: "?raw", import: "default" }))) {
    files[path.replace("../samples", "/samples")] = (await load()) as string;
  }
  mockWindows("main");
  mockConvertFileSrc("macos");
  const store = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null");
  mockIPC((cmd, raw) => {
    const args = (raw ?? {}) as Record<string, any>;
    switch (cmd) {
      case "startup":
        return { settings: store("settings"), session: store("session"), fonts: [], fonts_dir: "/fonts", pdf: null };
      case "take_pending": return store("session")?.tabs?.length ? [] : ["/samples/welcome.md"];
      case "save_settings": return localStorage.setItem("settings", JSON.stringify(args.value));
      case "save_session": return localStorage.setItem("session", JSON.stringify(args.value));
      case "read_doc":
        if (!(args.path in files)) throw "No such file";
        return { path: args.path, text: files[args.path] };
      case "is_dir": return args.path === "/samples";
      case "list_folder": return { root: "/samples", files: Object.keys(files).map((f) => f.slice(9)), truncated: false };
      case "search_folder": {
        const q = String(args.query).toLowerCase();
        const found = Object.entries(files).map(([file, text]) => ({
          file: file.slice(9),
          hits: text.split("\n").flatMap((l, line) => {
            const at = l.toLowerCase().indexOf(q);
            return at < 0 ? [] : [{ line, before: l.slice(Math.max(0, at - 30), at), hit: l.slice(at, at + q.length), after: l.slice(at + q.length) }];
          }),
        }));
        return { files: found.filter((f) => f.hits.length), truncated: false };
      }
      case "plugin:dialog|open": return args.options?.directory ? "/samples" : ["/samples/welcome.md"];
      case "plugin:event|listen": return 1;
      default: return null;
    }
  });
}
