/** Folds case and Arabic/Persian letter variants. The result always has the same length. */
export function fold(s: string): string {
  let low = s.toLowerCase();
  if (low.length !== s.length) {
    low = Array.from(s, (c) => {
      const l = c.toLowerCase();
      return l.length === c.length ? l : c;
    }).join("");
  }
  return low.replace(/[\u064A\u0649]/g, "\u06CC").replace(/\u0643/g, "\u06A9");
}

const WORD = /[\p{L}\p{M}\p{N}_\u200C]+/gu;
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
const LETTER = /\p{L}/u;

/** Counts right-to-left and left-to-right words. Numbers do not count. */
export function countWords(s: string): [rtl: number, ltr: number] {
  let rtl = 0;
  let ltr = 0;
  for (const word of s.match(WORD) ?? []) {
    if (!LETTER.test(word)) continue;
    if (RTL.test(word)) rtl++;
    else ltr++;
  }
  return [rtl, ltr];
}

export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}
