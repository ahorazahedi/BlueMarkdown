// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { findRanges } from "../src/find";
import { blockAt, makeChunks } from "../src/position";
import { resolveLink } from "../src/paths";
import { render } from "../src/render";
import { fold } from "../src/text";

const html = (src: string) => {
  const div = document.createElement("div");
  div.append(render(src).body);
  return div;
};

describe("render", () => {
  it("renders tables, tasks and footnotes", () => {
    const d = html("|a|b|\n|-|-|\n|1|2|\n\n- [x] done\n- [ ] open\n\nx[^1]\n\n[^1]: note");
    expect(d.querySelectorAll(".table-wrap td")).toHaveLength(2);
    const boxes = d.querySelectorAll<HTMLInputElement>(".task-item input");
    expect(Array.from(boxes, (b) => b.checked)).toEqual([true, false]);
    expect(d.querySelector(".footnotes")?.textContent).toContain("note");
  });

  it("keeps table alignment", () => {
    expect(html("|a|b|\n|:-:|-:|\n|1|2|").querySelector("td:last-child")!.getAttribute("align")).toBe("right");
  });

  it("removes scripts and unsafe markup", () => {
    const d = html(
      '<script>x()</script><img src=x onerror="x()"><a href="javascript:x()">j</a><iframe src="https://e.x"></iframe>' +
        '<form><button>b</button></form><p style="position:fixed">s</p><input type="password">\n\n[l](javascript:x)',
    );
    expect(d.innerHTML).not.toMatch(/<script|"javascript|onerror|iframe|<form|<button|style=|password/);
  });

  it("keeps safe links and images", () => {
    const d = html('[a](b.md#c) [w](https://e.x) [f](file:///x/y.md) ![i](../p/i.png) <img src="i 2.png" width="40">');
    expect(Array.from(d.querySelectorAll("a"), (a) => a.getAttribute("href"))).toEqual([
      "b.md#c", "https://e.x", "file:///x/y.md",
    ]);
    expect(d.querySelectorAll("img[src]")).toHaveLength(2);
    expect(d.querySelector("img[width]")).not.toBeNull();
  });

  it("does not turn file names into links", () => {
    expect(html("See README.md now").querySelector("a")).toBeNull();
    expect(html("See https://e.x now").querySelector("a")).not.toBeNull();
  });

  it("finds math but not prices", () => {
    const math = (s: string) => Array.from(html(s).querySelectorAll(".math"), (m) => m.textContent);
    expect(math("a $x^2$ b")).toEqual(["x^2"]);
    expect(math("costs $5 and $10 today")).toEqual([]);
    expect(math("from $5 to $x")).toEqual([]);
    expect(math("$$\na < b\n$$")).toEqual(["a < b"]);
    expect(math("```math\nx\n```")[0]?.trim()).toBe("x");
    expect(math("\\(a_b\\) and \\[c\\]")).toEqual(["a_b", "c"]);
    expect(math("`$x$` \\$y$")).toEqual([]);
    expect(math("$a\\$b$")).toEqual(["a\\$b"]);
  });

  it("sets direction per block", () => {
    const d = html(
      "سلام دنیا\n\nHello world\n\nReact یک کتابخانه است\n\nThe word سلام means hello\n\n- مورد اول\n- مورد دوم\n  - nested english item\n\n|نام|سن|\n|-|-|\n|علی|۲۰|\n\n```js\nx\n```",
    );
    expect(Array.from(d.querySelectorAll(":scope > p"), (p) => p.getAttribute("dir"))).toEqual(["rtl", "ltr", "rtl", "ltr"]);
    expect(d.querySelector(":scope > ul")!.getAttribute("dir")).toBe("rtl");
    expect(d.querySelector("ul ul")!.getAttribute("dir")).toBe("ltr");
    expect(d.querySelector("ul > li:nth-child(2)")!.getAttribute("dir")).toBe("rtl");
    expect(d.querySelector("table")!.getAttribute("dir")).toBe("rtl");
    expect(d.querySelector("pre")!.getAttribute("dir")).toBe("ltr");
  });

  it("makes unique heading ids, including Persian", () => {
    const { headings } = render("# نصب برنامه\n\n## API & Use\n\n## API & Use");
    expect(headings.map((h) => h.id)).toEqual(["نصب-برنامه", "api--use", "api--use-1"]);
  });

  it("keeps source lines after front matter", () => {
    const d = html("---\ntitle: x\n---\n# Head\n\ntext");
    expect(d.querySelector(".front-matter")?.textContent).toContain("title: x");
    expect(d.querySelector("h1")!.getAttribute("data-line")).toBe("3");
    expect(html("---\n\ntext\n\n---").querySelector(".front-matter")).toBeNull();
  });

  it("renders alerts and diagrams", () => {
    const d = html("> [!WARNING]\n> Careful\n\n```mermaid\ngraph TD; A-->B\n```");
    expect(d.querySelector(".alert-warning")!.textContent).toMatch(/Warning\s*Careful/);
    expect(d.querySelector(".diagram")!.textContent).toContain("A-->B");
  });
});

describe("find", () => {
  it("matches across inline marks, not across blocks", () => {
    const d = html("Some **bold** text\n\nnext part\nwraps here");
    document.body.append(d);
    expect(findRanges(d, "BOLD TEXT").map(String)).toEqual(["bold text"]);
    expect(findRanges(d, "text next")).toHaveLength(0);
    expect(findRanges(d, "part wraps")).toHaveLength(1);
    expect(findRanges(html("كتاب"), "کتاب")).toHaveLength(1);
  });
  it("keeps length when folding", () => {
    for (const s of ["İSTANBUL", "ẞß", "كي"]) expect(fold(s)).toHaveLength(s.length);
  });
});

describe("paths", () => {
  it("resolves links", () => {
    expect(resolveLink("/a/b", "../c%20d.md#x%20y")).toEqual({ path: "/a/c d.md", anchor: "x y" });
    expect(resolveLink("/a", "file:///z/q.md").path).toBe("/z/q.md");
    expect(resolveLink("C:\\a\\b", "../c/d.md").path).toBe("C:\\a\\c\\d.md");
    expect(resolveLink("C:\\a", "file:///D:/q.md").path).toBe("D:\\q.md");
    expect(resolveLink("/", "a.md").path).toBe("/a.md");
  });
});

describe("long documents", () => {
  it("groups blocks and still finds them by source line", () => {
    const article = document.createElement("article");
    article.append(render(Array.from({ length: 200 }, (_, i) => `## H${i}\n\ntext ${i}`).join("\n\n")).body);
    const text = article.textContent!.replace(/\s+/g, "");
    makeChunks(article);
    expect(article.children.length).toBeLessThan(12);
    expect(article.textContent!.replace(/\s+/g, "")).toBe(text);
    expect(blockAt(article, 150 * 4 + 3)!.textContent).toBe("text 150");
  });
});
