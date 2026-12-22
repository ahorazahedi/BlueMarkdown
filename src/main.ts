import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import { api } from "./api";
import { debounce, h, icon } from "./dom";
import { addPrintDiagrams, enhance, type Enhancer } from "./enhance";
import { FindBar } from "./find-bar";
import { applyFonts, initFonts } from "./fonts";
import { basename, dirname, isMarkdown, resolveLink } from "./paths";
import { blockAt, lineNearTop, makeChunks, Pin, readAnchor, type Anchor } from "./position";
import { render, type Heading } from "./render";
import { applySizes, loadSettings, stepZoom, type Settings } from "./settings";
import { SettingsPanel } from "./settings-panel";
import { Sidebar } from "./sidebar";

interface View {
  article: HTMLElement;
  headings: Heading[];
  enhancer: Enhancer;
  theme: string;
}
interface Tab {
  path: string;
  anchor: Anchor;
  view?: View;
}

const TOP: Anchor = { line: -1, share: 0 };
/** Rendered pages kept in memory. Other tabs keep only their path and position. */
const KEPT_VIEWS = 3;
const isMac = /Mac/.test(navigator.platform);
const mod = isMac ? "⌘" : "Ctrl+";
const extensions = ["md", "markdown", "mdown", "mkd", "mdx"];

let settings: Settings;
let tabs: Tab[] = [];
let active: Tab | undefined;
let recent: string[] = [];
let closed: { path: string; anchor: Anchor; at: number }[] = [];
let recentViews: Tab[] = [];
let sessionReady = false;
let loadId = 0;

// ---------- Layout ----------

const tabList = h("div", { class: "tabs", role: "tablist", "aria-label": "Open files" });
const button = (name: Parameters<typeof icon>[0], label: string, action: () => void) =>
  h("button", { class: "icon-button", title: label, "aria-label": label, onclick: action }, icon(name));
const sidebarButton = button("sidebar", `Sidebar (${mod}B)`, () => toggleSidebar());
const settingsButton = button("sliders", `Settings (${mod},)`, () => toggleSettings());
const exportButton = button("export", `Export as PDF (${mod}P)`, () => void exportPdf());
const bar = h("header", { class: "bar", "data-tauri-drag-region": true },
  sidebarButton, tabList, button("plus", `Open file (${mod}O)`, () => void pickFiles()),
  h("div", { class: "bar-space", "data-tauri-drag-region": true }), exportButton, settingsButton);
const scroller = h("main", { class: "scroller", tabindex: "0" });
const toastEl = h("div", { class: "toast", role: "status", hidden: true });
const pin = new Pin(scroller);

const find = new FindBar(() => active?.view?.article, (range) => scrollToRange(range), () => scroller.focus());
const sidebar = new Sidebar({
  open: (path) => void openPath(path),
  openHit: (path, line, query) => void openHit(path, line, query),
  goto: (id) => gotoId(id),
  pickFolder: () => void pickFolder(),
  viewChanged: (view) => {
    if (settings) change((s) => (s.sidebar.view = view));
  },
});
const resizer = h("div", { class: "resizer", role: "separator", "aria-orientation": "vertical" });
const panel = new SettingsPanel({ get: () => settings, change, close: () => toggleSettings(false) });
panel.el.hidden = true;

document.getElementById("app")!.append(
  bar,
  h("div", { class: "body" }, sidebar.el, resizer, h("div", { class: "reader" }, find.el, scroller), panel.el),
  toastEl,
);
document.documentElement.classList.toggle("mac", isMac);

let toastTimer = 0;
function toast(text: string, action?: { label: string; run: () => void }, ms = 4000): void {
  toastEl.replaceChildren(h("span", { dir: "auto" }, text));
  if (action) toastEl.append(h("button", { class: "link-button", onclick: action.run }, action.label));
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  if (ms) toastTimer = window.setTimeout(() => (toastEl.hidden = true), ms);
}

