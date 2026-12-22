/** A name with the parts a search found picked out. */
export function Marked({ text, hits }: { text: string; hits?: [number, number][] }) {
  if (!hits?.length) return text;
  const out = [];
  let at = 0;
  for (const [start, end] of hits) {
    if (start < at) continue;
    out.push(text.slice(at, start), <mark key={start}>{text.slice(start, end)}</mark>);
    at = end;
  }
  return [...out, text.slice(at)];
}
