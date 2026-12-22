/** Path helpers that work for both `/` and Windows `\` paths. */
const isWin = (p: string) => /^[a-z]:[\\/]|^\\\\/i.test(p);

export const basename = (p: string) => p.split(isWin(p) ? /[\\/]/ : "/").filter(Boolean).pop() ?? p;

export function dirname(p: string): string {
  const cut = isWin(p) ? Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) : p.lastIndexOf("/");
  return cut <= 0 ? "/" : p.slice(0, cut);
}

export const isMarkdown = (p: string) => /\.(md|markdown|mdown|mkd|mdx)$/i.test(p);

export const join = (root: string, rel: string) =>
  isWin(root) ? `${root.replace(/[\\/]$/, "")}\\${rel.replace(/\//g, "\\")}` : `${root.replace(/\/$/, "")}/${rel}`;

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Splits a link into an absolute file path and a heading anchor. */
export function resolveLink(dir: string, href: string): { path: string; anchor: string } {
  const hash = href.indexOf("#");
  const anchor = hash < 0 ? "" : decode(href.slice(hash + 1));
  let rel = decode((hash < 0 ? href : href.slice(0, hash)).split("?")[0]);
  if (/^file:/i.test(rel)) rel = rel.replace(/^file:(\/\/(localhost)?)?/i, "").replace(/^\/([a-z]:)/i, "$1");
  const win = isWin(dir);
  const absolute = rel.startsWith("/") || isWin(rel);
  const parts = (absolute ? rel : `${dir}/${rel}`).split(win ? /[\\/]/ : "/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "..") {
      if (out.length > 1) out.pop();
    } else if (part !== "." && (part !== "" || out.length === 0)) out.push(part);
  }
  return { path: out.join(win ? "\\" : "/"), anchor };
}