function setTitle(title: string): void {
  document.title = title;
  // macOS shows no title here, and setting one moves the window buttons out of place.
  if (!isMac) void getCurrentWindow().setTitle(title);
}

// ---------- Settings ----------

const systemDark = matchMedia("(prefers-color-scheme: dark)");
const persistSettings = debounce(300, () => void api.saveSettings(settings));

function applyTheme(): void {
  const theme = settings.theme === "system" ? (systemDark.matches ? "dark" : "light") : settings.theme;
  if (document.documentElement.dataset.theme === theme) return;
  document.documentElement.dataset.theme = theme;
  retheme();
}

function retheme(): void {
  const view = active?.view;
  const theme = document.documentElement.dataset.theme!;
  if (view && view.theme !== theme) {
    view.theme = theme;
    view.enhancer.retheme();
  }
}

function change(edit: (s: Settings) => void, fonts = false): void {
  const article = active?.view?.article;
  const anchor = article && readAnchor(scroller, article);
  edit(settings);
  applyTheme();
  applySizes(settings);
  if (fonts) applyFonts(settings);
  if (article && anchor) pin.holdAnchor(article, anchor);
  persistSettings();
}

function zoom(direction: 1 | -1 | 0): void {
  change((s) => (s.zoom = direction ? stepZoom(s.zoom, direction) : 1));
  if (!panel.el.hidden) panel.draw();
  toast(`Zoom ${Math.round(settings.zoom * 100)}%`, undefined, 1000);
}

function toggleSidebar(show = !settings.sidebar.open): void {
  change((s) => (s.sidebar.open = show));
  layoutSidebar();
}

function layoutSidebar(): void {
  sidebar.el.hidden = resizer.hidden = !settings.sidebar.open;
  sidebar.el.style.width = `${settings.sidebar.width}px`;
  sidebarButton.setAttribute("aria-pressed", String(settings.sidebar.open));
}

function toggleSettings(show = panel.el.hidden): void {
  const article = active?.view?.article;
  const anchor = article && readAnchor(scroller, article);
  if (show) panel.draw();
  panel.el.hidden = !show;
  settingsButton.setAttribute("aria-pressed", String(show));
  if (article && anchor) pin.holdAnchor(article, anchor);
  if (!show) scroller.focus();
}

resizer.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  resizer.setPointerCapture(e.pointerId);
  const move = (m: PointerEvent) => {
    settings.sidebar.width = Math.round(Math.min(480, Math.max(180, m.clientX)));
    layoutSidebar();
  };
  resizer.addEventListener("pointermove", move);
  resizer.addEventListener("lostpointercapture", () => {
    resizer.removeEventListener("pointermove", move);
    persistSettings();
  }, { once: true });
});

// ---------- Session ----------

const persistSession = debounce(400, () => {
  if (!sessionReady) return;
  capture();
  void api.saveSession({
    tabs: tabs.map(({ path, anchor }) => ({ path, anchor })),
    active: active ? tabs.indexOf(active) : -1,
    folder: sidebar.folder,
    recent,
  });
});

function capture(): void {
  if (active?.view) active.anchor = readAnchor(scroller, active.view.article);
}

// ---------- Tabs ----------

function drawTabs(): void {
  tabList.replaceChildren(...tabs.map((tab) =>
    h("div", { class: "tab", role: "tab", "aria-selected": String(tab === active), title: tab.path, tabindex: tab === active ? "0" : "-1",
      onpointerdown: (e: PointerEvent) => startTab(e, tab),
      onauxclick: (e: MouseEvent) => {
        if (e.button === 1) closeTab(tab);
      },
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          cycle(e.key === "ArrowRight" ? 1 : -1);
          (tabList.querySelector('[aria-selected="true"]') as HTMLElement)?.focus();
        }
      } },
      h("span", { class: "tab-name", dir: "auto" }, basename(tab.path)),
      h("button", { class: "tab-close", title: `Close (${mod}W)`, "aria-label": `Close ${basename(tab.path)}`, tabindex: "-1",
        onpointerdown: (e: Event) => e.stopPropagation(), onclick: () => closeTab(tab) }, icon("close")))));
  tabList.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  exportButton.disabled = !active;
  void api.watchFiles(tabs.map((t) => t.path));
}

