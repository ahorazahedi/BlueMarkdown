import { fold } from "./text";

const BLOCK = "p,li,h1,h2,h3,h4,h5,h6,td,th,pre,blockquote,summary,dt,dd,div,figcaption";
const MAX = 5000;
const highlights = () => (globalThis.CSS as { highlights?: Map<string, unknown> } | undefined)?.highlights;

/** Finds text across inline formatting, but not across separate blocks. */
export function findRanges(root: HTMLElement, query: string): Range[] {
  const needle = fold(query);
  if (!needle.trim()) return [];
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = "";
  let block: Element | null = null;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode as Text;
    const parent = node.parentElement!;
    if (parent.closest("style,.katex-mathml,.diagram-print")) continue;
    const own = parent.closest(BLOCK);
    if (own !== block) {
      text += "\n";
      block = own;
    }
    nodes.push(node);
    starts.push(text.length);
    text += node.data;
  }
  // A soft line break in the source shows as a space.
  const hay = fold(text).replace(/\n/g, (_, at: number) => (starts.includes(at + 1) ? "\u0000" : " "));
  const locate = (at: number): [Text, number] => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= at) lo = mid;
      else hi = mid - 1;
    }
    return [nodes[lo], at - starts[lo]];
  };
  const out: Range[] = [];
  for (let at = hay.indexOf(needle); at >= 0 && out.length < MAX; at = hay.indexOf(needle, at + needle.length)) {
    const range = document.createRange();
    range.setStart(...locate(at));
    const [last, offset] = locate(at + needle.length - 1);
    range.setEnd(last, offset + 1);
    out.push(range);
  }
  return out;
}

type Marks = Set<Range>;
let marks: { all: Marks; now: Marks } | undefined;

/** Reuses the same two highlights. WebKitGTK does not repaint the old text of a replaced one. */
function getMarks(): typeof marks {
  const h = highlights();
  if (!marks && h && "Highlight" in globalThis) {
    marks = { all: new Highlight() as unknown as Marks, now: new Highlight() as unknown as Marks };
    h.set("find", marks.all);
    h.set("find-current", marks.now);
  }
  return marks;
}

export function paint(all: Range[], current: Range | undefined): void {
  const m = getMarks();
  if (m) {
    m.all.clear();
    m.now.clear();
    for (const range of all) if (range !== current) m.all.add(range);
    if (current) m.now.add(current);
  } else {
    // Older web engines: select the current match instead.
    const selection = getSelection();
    selection?.removeAllRanges();
    if (current) selection?.addRange(current);
  }
}

export const clearPaint = () => paint([], undefined);
