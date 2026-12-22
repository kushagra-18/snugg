import { Check } from "lucide-react";
import { lexer, type Token, type Tokens } from "marked";
import { type ReactNode, useMemo } from "react";

import { api } from "../lib/api";
import { attempt } from "../lib/store";
import { cx } from "./controls";

/**
 * Draws a note. Text becomes React elements, never HTML, so a note can't run
 * anything or load anything: tags show as text and pictures as their names.
 */
export function Markdown({ text, onToggle }: { text: string; onToggle?: (nth: number) => void }) {
  const tokens = useMemo(() => lexer(text), [text]);
  const tasks = { seen: 0 };

  // Called while drawing, in reading order, which is what numbers the boxes.
  function draw(token: Token): ReactNode {
    switch (token.type) {
      case "space":
      case "def":
      case "checkbox":
        return null;
      case "heading": {
        const { depth, tokens } = token as Tokens.Heading;
        const Tag = `h${Math.min(6, depth + 1)}` as "h2";
        return <Tag className={cx("mt-6 mb-2 font-semibold", depth === 1 ? "text-[19px] leading-7" : depth === 2 ? "text-[17px] leading-6" : "")}>{all(tokens)}</Tag>;
      }
      case "paragraph":
        return <p className="my-3">{all((token as Tokens.Paragraph).tokens)}</p>;
      case "blockquote":
        return <blockquote className="my-4 border-l-2 border-line-strong pl-4 text-soft">{all((token as Tokens.Blockquote).tokens)}</blockquote>;
      case "code":
        return <pre className="my-4 overflow-x-auto rounded-md border border-line bg-side px-3.5 py-2.5 font-mono text-[13px] leading-[1.55]">{(token as Tokens.Code).text}</pre>;
      case "hr":
        return <hr className="my-6 border-line-strong" />;
      case "list": {
        const { ordered, start, items } = token as Tokens.List;
        const Tag = ordered ? "ol" : "ul";
        return (
          <Tag start={ordered && start ? start : undefined} className={cx("my-3 space-y-1", ordered ? "list-decimal pl-6" : "list-disc pl-5")}>
            {items.map((item, n) => <Entry key={n}>{entry(item)}</Entry>)}
          </Tag>
        );
      }
      case "table": {
        const { header, rows } = token as Tokens.Table;
        return (
          <div className="my-4 overflow-x-auto">
            <table className="border-collapse text-left">
              <thead>
                <tr>{header.map((cell, n) => <th key={n} className="border-b border-line-strong py-1.5 pr-6 font-semibold">{all(cell.tokens)}</th>)}</tr>
              </thead>
              <tbody>
                {rows.map((row, r) => (
                  <tr key={r}>{row.map((cell, n) => <td key={n} className="border-b border-line py-1.5 pr-6">{all(cell.tokens)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case "strong":
        return <strong className="font-semibold">{all((token as Tokens.Strong).tokens)}</strong>;
      case "em":
        return <em>{all((token as Tokens.Em).tokens)}</em>;
      case "del":
        return <del>{all((token as Tokens.Del).tokens)}</del>;
      case "codespan":
        return <code className="rounded-sm bg-tint px-1 py-px font-mono text-[0.88em]">{(token as Tokens.Codespan).text}</code>;
      case "br":
        return <br />;
      case "link": {
        const { href, tokens } = token as Tokens.Link;
        return (
          <button type="button" title={href} onClick={() => void attempt(api.openLink(href))} className="inline cursor-pointer text-left font-medium text-accent hover:brightness-125">
            {all(tokens)}
          </button>
        );
      }
      case "image":
        return <span className="text-soft">[Picture: {(token as Tokens.Image).text || "untitled"}]</span>;
      case "text":
      case "escape":
        return "tokens" in token && token.tokens ? all(token.tokens) : (token as Tokens.Text).text;
      default:
        return token.raw;
    }
  }

  const all = (list: Token[]): ReactNode[] => list.map((token, n) => <Slot key={n}>{draw(token)}</Slot>);

  function entry(item: Tokens.ListItem): { task: boolean; body: ReactNode } {
    if (!item.task) return { task: false, body: all(item.tokens) };
    const nth = tasks.seen++;
    const done = !!item.checked;
    const body = all(item.tokens);
    return {
      task: true,
      body: (
        <>
          <button
            type="button"
            role="checkbox"
            aria-checked={done}
            aria-label={item.text.split("\n")[0]}
            disabled={!onToggle}
            onClick={() => onToggle?.(nth)}
            className={cx(
              "absolute top-[4px] left-0 grid size-4 place-items-center rounded-sm border transition-colors duration-100",
              done ? "border-accent bg-accent text-on-accent" : "border-line-strong bg-raised hover:border-accent",
            )}
          >
            {done && <Check size={11} strokeWidth={3} />}
          </button>
          <div className={cx("[&>p]:my-0", done && "text-soft")}>{body}</div>
        </>
      ),
    };
  }

  return <div className="selectable text-[15px] leading-[1.65] break-words">{all(tokens)}</div>;
}

const Slot = ({ children }: { children: ReactNode }) => children;

const Entry = ({ children: { task, body } }: { children: { task: boolean; body: ReactNode } }) => (
  <li className={cx("[&>p]:my-1", task && "relative -ml-5 list-none pl-6")}>{body}</li>
);
