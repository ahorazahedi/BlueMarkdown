import { h, icon } from "./dom";
import { pickFont } from "./font-picker";
import { fontLabel } from "./fonts";
import { defaults, type FontSlot, type Settings, type Theme } from "./settings";

interface Hooks {
  get(): Settings;
  /** `fonts` is true when font files must be applied again. */
  change(edit: (s: Settings) => void, fonts?: boolean): void;
  close(): void;
}

export class SettingsPanel {
  readonly el = h("aside", { class: "settings", "aria-label": "Settings" });

  constructor(private hooks: Hooks) {}

  draw(): void {
    const scroll = this.el.scrollTop;
    const openLevels = this.el.querySelector("details")?.open;
    const s = this.hooks.get();
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    const px = (v: number) => `${v} px`;
    const em = (v: number) => v.toFixed(2);

    this.el.replaceChildren(
      h("header", {}, h("h2", {}, "Settings"),
        h("button", { class: "icon-button", title: "Close settings", "aria-label": "Close settings", onclick: this.hooks.close }, icon("close"))),

      this.section("Page", (d) => {
        d.theme = defaults.theme;
        d.width = defaults.width;
        d.zoom = defaults.zoom;
      },
        this.choice<Theme>("Theme", s.theme, [["system", "System"], ["light", "Light"], ["sepia", "Sepia"], ["dark", "Dark"]], (d, v) => (d.theme = v)),
        this.slider("Zoom", s.zoom, 0.5, 3, 0.05, pct, (d, v) => (d.zoom = v)),
        this.slider("Column width", s.width || 1420, 400, 1420, 20, (v) => (v >= 1420 ? "Full" : px(v)), (d, v) => (d.width = v >= 1420 ? 0 : v))),

      this.section("Text", (d) => {
        d.body = structuredClone(defaults.body);
        d.fonts.body = "";
        d.fonts.persian = "";
      },
        this.font("Font", "body"),
        this.font("Persian font", "persian"),
        this.slider("Size", s.body.size, 10, 36, 0.5, px, (d, v) => (d.body.size = v)),
        this.slider("Line height", s.body.line, 1, 2.6, 0.05, em, (d, v) => (d.body.line = v)),
        this.slider("Paragraph spacing", s.body.space, 0, 3, 0.05, em, (d, v) => (d.body.space = v))),

      this.section("Headings", (d) => {
        d.heading = structuredClone(defaults.heading);
        d.fonts.heading = "";
      },
        this.font("Font", "heading"),
        this.slider("Size", this.headingScale(s), 0.5, 2, 0.05, pct, (d, v) => {
          d.heading.sizes = defaults.heading.sizes.map((x) => Math.round(x * v * 100) / 100);
        }, true),
        this.slider("Weight", s.heading.weight, 300, 900, 50, String, (d, v) => (d.heading.weight = v)),
        this.slider("Line height", s.heading.line, 0.9, 2.2, 0.05, em, (d, v) => (d.heading.line = v)),
        this.slider("Space above", s.heading.space, 0, 4, 0.1, em, (d, v) => (d.heading.space = v)),
        h("details", { open: openLevels },
          h("summary", {}, "Size of each level"),
          ...s.heading.sizes.map((v, i) =>
            this.slider(`Level ${i + 1}`, v, 0.6, 4, 0.05, pct, (d, x) => (d.heading.sizes[i] = x))))),

      this.section("Code", (d) => {
        d.code = structuredClone(defaults.code);
        d.fonts.code = "";
      },
        this.font("Font", "code"),
        this.slider("Size", s.code.size, 0.5, 1.6, 0.02, pct, (d, v) => (d.code.size = v)),
        this.slider("Line height", s.code.line, 1, 2.4, 0.05, em, (d, v) => (d.code.line = v)),
        this.toggle("Wrap long lines", s.code.wrap, (d, v) => (d.code.wrap = v))),

      this.section("Tables", (d) => (d.table = structuredClone(defaults.table)),
        this.slider("Size", s.table.size, 0.5, 1.6, 0.02, pct, (d, v) => (d.table.size = v)),
        this.slider("Cell spacing", s.table.pad, 0.1, 1.6, 0.05, em, (d, v) => (d.table.pad = v)),
        this.toggle("Fill column width", s.table.full, (d, v) => (d.table.full = v))),

      this.section("PDF", (d) => (d.paper = defaults.paper),
        this.choice<Settings["paper"]>("Paper", s.paper, [["a4", "A4"], ["letter", "Letter"]], (d, v) => (d.paper = v))),
    );
    this.el.scrollTop = scroll;
  }

  private headingScale = (s: Settings) => s.heading.sizes[0] / defaults.heading.sizes[0];

  private section(title: string, reset: (s: Settings) => void, ...rows: HTMLElement[]): HTMLElement {
    return h("section", {},
      h("div", { class: "section-head" }, h("h3", {}, title),
        h("button", { class: "link-button", "aria-label": `Reset ${title}`, onclick: () => {
          this.hooks.change(reset, true);
          this.draw();
        } }, "Reset")),
      ...rows);
  }

  private slider(label: string, value: number, min: number, max: number, step: number,
    format: (v: number) => string, set: (s: Settings, v: number) => void, redraw = false): HTMLElement {
    const out = h("output", {}, format(value));
    const input = h("input", { type: "range", min, max, step, value: String(value), "aria-label": label });
    const fill = () => input.style.setProperty("--fill", `${((Number(input.value) - min) / (max - min)) * 100}%`);
    fill();
    input.addEventListener("input", () => {
      const v = Number(input.value);
      out.textContent = format(v);
      fill();
      this.hooks.change((s) => set(s, v));
    });
    if (redraw) input.addEventListener("change", () => this.draw());
    return h("label", { class: "setting slider" }, h("span", {}, label), out, input);
  }

  private choice<T extends string>(label: string, value: T, options: [T, string][], set: (s: Settings, v: T) => void): HTMLElement {
    return h("div", { class: "setting stacked" }, h("span", {}, label),
      h("div", { class: "segments", role: "group", "aria-label": label },
        ...options.map(([id, text]) =>
          h("button", { class: "seg", "aria-pressed": String(id === value), onclick: () => {
            this.hooks.change((s) => set(s, id));
            this.draw();
          } }, text))));
  }

  private toggle(label: string, value: boolean, set: (s: Settings, v: boolean) => void): HTMLElement {
    const input = h("input", { type: "checkbox", checked: value });
    input.addEventListener("change", () => this.hooks.change((s) => set(s, input.checked)));
    return h("label", { class: "setting" }, h("span", {}, label), input);
  }

  private font(label: string, slot: FontSlot): HTMLElement {
    const value = this.hooks.get().fonts[slot];
    return h("div", { class: "setting" }, h("span", {}, label),
      h("button", { class: "button font-button", "aria-label": `${label}: ${fontLabel(slot, value)}`, onclick: () =>
        void pickFont(slot, value, (picked) => {
          this.hooks.change((s) => {
            if (picked !== undefined) s.fonts[slot] = picked;
          }, true);
          this.draw();
        }) }, fontLabel(slot, value)));
  }
}
