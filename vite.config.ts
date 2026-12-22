import { defineConfig, type Plugin } from "vite";

/** KaTeX lists each font as woff2, woff and ttf. Every supported system reads woff2. */
const woff2Only: Plugin = {
  name: "katex-woff2-only",
  enforce: "pre",
  transform(code, id) {
    if (!/katex.*\.css/.test(id)) return;
    return code.replace(/,\s*url\([^)]+\.(?:woff|ttf)\)\s*format\(["'](?:woff|truetype)["']\)/g, "");
  },
};

export default defineConfig({
  plugins: [woff2Only],
  clearScreen: false,
  server: { port: 5183, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: { target: ["es2022", "safari15"], assetsInlineLimit: 0, chunkSizeWarningLimit: 4000, reportCompressedSize: false },
});
