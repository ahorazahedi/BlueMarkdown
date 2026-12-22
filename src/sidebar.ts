import { api, type SearchResult } from "./api";
import { debounce, h, icon } from "./dom";
import { basename, dirname, join } from "./paths";
import type { Heading } from "./render";

type View = "files" | "outline" | "search";

interface Hooks {
  open(path: string): void;
  openHit(path: string, line: number, query: string): void;
  goto(id: string): void;
  pickFolder(): void;
  viewChanged(view: View): void;
}

interface Dir {
  dirs: Map<string, Dir>;
  files: string[];
}

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export class Sidebar {
  readonly el: HTMLElement;
  private panels: Record<View, HTMLElement>;
  private buttons: Record<View, HTMLButtonElement>;
  private tree = h("div", { class: "tree", role: "tree", "aria-label": "Files" });
  private outline = h("nav", { class: "outline", "aria-label": "Outline" });
  private input = h("input", {
    type: "search", class: "field", placeholder: "Search in folder", "aria-label": "Search in folder",
    spellcheck: "false", dir: "auto",
  });
  private results = h("div", { class: "results" });
  private folderName = h("button", { class: "folder-name", dir: "auto", onclick: () => this.hooks.pickFolder() });
  private root = "";
  private files: string[] = [];
  private openDirs = new Set<string>();
  private active = "";
  private searchId = 0;
  view: View = "files";

  constructor(private hooks: Hooks) {
    const tab = (view: View, label: string) =>
      h("button", { class: "seg", role: "tab", onclick: () => this.show(view) }, label);
    this.buttons = { files: tab("files", "Files"), outline: tab("outline", "Outline"), search: tab("search", "Search") };
    this.panels = {
      files: h("div", { class: "panel", role: "tabpanel" },
        h("div", { class: "folder-bar" }, this.folderName,
          h("button", { class: "icon-button", title: "Refresh file list", "aria-label": "Refresh file list", onclick: () => this.refresh() }, icon("refresh"))),
        this.tree),
      outline: h("div", { class: "panel", role: "tabpanel" }, this.outline),
      search: h("div", { class: "panel", role: "tabpanel" }, h("div", { class: "search-bar" }, this.input), this.results),
    };
    this.el = h("aside", { class: "sidebar", "aria-label": "Sidebar" },
      h("div", { class: "segments", role: "tablist" }, ...Object.values(this.buttons)),
      ...Object.values(this.panels));
    this.input.addEventListener("input", debounce(180, () => this.search()));
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        this.results.querySelector<HTMLElement>("button.hit")?.focus();
      }
    });
    for (const list of [this.tree, this.results, this.outline]) list.addEventListener("keydown", moveFocus);
    this.show("files");
    this.drawTree();
  }

  show(view: View): void {
    this.view = view;
    for (const v of ["files", "outline", "search"] as const) {
      this.panels[v].hidden = v !== view;
      this.buttons[v].setAttribute("aria-selected", String(v === view));
    }
    this.hooks.viewChanged(view);
  }

  focusSearch(): void {
    this.show("search");
    this.input.focus();
    this.input.select();
  }

  get folder(): string {
    return this.root;
  }

  async setFolder(path: string): Promise<void> {
    const list = await api.listFolder(path);
    this.root = list.root;
    this.files = list.files;
    this.openDirs.clear();
    this.reveal(this.active);
    this.drawTree();
    void this.search();
  }

  async refresh(): Promise<void> {
    if (!this.root) return;
    const root = this.root;
    try {
      const { files } = await api.listFolder(root);
      if (root !== this.root || files.length === this.files.length && files.every((f, i) => f === this.files[i])) return;
      this.files = files;
    } catch {
      this.files = [];
    }
    this.drawTree();
  }

  setActive(path: string): void {
    if (path === this.active) return;
    this.active = path;
    this.reveal(path);
    this.drawTree();
  }

  /** Opens the parent folders of a file in the tree. */
  private reveal(path: string): void {
    const file = this.files.find((f) => join(this.root, f) === path);
    if (!file) return;
    const parts = file.split("/");
    for (let i = 1; i < parts.length; i++) this.openDirs.add(parts.slice(0, i).join("/"));
  }

  private drawTree(): void {
    this.folderName.textContent = this.root ? basename(this.root) : "";
    this.folderName.title = `${this.root}\nClick to open another folder`;
    this.folderName.parentElement!.hidden = !this.root;
    if (!this.root || !this.files.length) {
      this.tree.replaceChildren(
        h("div", { class: "empty" },
          h("p", {}, this.root ? "This folder has no Markdown files." : "Open a folder to browse its Markdown files."),
          h("button", { class: "button", onclick: this.hooks.pickFolder }, "Open folder")));
      return;
    }
    const top: Dir = { dirs: new Map(), files: [] };
    for (const file of this.files) {
      const parts = file.split("/");
      parts.pop();
      let dir = top;
      for (const p of parts) {
        let next = dir.dirs.get(p);
        if (!next) dir.dirs.set(p, (next = { dirs: new Map(), files: [] }));
        dir = next;
      }
      dir.files.push(file);
    }
    const rows: HTMLElement[] = [];
    // Only open folders create rows, so a folder with thousands of files stays fast.
    const add = (dir: Dir, prefix: string, depth: number) => {
      for (const name of [...dir.dirs.keys()].sort(order.compare)) {
        const key = prefix + name;
        const open = this.openDirs.has(key);
        rows.push(h("button", {
          class: "row row-dir", role: "treeitem", "aria-expanded": String(open), "aria-level": depth + 1,
          style: `--depth:${depth}`,
          onclick: () => {
            if (open) this.openDirs.delete(key);
            else this.openDirs.add(key);
            const at = rows.findIndex((r) => r.dataset.key === key);
            this.drawTree();
            (this.tree.children[at] as HTMLElement | undefined)?.focus();
          },
          "data-key": key,
        }, icon("right"), h("span", { dir: "auto" }, name)));
        if (open) add(dir.dirs.get(name)!, `${key}/`, depth + 1);
      }
      for (const file of dir.files.sort(order.compare)) {
        const path = join(this.root, file);
        rows.push(h("button", {
          class: "row", role: "treeitem", "aria-level": depth + 1, "aria-selected": String(path === this.active),
          style: `--depth:${depth}`, title: file, onclick: () => this.hooks.open(path),
        }, h("span", { dir: "auto" }, basename(file))));
      }
    };
    add(top, "", 0);
    this.tree.replaceChildren(...rows);
    this.tree.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }

  setOutline(headings: Heading[]): void {
    if (!headings.length) {
      this.outline.replaceChildren(h("div", { class: "empty" }, h("p", {}, "This document has no headings.")));
      return;
    }
    const min = Math.min(...headings.map((x) => x.level));
    this.outline.replaceChildren(...headings.map((x) =>
      h("button", {
        class: "row", style: `--depth:${x.level - min}`, dir: x.dir, "data-id": x.id, title: x.text,
        onclick: () => this.hooks.goto(x.id),
      }, h("span", {}, x.text || "Untitled"))));
  }

  markHeading(id: string): void {
    const old = this.outline.querySelector('[aria-current="true"]');
    if ((old as HTMLElement | null)?.dataset.id === id) return;
    old?.removeAttribute("aria-current");
    const row = id ? this.outline.querySelector(`[data-id="${CSS.escape(id)}"]`) : null;
    row?.setAttribute("aria-current", "true");
    if (this.view === "outline") row?.scrollIntoView({ block: "nearest" });
  }

  private async search(): Promise<void> {
    const id = ++this.searchId;
    const query = this.input.value.trim();
    const say = (text: string) => this.results.replaceChildren(h("div", { class: "empty" }, h("p", {}, text)));
    if (!this.root) {
      this.results.replaceChildren(h("div", { class: "empty" }, h("p", {}, "Open a folder to search all its Markdown files."),
        h("button", { class: "button", onclick: this.hooks.pickFolder }, "Open folder")));
      return;
    }
    if (!query) return this.results.replaceChildren();
    let found: SearchResult;
    try {
      found = await api.searchFolder(this.root, query);
    } catch (e) {
      if (id === this.searchId) say(String(e));
      return;
    }
    if (id !== this.searchId) return;
    if (!found.files.length) return say(`Nothing found for “${query}”.`);
    const total = found.files.reduce((n, f) => n + f.hits.length, 0);
    this.results.replaceChildren(
      h("p", { class: "count", role: "status" },
        found.truncated ? `Showing the first ${total} lines` : `${total} ${total === 1 ? "line" : "lines"} in ${found.files.length} ${found.files.length === 1 ? "file" : "files"}`),
      ...found.files.map((f) => {
        const path = join(this.root, f.file);
        const folder = f.file.includes("/") ? dirname(`/${f.file}`).slice(1) : "";
        return h("section", {},
          h("h3", { title: f.file }, h("bdi", {}, basename(f.file)), folder ? h("bdi", { class: "dim" }, folder) : null),
          ...f.hits.map((x) =>
            h("button", { class: "hit", dir: "auto", onclick: () => this.hooks.openHit(path, x.line, query) },
              x.before, h("mark", {}, x.hit), x.after)));
      }));
  }
}

function moveFocus(e: KeyboardEvent): void {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const list = Array.from((e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button"));
  const next = list[list.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1)];
  if (next) {
    e.preventDefault();
    next.focus();
  }
}
