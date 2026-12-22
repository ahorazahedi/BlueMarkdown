import { convertFileSrc, invoke } from "@tauri-apps/api/core";

export interface Face {
  file: string;
  style: string;
  weight: string;
  range?: string;
}
export interface Font {
  family: string;
  source: "google" | "custom";
  faces: Face[];
}
export interface Startup {
  settings: unknown;
  session: unknown;
  fonts: Font[];
  fonts_dir: string;
  pdf: string | null;
}
export interface Hit {
  line: number;
  before: string;
  hit: string;
  after: string;
}
export interface SearchResult {
  files: { file: string; hits: Hit[] }[];
  truncated: boolean;
}

export const api = {
  startup: () => invoke<Startup>("startup"),
  takePending: () => invoke<string[]>("take_pending"),
  saveSettings: (value: unknown) => invoke<void>("save_settings", { value }),
  saveSession: (value: unknown) => invoke<void>("save_session", { value }),
  readDoc: (path: string) => invoke<{ path: string; text: string }>("read_doc", { path }),
  isDir: (path: string) => invoke<boolean>("is_dir", { path }),
  allowImages: (paths: string[]) => invoke<void>("allow_images", { paths }),
  listFolder: (path: string) => invoke<{ root: string; files: string[]; truncated: boolean }>("list_folder", { path }),
  searchFolder: (root: string, query: string) => invoke<SearchResult>("search_folder", { root, query }),
  watchFiles: (paths: string[]) => invoke<void>("watch_files", { paths }),
  installGoogleFont: (family: string, axes: string) => invoke<Font>("install_google_font", { family, axes }),
  importFonts: (paths: string[]) => invoke<Font[]>("import_fonts", { paths }),
  removeFont: (family: string) => invoke<void>("remove_font", { family }),
  openLink: (url: string) => invoke<void>("open_link", { url }),
  reveal: (path: string) => invoke<void>("reveal", { path }),
  exportPdf: (path: string, paper: string) => invoke<void>("export_pdf", { path, paper }),
  quit: (code: number) => invoke<void>("quit", { code }),
  fileUrl: (path: string) => convertFileSrc(path),
};
