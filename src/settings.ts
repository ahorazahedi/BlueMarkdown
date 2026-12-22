export type Theme = "system" | "light" | "dark" | "sepia";
export type FontSlot = "heading" | "body" | "code" | "persian";

export interface Settings {
  theme: Theme;
  zoom: number;
  /** Text column in px. 0 means the full window. */
  width: number;
  /** A font family, one of the built-in ids, or "" for the default. */
  fonts: Record<FontSlot, string>;
  body: { size: number; line: number; space: number };
  heading: { sizes: number[]; weight: number; line: number; space: number };
  code: { size: number; line: number; wrap: boolean };
  table: { size: number; pad: number; full: boolean };
  paper: "a4" | "letter";
  sidebar: { open: boolean; width: number; view: "files" | "outline" | "search" };
}

export const defaults: Settings = {
  theme: "system",
  zoom: 1,
  width: 740,
  fonts: { heading: "", body: "", code: "", persian: "" },
  body: { size: 17, line: 1.65, space: 1 },
  heading: { sizes: [2, 1.5, 1.25, 1.1, 1, 0.9], weight: 650, line: 1.25, space: 1.7 },
  code: { size: 0.86, line: 1.55, wrap: false },
  table: { size: 0.93, pad: 0.5, full: false },
  paper: "a4",
  sidebar: { open: true, width: 250, view: "files" },
};

type Json = Record<string, unknown>;

/** Copies saved values over the defaults, but only where the type matches. */
function merge<T>(base: T, saved: unknown): T {
  if (Array.isArray(base)) {
    return (Array.isArray(saved) ? base.map((b, i) => (typeof saved[i] === typeof b ? saved[i] : b)) : [...base]) as T;
  }
  if (typeof base === "object" && base !== null) {
    const from = (typeof saved === "object" && saved !== null ? saved : {}) as Json;
    return Object.fromEntries(Object.entries(base).map(([k, v]) => [k, merge(v, from[k])])) as T;
  }
  return typeof saved === typeof base ? (saved as T) : base;
}

export const loadSettings = (saved: unknown): Settings => merge(defaults, saved);

export const ZOOM_STEPS = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export function stepZoom(zoom: number, direction: 1 | -1): number {
  const next = direction > 0 ? ZOOM_STEPS.find((z) => z > zoom + 0.001) : ZOOM_STEPS.findLast((z) => z < zoom - 0.001);
  return next ?? zoom;
}

/** Writes all sizes to CSS variables. The stylesheet does the rest, with no re-render. */
export function applySizes(s: Settings): void {
  const root = document.documentElement.style;
  const set = (name: string, value: string | number) => root.setProperty(`--${name}`, String(value));
  set("zoom", s.zoom);
  set("width", s.width ? `${s.width}px` : "none");
  set("body-size", `${s.body.size}px`);
  set("body-line", s.body.line);
  set("body-space", `${s.body.space}em`);
  s.heading.sizes.forEach((v, i) => set(`h${i + 1}`, `${v}em`));
  set("heading-weight", s.heading.weight);
  set("heading-line", s.heading.line);
  set("heading-space", s.heading.space);
  set("code-size", `${s.code.size}em`);
  set("code-line", s.code.line);
  set("code-wrap", s.code.wrap ? "pre-wrap" : "pre");
  set("table-size", `${s.table.size}em`);
  set("table-pad", `${s.table.pad}em`);
  set("table-width", s.table.full ? "100%" : "auto");
}
