/** The search in crates/snugg-core/src/search.rs, in short, for the pretend vault. */
import type { Found } from "./api";

const fold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function mistakes(word: string, token: string, limit: number): number {
  if (!limit || token.length + limit < word.length) return Infinity;
  const same = word[0] === token[0];
  if (!same && word.length < 5 && !(word[0] === token[1] && word[1] === token[0])) return Infinity;
  const t = token.slice(0, word.length + limit);
  let before: number[] = [];
  let above = Array.from({ length: t.length + 1 }, (_, n) => n);
  for (let i = 0; i < word.length; i++) {
    const row = [i + 1];
    for (let j = 0; j < t.length; j++) {
      let best = Math.min(above[j]! + Number(word[i] !== t[j]), above[j + 1]! + 1, row[j]! + 1);
      if (i && j && word[i] === t[j - 1] && word[i - 1] === t[j]) best = Math.min(best, before[j - 1]! + 1);
      row.push(best);
    }
    before = above;
    above = row;
  }
  const best = Math.min(...above.slice(Math.max(0, word.length - limit)));
  return best <= (same ? limit : 1) ? best : Infinity;
}

export type Ranked = Found & { rank: number; edits: number };

export function match(search: string, name: string, text: string): Ranked | null {
  const found: Ranked = { close: false, hits: [], snippet: null, rank: 5, edits: 0 };
  const plain = fold(name);
  const tokens = [...plain.matchAll(/[\p{L}\p{N}]+/gu)];
  for (const word of fold(search).split(/\s+/).filter(Boolean)) {
    const at = plain.indexOf(word);
    if (at >= 0) {
      found.hits.push([at, at + word.length]);
      found.rank = Math.min(found.rank, /[\p{L}\p{N}]/u.test(plain[at - 1] ?? "") ? 4 : 5);
      continue;
    }
    const gaps = word.length > 3 && tokens.find((t) => plain.slice(t.index).replace(/[^\p{L}\p{N}]/gu, "").startsWith(word));
    if (gaps) {
      found.rank = Math.min(found.rank, 4);
      continue;
    }
    const inside = fold(text).indexOf(word);
    if (inside >= 0) {
      const start = inside > 18 ? text.lastIndexOf(" ", inside - 12) + 1 : 0;
      found.snippet ??= `${start ? "…" : ""}${text.slice(start, inside + 70).replace(/\s+/g, " ")}`;
      found.rank = Math.min(found.rank, 3);
      continue;
    }
    const limit = /\d/.test(word) || word.length < 4 ? 0 : word.length < 6 ? 1 : 2;
    const [near] = tokens.map((t) => ({ t, edits: mistakes(word, t[0], limit) })).sort((a, b) => a.edits - b.edits);
    if (!near || near.edits === Infinity) return null;
    found.hits.push([near.t.index, near.t.index + near.t[0].length]);
    Object.assign(found, { close: true, rank: 2, edits: found.edits + near.edits });
  }
  found.hits.sort((a, b) => a[0] - b[0]);
  return found;
}
