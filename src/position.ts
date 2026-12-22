/** Keeps the reading position while content above it changes size. */
export interface Anchor {
  line: number;
  /** How far the block has scrolled past the top, as a share of its height. */
  share: number;
}

const lineOf = (el: Element) => Number((el as HTMLElement).dataset.line ?? NaN);

const isChunk = (el: Element | undefined) => el?.classList.contains("chunk") ?? false;

/** The top-level block at a height (in px) below the top of the view. */
function blockAtHeight(scroller: HTMLElement, article: HTMLElement, offset: number): Element | undefined {
  const top = scroller.getBoundingClientRect().top + offset;
  let parent: Element = article;
  for (;;) {
    const kids = parent.children;
    let lo = 0;
    let hi = kids.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (kids[mid].getBoundingClientRect().bottom <= top) lo = mid + 1;
      else hi = mid;
    }
    if (isChunk(kids[lo])) {
      parent = kids[lo];
      continue;
    }
    while (lo > 0 && Number.isNaN(lineOf(kids[lo]))) lo--;
    return kids[lo];
  }
}

export function readAnchor(scroller: HTMLElement, article: HTMLElement): Anchor {
  if (scroller.scrollTop <= 0) return { line: -1, share: 0 };
  const el = blockAtHeight(scroller, article, 0);
  if (!el || Number.isNaN(lineOf(el))) return { line: -1, share: 0 };
  const box = el.getBoundingClientRect();
  return { line: lineOf(el), share: box.height ? (scroller.getBoundingClientRect().top - box.top) / box.height : 0 };
}

/** Source line of the block just below the top of the view, or -1. */
export function lineNearTop(scroller: HTMLElement, article: HTMLElement): number {
  const el = blockAtHeight(scroller, article, 40);
  return (el && lineOf(el)) || (el ? 0 : -1);
}

/** The last block that starts at or before a source line. `deep` also looks inside lists and quotes. */
export function blockAt(article: Element, line: number, deep = false): HTMLElement | undefined {
  let found: HTMLElement | undefined;
  for (const el of deep ? article.querySelectorAll<HTMLElement>("[data-line]:not(.chunk)") : article.children) {
    const n = lineOf(el);
    if (n > line) break;
    if (!Number.isNaN(n)) found = el as HTMLElement;
  }
  return found && isChunk(found) ? blockAt(found, line) : found;
}

/**
 * Groups the blocks of a long document. The browser skips layout for groups that are off screen.
 * One group per block would be slow, because each change makes the browser visit every sibling.
 */
export function makeChunks(article: HTMLElement): void {
  const blocks = Array.from(article.children);
  if (blocks.length < 300) return;
  // Emptying the parent first avoids thousands of slow single removals in WebKit.
  article.replaceChildren();
  const chunks: HTMLElement[] = [];
  let chunk: HTMLElement | undefined;
  for (const el of blocks) {
    const size = chunk?.children.length ?? 0;
    if (!chunk || size >= 120 || (size >= 40 && /^H[1-6]$/.test(el.tagName))) {
      chunk = document.createElement("div");
      chunk.className = "chunk";
      chunks.push(chunk);
    }
    const line = lineOf(el);
    if (!Number.isNaN(line)) chunk.dataset.line ??= String(line);
    chunk.append(el);
  }
  for (const c of chunks) c.style.containIntrinsicSize = `auto ${c.children.length * 52}px`;
  article.replaceChildren(...chunks);
}

export class Pin {
  private place: (() => void) | undefined;
  private timer = 0;
  private observer = new ResizeObserver(() => this.place?.());

  constructor(private scroller: HTMLElement) {
    for (const type of ["wheel", "pointerdown", "keydown", "touchstart"]) {
      addEventListener(type, () => this.release(), { passive: true, capture: true });
    }
  }

  /** Runs `place` now, and again whenever the content changes size, until the user scrolls. */
  hold(article: HTMLElement, place: () => void): void {
    this.release();
    this.place = place;
    place();
    requestAnimationFrame(() => this.place?.());
    this.observer.observe(article);
    this.timer = window.setTimeout(() => this.release(), 2500);
  }

  holdAnchor(article: HTMLElement, a: Anchor): void {
    this.hold(article, () => {
      const el = a.line < 0 ? undefined : blockAt(article, a.line);
      if (!el) return void (this.scroller.scrollTop = 0);
      const box = el.getBoundingClientRect();
      this.scroller.scrollTop += box.top - this.scroller.getBoundingClientRect().top + a.share * box.height;
    });
  }

  release(): void {
    this.place = undefined;
    clearTimeout(this.timer);
    this.observer.disconnect();
  }
}
