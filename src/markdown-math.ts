import type { MarkdownIt } from "markdown-it";

/**
 * Finds `$x$`, `$$x$$`, `\(x\)` and `\[x\]`. Output is a placeholder that KaTeX fills later,
 * so documents without math never load KaTeX.
 */
export function mathPlugin(md: MarkdownIt): void {
  const esc = md.utils.escapeHtml;

  md.inline.ruler.before("escape", "math", (state, silent) => {
    const { src, pos, posMax } = state;
    let open = "";
    if (src[pos] === "$") open = src[pos + 1] === "$" ? "$$" : "$";
    else if (src.startsWith("\\(", pos)) open = "\\(";
    else if (src.startsWith("\\[", pos)) open = "\\[";
    if (!open) return false;
    const close = open === "\\(" ? "\\)" : open === "\\[" ? "\\]" : open;
    const start = pos + open.length;
    let end = start;
    for (;;) {
      end = src.indexOf(close, end);
      if (end < 0 || end >= posMax) return false;
      let slashes = 0;
      if (close[0] === "$") while (src[end - 1 - slashes] === "\\") slashes++;
      if (slashes % 2 === 0) break;
      end++;
    }
    const tex = src.slice(start, end);
    if (!tex.trim()) return false;
    // Pandoc's rules keep prices such as "$5 and $10" as text.
    if (open === "$" && (/^\s|\s$/.test(tex) || /\d/.test(src[end + 1] ?? ""))) return false;
    if (!silent) {
      const token = state.push("math_inline", "", 0);
      token.content = tex.trim();
      token.meta = { display: open === "$$" || open === "\\[" };
    }
    state.pos = end + close.length;
    return true;
  });

  md.block.ruler.before(
    "fence",
    "math_block",
    (state, startLine, endLine, silent) => {
      if (state.sCount[startLine] - state.blkIndent >= 4) return false;
      const lineAt = (n: number) => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]);
      const first = lineAt(startLine).trim();
      const close = first.startsWith("$$") ? "$$" : first.startsWith("\\[") ? "\\]" : "";
      if (!close) return false;
      const body: string[] = [];
      let line = startLine;
      let rest = first.slice(2);
      for (;;) {
        const at = rest.indexOf(close);
        if (at >= 0) {
          if (rest.slice(at + 2).trim()) return false; // Text follows, so the inline rule handles it.
          body.push(rest.slice(0, at));
          break;
        }
        body.push(rest);
        line++;
        if (line >= endLine || state.sCount[line] < state.blkIndent) return false;
        rest = lineAt(line);
      }
      if (silent) return true;
      const token = state.push("math_block", "", 0);
      token.block = true;
      token.content = body.join("\n").trim();
      token.map = [startLine, line + 1];
      state.line = line + 1;
      return true;
    },
    { alt: ["paragraph", "blockquote", "list"] },
  );

  md.renderer.rules.math_inline = (tokens, i) =>
    `<span class="math${tokens[i].meta?.display ? " math-display" : ""}" dir="ltr">${esc(tokens[i].content)}</span>`;
  md.renderer.rules.math_block = (tokens, i) =>
    `<div class="math math-display" dir="ltr" data-line="${tokens[i].map![0]}">${esc(tokens[i].content)}</div>\n`;
}
