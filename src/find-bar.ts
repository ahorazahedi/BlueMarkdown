import { h, icon } from "./dom";
import { clearPaint, findRanges, paint } from "./find";

export class FindBar {
  readonly el: HTMLElement;
  private input = h("input", {
    type: "text", class: "field", placeholder: "Find in page", "aria-label": "Find in page", spellcheck: "false", dir: "auto",
  });
  private count = h("span", { class: "find-count", role: "status" });
  private ranges: Range[] = [];
  private at = 0;

  constructor(private root: () => HTMLElement | undefined, private scrollTo: (r: Range) => void, private closed: () => void) {
    this.el = h("div", { class: "find-bar", role: "search", hidden: true }, this.input, this.count,
      h("button", { class: "icon-button", title: "Previous match", "aria-label": "Previous match", onclick: () => this.step(-1) }, icon("up")),
      h("button", { class: "icon-button", title: "Next match", "aria-label": "Next match", onclick: () => this.step(1) }, icon("down")),
      h("button", { class: "icon-button", title: "Close", "aria-label": "Close find", onclick: () => this.close() }, icon("close")));
    this.input.addEventListener("input", () => this.run());
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.step(e.shiftKey ? -1 : 1);
      }
    });
  }

  get visible(): boolean {
    return !this.el.hidden;
  }

  open(): void {
    const selected = String(getSelection() ?? "").trim();
    this.el.hidden = false;
    if (selected && !selected.includes("\n") && selected.length < 200) this.input.value = selected;
    this.input.focus();
    this.input.select();
    this.run();
  }

  /** Shows matches for a folder search result. Returns false when the page text has no match. */
  openAt(query: string, from: Element | undefined): boolean {
    this.el.hidden = false;
    this.input.value = query;
    this.run(from);
    return this.ranges.length > 0;
  }

  close(): void {
    if (!this.visible) return;
    this.el.hidden = true;
    this.ranges = [];
    clearPaint();
    this.closed();
  }

  /** Searches again after the page changed, without scrolling. */
  refresh(): void {
    if (!this.visible) return;
    this.collect();
    this.at = Math.min(this.at, Math.max(0, this.ranges.length - 1));
    this.draw();
  }

  step(by: 1 | -1): void {
    if (!this.visible) return this.open();
    if (!this.ranges.length) return;
    this.at = (this.at + by + this.ranges.length) % this.ranges.length;
    this.draw();
    this.scrollTo(this.ranges[this.at]);
  }

  private collect(): void {
    const root = this.root();
    this.ranges = root ? findRanges(root, this.input.value) : [];
  }

  private run(from?: Element): void {
    this.collect();
    this.at = 0;
    const root = this.root();
    if (from) {
      const start = document.createRange();
      start.selectNodeContents(from);
      this.at = Math.max(0, this.ranges.findIndex((r) => r.compareBoundaryPoints(Range.START_TO_START, start) >= 0));
    } else if (root) {
      // Start from the part of the page that is on screen.
      const top = root.parentElement!.getBoundingClientRect().top;
      const next = this.ranges.length < 1000 ? this.ranges.findIndex((r) => r.getBoundingClientRect().top >= top) : 0;
      this.at = Math.max(0, next);
    }
    this.draw();
    if (this.ranges.length) this.scrollTo(this.ranges[this.at]);
  }

  private draw(): void {
    paint(this.ranges, this.ranges[this.at]);
    this.count.textContent = !this.input.value ? "" : this.ranges.length ? `${this.at + 1} of ${this.ranges.length}` : "No results";
  }
}
