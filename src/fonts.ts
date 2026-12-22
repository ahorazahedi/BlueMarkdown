import vazirArabic from "@fontsource-variable/vazirmatn/files/vazirmatn-arabic-wght-normal.woff2?url";
import { api, type Font } from "./api";
import type { FontSlot, Settings } from "./settings";

export interface GoogleFont {
  /** name */ n: string;
  /** category */ c: string;
  /** upright weights */ w: number[];
  /** italic weights */ i: number[];
  /** variable weight range */ a?: [number, number];
  /** has Arabic script */ ar?: 1;
}

export const BUILT_IN: Record<string, { label: string; stack: string }> = {
  "sys:sans": { label: "System sans", stack: 'system-ui, -apple-system, "Segoe UI", Ubuntu, sans-serif' },
  "sys:serif": { label: "System serif", stack: 'ui-serif, "New York", Georgia, "Noto Serif", "DejaVu Serif", serif' },
  "sys:mono": { label: "System mono", stack: 'ui-monospace, "SF Mono", Menlo, Consolas, "Ubuntu Mono", "DejaVu Sans Mono", monospace' },
  "sys:vazirmatn": { label: "Vazirmatn", stack: "" },
  "sys:none": { label: "Same as text font", stack: "" },
};

export const DEFAULT_FONT: Record<FontSlot, string> = {
  heading: "sys:sans",
  body: "sys:sans",
  code: "sys:mono",
  persian: "sys:vazirmatn",
};

export const SLOT_BUILT_INS: Record<FontSlot, string[]> = {
  heading: ["sys:sans", "sys:serif", "sys:mono"],
  body: ["sys:sans", "sys:serif", "sys:mono"],
  code: ["sys:mono"],
  persian: ["sys:vazirmatn", "sys:none"],
};

/** Letters, digits and joiners of Arabic script. Everything else stays with the text font. */
const PERSIAN_RANGE = "U+0600-06FF, U+0750-077F, U+08A0-08FF, U+200C-200D, U+FB50-FDFF, U+FE70-FEFC";

let installed: Font[] = [];
let dir = "";

export function initFonts(list: Font[], fontsDir: string): void {
  installed = list;
  dir = fontsDir;
}
export const installedFonts = () => installed;
export function addFont(font: Font): void {
  installed = [...installed.filter((f) => f.family !== font.family), font];
}
export function dropFont(family: string): void {
  installed = installed.filter((f) => f.family !== family);
}

const quote = (s: string) => `"${s.replace(/["\\\n]/g, "")}"`;
const cssFamily = (family: string) => quote(`bm ${family}`);
const sep = () => (dir.includes("\\") ? "\\" : "/");

function faces(font: Font, name: string, range?: string): string {
  const list = range ? font.faces.filter((f) => !f.range || /U\+0?6/i.test(f.range)) : font.faces;
  return list
    .map((f) => {
      const url = api.fileUrl(dir + sep() + f.file);
      const r = range ?? f.range;
      return `@font-face{font-family:${name};font-style:${f.style};font-weight:${f.weight};font-display:swap;src:url("${url}")${r ? `;unicode-range:${r}` : ""}}`;
    })
    .join("\n");
}

export function fontLabel(slot: FontSlot, value: string): string {
  const id = value || DEFAULT_FONT[slot];
  return BUILT_IN[id]?.label ?? id;
}

/** CSS stack that shows a font in its own design. */
export function previewStack(id: string): string {
  if (id === "sys:vazirmatn") return '"bm-persian-default", sans-serif';
  return BUILT_IN[id]?.stack || (id.startsWith("sys:") ? "inherit" : `${cssFamily(id)}, sans-serif`);
}

/** The browser loads a font file only when a page uses it, so listing every font is cheap. */
export function applyFonts(s: Settings): void {
  let style = document.getElementById("font-faces");
  if (!style) {
    style = document.createElement("style");
    style.id = "font-faces";
    document.head.append(style);
  }
  const css = installed.map((f) => faces(f, cssFamily(f.family)));
  css.push(`@font-face{font-family:"bm-persian-default";font-weight:100 900;src:url("${vazirArabic}") format("woff2");unicode-range:${PERSIAN_RANGE}}`);

  const persian = s.fonts.persian || DEFAULT_FONT.persian;
  let prefix = "";
  if (persian === "sys:vazirmatn") prefix = '"bm-persian-default", ';
  else if (persian !== "sys:none") {
    const font = installed.find((f) => f.family === persian);
    if (font) {
      css.push(faces(font, '"bm-persian"', PERSIAN_RANGE));
      prefix = '"bm-persian", ';
    }
  }
  const text = css.join("\n");
  if (style.textContent !== text) style.textContent = text;

  const root = document.documentElement.style;
  for (const slot of ["heading", "body", "code"] as const) {
    const id = s.fonts[slot] || DEFAULT_FONT[slot];
    const fallback = BUILT_IN[DEFAULT_FONT[slot]].stack;
    const own = BUILT_IN[id]?.stack ?? (installed.some((f) => f.family === id) ? `${cssFamily(id)}, ${fallback}` : fallback);
    root.setProperty(`--font-${slot}`, prefix + own);
  }
}

let catalog: Promise<GoogleFont[]> | undefined;
export const googleFonts = () =>
  (catalog ??= import("./assets/google-fonts.json").then((m) => m.default as unknown as GoogleFont[]));

/** Builds the css2 axis list. Google rejects any weight that the font does not have. */
export function axesFor(f: GoogleFont): string {
  if (f.a) {
    const range = `${f.a[0]}..${f.a[1]}`;
    if (f.i.length && f.w.length) return `ital,wght@0,${range};1,${range}`;
    return f.w.length ? `wght@${range}` : `ital,wght@1,${range}`;
  }
  const pick = (list: number[]) => {
    const near = (t: number) => list.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
    return list.length ? [...new Set([near(400), near(700)])].sort((a, b) => a - b) : [];
  };
  const up = pick(f.w);
  const it = pick(f.i);
  if (!it.length) return `wght@${up.join(";")}`;
  return `ital,wght@${[...up.map((w) => `0,${w}`), ...it.map((w) => `1,${w}`)].join(";")}`;
}