/** Selects a tab, and lets the user drag it to a new place. */
function startTab(e: PointerEvent, tab: Tab): void {
  if (e.button !== 0) return;
  e.preventDefault();
  if (tab !== active) void activate(tab);
  const startX = e.clientX;
  let dragging = false;
  const move = (m: PointerEvent) => {
    if (!dragging && Math.abs(m.clientX - startX) < 6) return;
    dragging = true;
    const boxes = Array.from(tabList.children, (c) => c.getBoundingClientRect());
    const from = tabs.indexOf(tab);
    let to = boxes.findIndex((b) => m.clientX < b.left + b.width / 2);
    if (to < 0) to = tabs.length;
    if (to > from) to--;
    if (to === from) return;
    tabs.splice(from, 1);
    tabs.splice(to, 0, tab);
    drawTabs();
  };
  const up = () => {
    removeEventListener("pointermove", move);
    if (dragging) persistSession();
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up, { once: true });
}

function dropView(tab: Tab): void {
  tab.view?.enhancer.stop();
  tab.view?.article.remove();
  tab.view = undefined;
  recentViews = recentViews.filter((t) => t !== tab);
}

function closeTab(tab = active): void {
  if (!tab) return void getCurrentWindow().close();
  capture();
  const at = tabs.indexOf(tab);
  closed.push({ path: tab.path, anchor: tab.anchor, at });
  if (closed.length > 20) closed.shift();
  tabs.splice(at, 1);
  dropView(tab);
  if (tab === active) {
    active = undefined;
    const next = tabs[Math.min(at, tabs.length - 1)];
    if (next) return void activate(next);
    showWelcome();
  }
  drawTabs();
  persistSession();
}

function reopenTab(): void {
  const last = closed.pop();
  if (!last) return;
  const known = tabs.find((t) => t.path === last.path);
  if (known) return void activate(known);
  const tab: Tab = { path: last.path, anchor: last.anchor };
  tabs.splice(Math.min(last.at, tabs.length), 0, tab);
  void activate(tab);
}

function cycle(by: 1 | -1): void {
  if (tabs.length < 2 || !active) return;
  void activate(tabs[(tabs.indexOf(active) + by + tabs.length) % tabs.length]);
}

// ---------- Documents ----------

function buildView(text: string, path: string): View {
  const { body, headings } = render(text);
  const article = h("article", { class: "doc" });
  article.append(document.adoptNode(body));
  makeChunks(article);
  loadImages(article, dirname(path));
  return {
    article, headings, theme: document.documentElement.dataset.theme!,
    enhancer: enhance(article, scroller),
  };
}

/** Local images need a file address, and permission for exactly those files. */
function loadImages(article: HTMLElement, dir: string): void {
  const local: { el: Element; attr: string; path: string }[] = [];
  for (const el of article.querySelectorAll("img[src], source[src], source[srcset]")) {
    const attr = el.hasAttribute("srcset") ? "srcset" : "src";
    const src = el.getAttribute(attr)!.trim();
    if (/^(https?:|data:|\/\/)/i.test(src)) continue;
    el.removeAttribute(attr);
    local.push({ el, attr, path: resolveLink(dir, src.split(/\s+\d+(\.\d+)?[xw]/)[0]).path });
  }
  if (!local.length) return;
  void api.allowImages([...new Set(local.map((x) => x.path))]).then(() => {
    for (const { el, attr, path } of local) el.setAttribute(attr, api.fileUrl(path));
  });
}

