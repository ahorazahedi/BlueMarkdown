/** Work that needs large libraries. Each library loads only when a document needs it. */
let katexModule: Promise<typeof import("katex")> | undefined;
let mermaidModule: Promise<typeof import("mermaid")> | undefined;
let highlightModule: Promise<typeof import("./highlight")> | undefined;

const loadKatex = () =>
  (katexModule ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([m]) => m));

const nextFrame = () => new Promise<void>((r) => setTimeout(r));

export const isDark = () => document.documentElement.dataset.theme === "dark";

async function math(root: HTMLElement, live: () => boolean): Promise<void> {
  const nodes = root.querySelectorAll<HTMLElement>(".math:not([data-done])");
  if (!nodes.length) return;
  const katex = (await loadKatex()).default;
  let started = performance.now();
  for (const el of nodes) {
    if (!live()) return;
    el.dataset.done = "";
    const tex = el.textContent ?? "";
    katex.render(tex, el, {
      displayMode: el.classList.contains("math-display"),
      throwOnError: false,
      trust: false,
      errorColor: "var(--danger)",
    });
    if (performance.now() - started > 12) {
      await nextFrame();
      started = performance.now();
    }
  }
}

async function code(el: HTMLElement): Promise<void> {
  if (el.dataset.done !== undefined) return;
  el.dataset.done = "";
  (await (highlightModule ??= import("./highlight"))).highlight(el);
}

let diagramId = 0;
let queue: Promise<unknown> = Promise.resolve();

/** Mermaid keeps global settings, so diagrams render one after another. */
function drawDiagram(source: string, dark: boolean): Promise<string> {
  const job = queue.then(async () => {
    const mermaid = (await (mermaidModule ??= import("mermaid"))).default;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: dark ? "dark" : "default",
      suppressErrorRendering: true,
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-body") || "sans-serif",
    });
    return (await mermaid.render(`diagram-${++diagramId}`, source)).svg;
  });
  queue = job.catch(() => {});
  return job;
}

async function diagram(el: HTMLElement): Promise<void> {
  const dark = isDark();
  const want = dark ? "dark" : "light";
  if (el.dataset.done === want) return;
  el.dataset.done = want;
  const source = (el.dataset.source ??= el.textContent ?? "");
  try {
    const svg = await drawDiagram(source, dark);
    if (el.dataset.done === want) el.innerHTML = svg;
  } catch (e) {
    const note = document.createElement("p");
    note.className = "diagram-error";
    note.textContent = `This diagram has an error: ${String((e as Error).message ?? e).split("\n")[0]}`;
    const pre = document.createElement("pre");
    pre.textContent = source;
    el.replaceChildren(note, pre);
  }
}

export interface Enhancer {
  /** Finishes all pending work, for PDF export. */
  all(): Promise<void>;
  /** Redraws diagrams after a theme change. */
  retheme(): void;
  stop(): void;
}

/** Colors code and draws diagrams shortly before they scroll into view. */
export function enhance(root: HTMLElement, scroller: HTMLElement): Enhancer {
  let live = true;
  const targets = () => root.querySelectorAll<HTMLElement>("pre > code[class*=language-], .diagram");
  const running = new Set<Promise<void>>();
  const run = (el: HTMLElement) => {
    const job = el.classList.contains("diagram") ? diagram(el) : code(el);
    running.add(job);
    void job.finally(() => running.delete(job));
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        observer.unobserve(e.target);
        run(e.target as HTMLElement);
      }
    },
    { root: scroller, rootMargin: "1200px 0px" },
  );
  const observe = () => targets().forEach((el) => observer.observe(el));
  observe();
  const mathDone = math(root, () => live);
  return {
    async all() {
      await mathDone;
      targets().forEach(run);
      // Includes jobs that scrolling started earlier and that are not finished yet.
      await Promise.all(running);
    },
    retheme() {
      root.querySelectorAll(".diagram").forEach((el) => observer.observe(el));
    },
    stop() {
      live = false;
      observer.disconnect();
    },
  };
}

/** The PDF is always light. In dark mode this adds light diagram copies that only print shows. */
export async function addPrintDiagrams(root: HTMLElement): Promise<() => void> {
  if (!isDark()) return () => {};
  const added: HTMLElement[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(".diagram[data-source]")) {
    if (!el.querySelector("svg")) continue;
    const copy = document.createElement("div");
    copy.className = "diagram-print";
    copy.innerHTML = await drawDiagram(el.dataset.source!, false);
    el.classList.add("has-print-copy");
    el.after(copy);
    added.push(copy);
  }
  return () => {
    for (const copy of added) {
      copy.previousElementSibling?.classList.remove("has-print-copy");
      copy.remove();
    }
  };
}
