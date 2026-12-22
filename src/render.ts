import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";
import footnote from "markdown-it-footnote";
import { mathPlugin } from "./markdown-math";
import { countWords, slugify } from "./text";

const md = new MarkdownIt({ html: true, linkify: true });
// Without this, "README.md" becomes a link, because .md is also a web domain ending.
md.linkify.set({ fuzzyLink: false });
// markdown-it refuses file: links. Clicks on them only open Markdown or show the file in its folder.
const validate = md.validateLink;
md.validateLink = (url) => /^file:/i.test(url.trim()) || validate(url);
md.use(footnote).use(mathPlugin);

// Every block remembers its source line. Reload, search results and zoom use it to keep position.
md.core.ruler.push("source_lines", (state) => {
  for (const t of state.tokens) {
    if (t.map && t.nesting >= 0) t.attrSet("data-line", String(t.map[0]));
    // Table alignment arrives as an inline style, which the sanitizer removes.
    const align = (t.type === "th_open" || t.type === "td_open") && /text-align:\s*(\w+)/.exec(String(t.attrGet("style") ?? ""));
    if (align) t.attrSet("align", align[1]);
  }
});

md.core.ruler.after("inline", "task_lists", (state) => {
  const { tokens } = state;
  for (let i = 2; i < tokens.length; i++) {
    if (tokens[i].type !== "inline" || tokens[i - 2].type !== "list_item_open") continue;
    const first = tokens[i].children?.[0];
    const mark = first?.type === "text" && /^\[([ xX])\](\s|$)/.exec(first.content);
    if (!first || !mark) continue;
    first.content = first.content.slice(mark[0].length);
    const box = new state.Token("html_inline", "", 0);
    box.content = `<input type="checkbox" disabled${mark[1] === " " ? "" : " checked"}> `;
    tokens[i].children!.unshift(box);
    tokens[i - 2].attrJoin("class", "task-item");
  }
});

md.renderer.rules.fence = (tokens, i) => {
  const t = tokens[i];
  const lang = t.info.trim().split(/[\s,{]/)[0].toLowerCase();
  const line = t.map ? ` data-line="${t.map[0]}"` : "";
  const code = md.utils.escapeHtml(t.content);
  if (lang === "math") return `<div class="math math-display" dir="ltr"${line}>${code}</div>\n`;
  if (lang === "mermaid") return `<div class="diagram" dir="ltr"${line}><pre><code>${code}</code></pre></div>\n`;
  const cls = lang ? ` class="language-${md.utils.escapeHtml(lang)}"` : "";
  return `<pre dir="ltr"${line}><code${cls}>${code}</code></pre>\n`;
};

export interface Heading {
  level: number;
  text: string;
  id: string;
  dir: string;
  /** Source line. */
  line: number;
}

export interface Rendered {
  body: DocumentFragment;
  headings: Heading[];
}

const FRONT_MATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

const PURIFY = {
  RETURN_DOM_FRAGMENT: true as const,
  FORBID_TAGS: ["style", "form", "button", "textarea", "select", "option", "dialog", "template"],
  FORBID_ATTR: ["style", "popover", "popovertarget", "autofocus", "tabindex", "contenteditable"],
  // The default list plus file: links. Clicks go through our own handler, never the page.
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|file|data):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$)|[a-z]:[\\/])/i,
};

export function render(source: string): Rendered {
  let text = source;
  let meta = "";
  const front = FRONT_MATTER.exec(source);
  if (front && /^[\w-]+\s*:/m.test(front[1])) {
    meta = `<details class="front-matter"><summary>Document properties</summary><pre dir="ltr"><code class="language-yaml">${md.utils.escapeHtml(front[1])}</code></pre></details>`;
    // Blank lines keep source line numbers correct.
    text = "\n".repeat(front[0].split("\n").length - 1) + source.slice(front[0].length);
  }
  const body = DOMPurify.sanitize(meta + md.render(text), PURIFY) as DocumentFragment;
  for (const input of body.querySelectorAll("input")) {
    if (input.type === "checkbox") input.disabled = true;
    else input.remove();
  }
  alerts(body);
  directions(body);
  tables(body);
  return { body, headings: headings(body) };
}

