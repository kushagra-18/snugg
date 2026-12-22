/** Small text operations on notes. Drawing them is ui/Markdown.tsx. */

const TASK = /^((?:[>\s]*)(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s)/;

/** Ticks or clears the nth checkbox, counting like a reader would. */
export function toggleTask(body: string, nth: number): string {
  let fence = "";
  let seen = -1;
  return body
    .split("\n")
    .map((line) => {
      const mark = /^\s*(```+|~~~+)/.exec(line)?.[1];
      if (mark && (!fence || mark.startsWith(fence))) fence = fence ? "" : mark;
      const task = !fence && TASK.exec(line);
      if (!task || ++seen !== nth) return line;
      return `${task[1]}${task[2] === " " ? "x" : " "}${line.slice(task[1]!.length + 1)}`;
    })
    .join("\n");
}

export interface Edit {
  text: string;
  at: number;
}

/** Turns the line the cursor is on into a checklist entry, or back. */
export function switchTask(text: string, at: number): Edit {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const old = /^(\s*)(?:[-*+]\s+\[[ xX]\]\s|[-*+]\s)?/.exec(text.slice(start))!;
  const mark = old[0].includes("[") ? old[1]! : `${old[1]}- [ ] `;
  const next = text.slice(0, start) + mark + text.slice(start + old[0].length);
  return { text: next, at: Math.max(start, at + mark.length - old[0].length) };
}

/** What Enter does inside a list: carry on, or finish if the entry is empty. */
export function continueList(text: string, at: number): Edit | null {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const line = text.slice(start, at);
  const found = /^(\s*)([-*+]|(\d+)([.)]))\s(\[[ xX]\]\s)?/.exec(line);
  if (!found) return null;
  if (line.length === found[0].length)
    return { text: text.slice(0, start) + text.slice(at), at: start };
  const bullet = found[3] ? `${Number(found[3]) + 1}${found[4]}` : found[2];
  const mark = `\n${found[1]}${bullet} ${found[5] ? "[ ] " : ""}`;
  return { text: text.slice(0, at) + mark + text.slice(at), at: at + mark.length };
}

/** Whether a note uses enough markup to be nicer to read than to look at. */
export const hasMarkup = (body: string) =>
  /^(#{1,6}\s|\s*([-*+]|\d+[.)])\s|>\s|```|\|.*\|)/m.test(body) || /\*\*\S|\]\(\S+\)|`[^`]+`/.test(body);

export interface Sketch {
  kind: "title" | "done" | "todo" | "point" | "text";
  text: string;
}
/** The first few lines of a note as a reader would see them, for its thumbnail. */
export function sketch(body: string, lines = 9): Sketch[] {
  const out: Sketch[] = [];
  for (const raw of body.split("\n")) {
    if (out.length === lines) break;
    const line = raw.replace(/^[>\s]+/, "");
    if (!line || /^([-*_]\s*){3,}$|^[`~]{3}|^\|?[\s:|-]+\|?$/.test(line)) continue;
    const task = /^(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)/.exec(line);
    const title = /^#{1,6}\s+(.*)/.exec(line);
    const point = /^[-*+]\s+(.*)/.exec(line);
    const text = (task?.[2] ?? title?.[1] ?? point?.[1] ?? line)
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__|\*|`|~~)(\S(?:.*?\S)?)\1/g, "$2")
      .replace(/\s*\|\s*/g, "  ")
      .trim();
    if (text) out.push({ kind: task ? (task[1] === " " ? "todo" : "done") : title ? "title" : point ? "point" : "text", text });
  }
  return out;
}