async function activate(tab: Tab, then?: (view: View) => void): Promise<void> {
  capture();
  const id = ++loadId;
  active = tab;
  drawTabs();
  sidebar.setActive(tab.path);
  setTitle(basename(tab.path));
  if (!tab.view) {
    try {
      const doc = await api.readDoc(tab.path);
      if (id !== loadId) return;
      tab.view = buildView(doc.text, tab.path);
    } catch (e) {
      if (id === loadId) showError(tab, String(e));
      return;
    }
  }
  const view = tab.view;
  recentViews = [tab, ...recentViews.filter((t) => t !== tab)];
  for (const old of recentViews.slice(KEPT_VIEWS)) dropView(old);
  scroller.replaceChildren(view.article);
  retheme();
  sidebar.setOutline(view.headings);
  pin.holdAnchor(view.article, tab.anchor);
  recent = [tab.path, ...recent.filter((p) => p !== tab.path)].slice(0, 8);
  if (then) then(view);
  else {
    find.refresh();
    scroller.focus({ preventScroll: true });
  }
  trackHeading();
  persistSession();
}

function showError(tab: Tab, message: string): void {
  scroller.replaceChildren(h("div", { class: "notice" },
    h("h1", { dir: "auto" }, `Can't open ${basename(tab.path)}`),
    h("p", {}, message), h("p", { class: "dim", dir: "ltr" }, tab.path),
    h("div", { class: "actions" },
      h("button", { class: "button", onclick: () => void activate(tab) }, "Try again"),
      h("button", { class: "button", onclick: () => closeTab(tab) }, "Close tab"))));
  sidebar.setOutline([]);
}

function showWelcome(): void {
  setTitle("BlueMarkdown");
  sidebar.setActive("");
  sidebar.setOutline([]);
  find.close();
  scroller.replaceChildren(h("div", { class: "notice" },
    h("h1", {}, "Open a Markdown file"),
    h("p", {}, "Drop files or a folder anywhere in this window."),
    h("div", { class: "actions" },
      h("button", { class: "button primary", onclick: () => void pickFiles() }, "Open file"),
      h("button", { class: "button", onclick: () => void pickFolder() }, "Open folder")),
    recent.length
      ? h("section", { class: "recent" }, h("h2", {}, "Recent"),
          ...recent.map((path) => h("button", { class: "recent-row", title: path, onclick: () => void openPath(path) },
            h("bdi", {}, basename(path)), h("bdi", { class: "dim" }, dirname(path)))))
      : null));
}

async function reload(path: string): Promise<void> {
  const tab = tabs.find((t) => t.path === path);
  if (!tab) return;
  if (tab !== active) return dropView(tab);
  let text: string;
  try {
    text = (await api.readDoc(path)).text;
  } catch {
    if (tab.view) toast(`${basename(path)} was moved or deleted. You see the last version.`);
    return;
  }
  if (tab !== active) return dropView(tab);
  capture();
  dropView(tab);
  await showText(tab, text);
}

async function showText(tab: Tab, text: string): Promise<void> {
  const view = (tab.view = buildView(text, tab.path));
  recentViews = [tab, ...recentViews];
  scroller.replaceChildren(view.article);
  sidebar.setOutline(view.headings);
  pin.holdAnchor(view.article, tab.anchor);
  find.refresh();
  trackHeading();
}

async function openPath(path: string, then?: (view: View) => void): Promise<void> {
  if (await api.isDir(path)) return openFolder(path);
  let tab = tabs.find((t) => t.path === path);
  if (!tab) {
    // The real path keeps one tab per file, even through links.
    let text = "";
    try {
      const doc = await api.readDoc(path);
      path = doc.path;
      text = doc.text;
    } catch (e) {
      recent = recent.filter((p) => p !== path);
      return toast(`Can't open ${basename(path)}. ${e}`);
    }
    tab = tabs.find((t) => t.path === path);
    if (!tab) {
      tab = { path, anchor: TOP };
      tab.view = buildView(text, path);
      tabs.splice(active ? tabs.indexOf(active) + 1 : tabs.length, 0, tab);
    }
  }
  await activate(tab, then);
}