function alerts(root: DocumentFragment): void {
  for (const quote of root.querySelectorAll("blockquote")) {
    const p = quote.firstElementChild;
    const first = p?.firstChild;
    if (p?.tagName !== "P" || first?.nodeType !== 3) continue;
    const m = /^\[!(note|tip|important|warning|caution)\][ \t]*(\n|$)/i.exec(first.textContent!);
    if (!m) continue;
    first.textContent = first.textContent!.slice(m[0].length);
    if (!first.textContent && first.nextSibling?.nodeName === "BR") first.nextSibling.remove();
    const kind = m[1].toLowerCase();
    quote.classList.add("alert", `alert-${kind}`);
    const title = root.ownerDocument.createElement("p");
    title.className = "alert-title";
    title.textContent = kind[0].toUpperCase() + kind.slice(1);
    quote.prepend(title);
    if (!p.textContent!.trim() && !p.children.length) p.remove();
  }
}

const DIRECTED = "p,h1,h2,h3,h4,h5,h6,li,ul,ol,blockquote,table,td,th,dl,dt,dd,summary,details,figcaption,div,section";
const OPAQUE = new Set(["CODE", "PRE", "SCRIPT", "STYLE", "KBD"]);

/**
 * Sets direction per block from the majority of its words. `dir="auto"` looks only at the first
 * letter, so a Persian sentence that starts with an English name would run the wrong way.
 */
function directions(root: DocumentFragment): void {
  const counts = new Map<Element, [number, number]>();
  const walk = root.ownerDocument.createTreeWalker(root, 4 /* text */);
  while (walk.nextNode()) {
    const [rtl, ltr] = countWords(walk.currentNode.nodeValue!);
    if (!rtl && !ltr) continue;
    const path: Element[] = [];
    let skip = false;
    let passedList = false;
    for (let el = walk.currentNode.parentElement; el; el = el.parentElement) {
      if (OPAQUE.has(el.tagName) || el.classList.contains("math") || el.classList.contains("alert-title")) {
        skip = true;
        break;
      }
      // A nested list does not decide the direction of the item that holds it.
      if (!(passedList && el.tagName === "LI")) path.push(el);
      if (el.tagName === "UL" || el.tagName === "OL") passedList = true;
    }
    if (skip) continue;
    for (const el of path) {
      const c = counts.get(el);
      if (c) {
        c[0] += rtl;
        c[1] += ltr;
      } else counts.set(el, [rtl, ltr]);
    }
  }
  for (const el of root.querySelectorAll(DIRECTED)) {
    const c = counts.get(el);
    if (!c || el.hasAttribute("dir")) continue;
    el.setAttribute("dir", c[0] > 0 && c[0] >= c[1] ? "rtl" : "ltr");
  }
}

function tables(root: DocumentFragment): void {
  for (const table of root.querySelectorAll("table")) {
    const wrap = root.ownerDocument.createElement("div");
    wrap.className = "table-wrap";
    const line = table.getAttribute("data-line");
    if (line) wrap.setAttribute("data-line", line);
    const dir = table.getAttribute("dir");
    if (dir) wrap.setAttribute("dir", dir);
    table.replaceWith(wrap);
    wrap.append(table);
  }
}

function headings(root: DocumentFragment): Heading[] {
  const used = new Set<string>();
  let line = 0;
  for (const el of root.querySelectorAll("[id]")) used.add(el.id);
  return Array.from(root.querySelectorAll("h1,h2,h3,h4,h5,h6"), (h) => {
    const text = h.textContent!.trim();
    if (!h.id) {
      const base = slugify(text) || "section";
      let id = base;
      for (let n = 1; used.has(id); n++) id = `${base}-${n}`;
      used.add(id);
      h.id = id;
    }
    line = Number(h.closest("[data-line]")?.getAttribute("data-line") ?? line);
    return { line, level: Number(h.tagName[1]), text, id: h.id, dir: h.getAttribute("dir") ?? "ltr" };
  });
}
