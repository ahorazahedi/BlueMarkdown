import { open } from "@tauri-apps/plugin-dialog";
import { api } from "./api";
import { h, icon } from "./dom";
import {
  addFont, axesFor, BUILT_IN, DEFAULT_FONT, dropFont, googleFonts, installedFonts, previewStack, SLOT_BUILT_INS,
  type GoogleFont,
} from "./fonts";
import type { FontSlot } from "./settings";

const TITLES: Record<FontSlot, string> = {
  heading: "Heading font", body: "Text font", code: "Code font", persian: "Persian font",
};
const LIMIT = 60;

/** `changed` runs after a pick, and also when the set of installed fonts changes. */
export async function pickFont(slot: FontSlot, current: string, changed: (value: string | undefined) => void): Promise<void> {
  let selected = current || DEFAULT_FONT[slot];
  const catalog = await googleFonts();
  const usable = catalog.filter((f) => (slot === "persian" ? f.ar : slot === "code" ? f.c === "Monospace" : true));

  const input = h("input", {
    type: "search", class: "field", placeholder: "Search fonts", "aria-label": "Search fonts", spellcheck: "false",
  });
  const list = h("div", { class: "font-list" });
  const status = h("p", { class: "dialog-status", role: "status" });
  const dialog = h("dialog", { class: "dialog", "aria-label": TITLES[slot] },
    h("header", {}, h("h2", {}, TITLES[slot]),
      h("button", { class: "icon-button", "aria-label": "Close", title: "Close", onclick: () => dialog.close() }, icon("close"))),
    h("div", { class: "dialog-search" }, input,
      h("button", { class: "button", onclick: importFiles }, "Add font files")),
    list, status);

  const choose = (id: string) => {
    selected = id;
    changed(id);
    draw();
  };

  async function importFiles(): Promise<void> {
    const paths = await open({ multiple: true, filters: [{ name: "Fonts", extensions: ["ttf", "otf", "woff", "woff2"] }] });
    if (!paths?.length) return;
    try {
      const added = await api.importFonts(paths);
      added.forEach(addFont);
      status.textContent = "";
      choose(added[0].family);
    } catch (e) {
      status.textContent = String(e);
    }
  }

  async function install(f: GoogleFont, row: HTMLButtonElement): Promise<void> {
    row.disabled = true;
    status.textContent = `Downloading ${f.n}…`;
    try {
      addFont(await api.installGoogleFont(f.n, axesFor(f)));
      status.textContent = "";
      choose(f.n);
    } catch (e) {
      row.disabled = false;
      status.textContent = String(e);
    }
  }

  async function remove(family: string): Promise<void> {
    try {
      await api.removeFont(family);
    } catch (e) {
      status.textContent = String(e);
      return;
    }
    dropFont(family);
    if (selected === family) choose(DEFAULT_FONT[slot]);
    else {
      changed(undefined);
      draw();
    }
  }

  function draw(): void {
    const query = input.value.trim().toLowerCase();
    const has = (s: string) => s.toLowerCase().includes(query);
    const sample = slot === "persian" ? "نمونه متن فارسی ۱۲۳" : slot === "code" ? "let sum = a + b;" : "The quick brown fox";
    const mine = [
      ...SLOT_BUILT_INS[slot].map((id) => ({ id, label: BUILT_IN[id].label, note: "" })),
      ...installedFonts().map((f) => ({ id: f.family, label: f.family, note: f.source === "google" ? "Google Fonts" : "Your file" })),
    ].filter((x) => has(x.label));
    const names = new Set(installedFonts().map((f) => f.family));
    const matches = usable.filter((f) => has(f.n) && !names.has(f.n));
    list.replaceChildren(
      ...(mine.length ? [h("h3", {}, "On this computer")] : []),
      ...mine.map((x) =>
        h("div", { class: "font-row" },
          h("button", { class: "font-pick", "aria-pressed": String(x.id === selected), onclick: () => choose(x.id) },
            h("span", {}, x.label, x.note ? h("small", {}, x.note) : null),
            h("span", { class: "font-sample", dir: slot === "persian" ? "rtl" : "ltr", style: `font-family:${previewStack(x.id)}` },
              x.id === "sys:none" ? "" : sample)),
          x.note ? h("button", { class: "icon-button", title: `Remove ${x.label}`, "aria-label": `Remove ${x.label}`, onclick: () => remove(x.id) }, icon("close")) : null)),
      ...(matches.length ? [h("h3", {}, "Google Fonts")] : []),
      ...matches.slice(0, LIMIT).map((f) => {
        const row = h("button", { class: "font-pick", onclick: () => install(f, row) }, h("span", {}, f.n), h("span", { class: "dim" }, f.c));
        return h("div", { class: "font-row" }, row);
      }),
      ...(matches.length > LIMIT ? [h("p", { class: "dim more" }, `${matches.length - LIMIT} more. Type a name to narrow the list.`)] : []),
      ...(!mine.length && !matches.length ? [h("p", { class: "dim more" }, `No font matches “${input.value.trim()}”.`)] : []),
    );
  }

  input.addEventListener("input", () => {
    draw();
    list.scrollTop = 0;
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  draw();
  dialog.showModal();
  input.focus();
}