async function openFolder(path: string): Promise<void> {
  try {
    await sidebar.setFolder(path);
  } catch (e) {
    return toast(`Can't open this folder. ${e}`);
  }
  if (sidebar.view === "outline") sidebar.show("files");
  toggleSidebar(true);
  persistSession();
}

async function openHit(path: string, line: number, query: string): Promise<void> {
  await openPath(path, (view) => {
    const block = blockAt(view.article, line, true);
    if (!find.openAt(query, block) && block) scrollToEl(block, view.article);
  });
}

async function pickFiles(): Promise<void> {
  const paths = await open({ multiple: true, filters: [{ name: "Markdown", extensions }, { name: "All files", extensions: ["*"] }] });
  for (const path of paths ?? []) await openPath(path);
}

async function pickFolder(): Promise<void> {
  const path = await open({ directory: true });
  if (path) await openFolder(path);
}

// ---------- Moving around ----------

function scrollToEl(el: Element, article: HTMLElement): void {
  pin.hold(article, () => {
    scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 20;
  });
}

function scrollToRange(range: Range): void {
  const article = active?.view?.article;
  if (!article) return;
  pin.hold(article, () => {
    const view = scroller.getBoundingClientRect();
    // Matches inside wide code or tables can also be off to the side.
    const inner = range.startContainer.parentElement?.closest<HTMLElement>("pre, .table-wrap");
    let box = range.getBoundingClientRect();
    if (inner && inner.scrollWidth > inner.clientWidth) {
      const frame = inner.getBoundingClientRect();
      if (box.left < frame.left || box.right > frame.right) inner.scrollLeft += box.left - frame.left - frame.width / 3;
      box = range.getBoundingClientRect();
    }
    if (box.top < view.top + 60 || box.bottom > view.bottom - 60) scroller.scrollTop += box.top - view.top - view.height / 3;
  });
}

function gotoId(id: string): void {
  const article = active?.view?.article;
  if (!article) return;
  const at = (s: string) => article.querySelector(`[id="${CSS.escape(s)}"], a[name="${CSS.escape(s)}"]`);
  const el = at(id) ?? at(id.toLowerCase());
  if (el) scrollToEl(el, article);
}

let ticking = false;
function trackHeading(): void {
  const view = active?.view;
  if (!view) return;
  const line = lineNearTop(scroller, view.article);
  const list = view.headings;
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].line <= line) lo = mid + 1;
    else hi = mid;
  }
  sidebar.markHeading(list[lo - 1]?.id ?? "");
}

scroller.addEventListener("scroll", () => {
  if (!ticking) {
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      trackHeading();
    });
  }
  persistSession();
}, { passive: true });

scroller.addEventListener("click", (e) => {
  const link = (e.target as Element).closest?.("a[href], area[href]");
  if (!link) return;
  e.preventDefault();
  void followLink(link.getAttribute("href")!);
});
scroller.addEventListener("auxclick", (e) => {
  if ((e.target as Element).closest?.("a[href]")) e.preventDefault();
});

async function followLink(href: string): Promise<void> {
  if (!active) return;
  if (href.startsWith("#")) return gotoId(resolveLink("/", href).anchor);
  if (/^(https?:|mailto:)/i.test(href) || href.startsWith("//")) {
    return api.openLink(href.startsWith("//") ? `https:${href}` : href).catch((e) => toast(String(e)));
  }
  if (/^[a-z][a-z+.-]+:/i.test(href) && !/^file:/i.test(href)) return toast("This type of link is not supported.");
  const { path, anchor } = resolveLink(dirname(active.path), href);
  if (isMarkdown(path)) return openPath(path, () => (anchor ? gotoId(anchor) : scroller.focus({ preventScroll: true })));
  if (await api.isDir(path)) return openFolder(path);
  // Other files are shown in their folder, never started.
  return api.reveal(path).catch(() => toast(`Can't find ${basename(path)}.`));
}

// ---------- PDF ----------

async function writePdf(target: string): Promise<void> {
  const view = active!.view!;
  await view.enhancer.all();
  const images = Array.from(view.article.querySelectorAll("img"));
  await Promise.race([
    Promise.all(images.filter((i) => i.src && !i.complete).map((i) => new Promise((r) => (i.onload = i.onerror = r)))),
    new Promise((r) => setTimeout(r, 15_000)),
  ]);
  await document.fonts.ready;
  const cleanUp = await addPrintDiagrams(view.article);
  // WebKit prints blank pages until the window has loaded and painted once.
  if (document.readyState !== "complete") await new Promise((r) => addEventListener("load", r, { once: true }));
  await new Promise((r) => setTimeout(r, 500));
  try {
    await api.exportPdf(target, settings.paper);
  } finally {
    cleanUp();
  }
}

let exporting = false;
async function exportPdf(): Promise<void> {
  if (!active?.view || exporting) return;
  const path = active.path;
  const target = await save({
    defaultPath: path.replace(/\.[^./\\]+$/, "") + ".pdf",
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (!target || !active?.view) return;
  exporting = true;
  toast("Exporting PDF…", undefined, 0);
  try {
    await writePdf(target);
    toast(`Saved ${basename(target)}`, { label: "Show", run: () => void api.reveal(target) }, 8000);
  } catch (e) {
    toast(`The PDF was not saved. ${e}`, undefined, 8000);
  } finally {
    exporting = false;
  }
}

// ---------- Commands ----------

const commands: Record<string, () => void> = {
  open: () => void pickFiles(),
  "open-folder": () => void pickFolder(),
  "export-pdf": () => void exportPdf(),
  "close-tab": () => closeTab(),
  "reopen-tab": reopenTab,
  settings: () => toggleSettings(),
  find: () => active?.view && find.open(),
  "find-next": () => find.step(1),
  "find-prev": () => find.step(-1),
  "search-folder": () => {
    toggleSidebar(true);
    sidebar.focusSearch();
  },
  "zoom-in": () => zoom(1),
  "zoom-out": () => zoom(-1),
  "zoom-reset": () => zoom(0),
  "toggle-sidebar": () => toggleSidebar(),
  "show-outline": () => {
    toggleSidebar(true);
    sidebar.show("outline");
  },
  "next-tab": () => cycle(1),
  "prev-tab": () => cycle(-1),
};

/** Shortcuts outside macOS. On macOS the menu bar owns them. */
const keys: Record<string, string> = {
  o: "open", "shift+o": "open-folder", p: "export-pdf", w: "close-tab", "shift+t": "reopen-tab", ",": "settings",
  f: "find", g: "find-next", "shift+g": "find-prev", "shift+f": "search-folder", b: "toggle-sidebar",
  "shift+l": "show-outline",
  tab: "next-tab", "shift+tab": "prev-tab",
};

let zoomKeyAt = -1000;
function zoomKey(e: KeyboardEvent): string | undefined {
  if (e.key === "+" || e.key === "=" || e.code === "Equal" || e.code === "NumpadAdd") return "zoom-in";
  if (e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract") return "zoom-out";
  if (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0") return "zoom-reset";
  return undefined;
}

addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
    if (find.visible) find.close();
    else if (!panel.el.hidden) toggleSettings(false);
    return;
  }
  const main = isMac ? e.metaKey : e.ctrlKey;
  if (!main || e.altKey) return;
  if (/^[1-9]$/.test(e.key)) {
    e.preventDefault();
    const tab = e.key === "9" ? tabs.at(-1) : tabs[Number(e.key) - 1];
    if (tab && tab !== active) void activate(tab);
    return;
  }
  // Zoom keys are read here on every system, because "+" needs Shift on many keyboards
  // and the number pad has its own keys. A menu shortcut matches only one of these.
  const zoomTo = zoomKey(e);
  if (zoomTo) {
    e.preventDefault();
    zoomKeyAt = performance.now();
    commands[zoomTo]();
    return;
  }
  if (isMac) return;
  // On a Persian or other non-Latin layout, use the letter printed on the physical key.
  const letter = /^[\x20-\x7e]$|^Tab$/.test(e.key) ? e.key : e.code.replace(/^Key/, "").replace("Comma", ",");
  const command = keys[(e.shiftKey ? "shift+" : "") + letter.toLowerCase()];
  if (command) {
    e.preventDefault();
    commands[command]();
  }
});

let wheel = 0;
addEventListener("wheel", (e) => {
  if (!e.ctrlKey && !(isMac && e.metaKey)) return;
  e.preventDefault();
  wheel += e.deltaY;
  if (Math.abs(wheel) < 40) return;
  zoom(wheel < 0 ? 1 : -1);
  wheel = 0;
}, { passive: false });

addEventListener("focus", () => void sidebar.refresh());
systemDark.addEventListener("change", applyTheme);

// ---------- Start ----------

async function openPending(): Promise<void> {
  for (const path of await api.takePending()) await openPath(path);
}

async function start(): Promise<void> {
  const boot = await api.startup();
  settings = loadSettings(boot.settings);
  initFonts(boot.fonts, boot.fonts_dir);
  applyTheme();
  applySizes(settings);
  applyFonts(settings);
  sidebar.show(settings.sidebar.view);
  layoutSidebar();

  if (boot.pdf) {
    // Command-line export: `bluemarkdown file.md --pdf file.pdf`
    try {
      await openPending();
      if (!active?.view) throw new Error("No Markdown file to export.");
      await writePdf(boot.pdf);
      return void api.quit(0);
    } catch (e) {
      console.error(e);
      return void api.quit(1);
    }
  }

  const old = (boot.session ?? {}) as { tabs?: Tab[]; active?: number; folder?: string; recent?: string[] };
  recent = (old.recent ?? []).filter((p) => typeof p === "string");
  tabs = (old.tabs ?? []).filter((t) => typeof t?.path === "string").map((t) => ({
    path: t.path,
    anchor: typeof t.anchor?.line === "number" && typeof t.anchor.share === "number" ? t.anchor : TOP,
  }));

  await Promise.all([
    listen("open-pending", () => void openPending()),
    listen<string>("file-changed", (e) => void reload(e.payload)),
    listen<string>("menu", (e) => {
      // The page already handled this key press.
      if (e.payload.startsWith("zoom-") && performance.now() - zoomKeyAt < 150) return;
      commands[e.payload]?.();
    }),
    getCurrentWebview().onDragDropEvent(async ({ payload }) => {
      document.documentElement.classList.toggle("dropping", payload.type === "enter" || payload.type === "over");
      if (payload.type === "drop") for (const path of payload.paths) await openPath(path);
    }),
  ]);

  const pending = await api.takePending();
  const last = tabs[old.active ?? 0] ?? tabs[0];
  if (pending.length) {
    active = undefined;
    for (const path of pending) await openPath(path);
  } else if (last) await activate(last);
  if (!active) {
    showWelcome();
    drawTabs();
  }
  sessionReady = true;
  await getCurrentWindow().show();
  if (old.folder) void sidebar.setFolder(old.folder).catch(() => {});
  persistSession();
}

if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
  await (await import("./dev-mock")).install();
}
start().catch((e) => {
  scroller.replaceChildren(h("div", { class: "notice" }, h("h1", {}, "BlueMarkdown could not start"), h("p", {}, String(e))));
  void getCurrentWindow().show();
});
