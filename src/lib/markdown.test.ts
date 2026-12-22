import { expect, test } from "vitest";

import { expiry } from "./format";
import { continueList, hasMarkup, switchTask, toggleTask, sketch } from "./markdown";

test("ticking a box changes that box and nothing else", () => {
  const note = "- [ ] one\n```\n- [ ] code\n```\n  1. [x] two\n> - [ ] three";
  expect(toggleTask(note, 0)).toBe(note.replace("[ ] one", "[x] one"));
  expect(toggleTask(note, 1)).toBe(note.replace("[x] two", "[ ] two"));
  expect(toggleTask(note, 2)).toBe(note.replace("[ ] three", "[x] three"));
  expect(toggleTask(note, 3)).toBe(note);
});

test("lists carry on, count up and end", () => {
  expect(continueList("- [x] milk", 10)?.text).toBe("- [x] milk\n- [ ] ");
  expect(continueList("9. nine", 7)?.text).toBe("9. nine\n10. ");
  expect(continueList("- a\n- ", 6)).toEqual({ text: "- a\n", at: 4 });
  expect(continueList("plain", 5)).toBeNull();
  // The cursor in the middle of a line splits it.
  expect(continueList("- ab", 3)).toEqual({ text: "- a\n- b", at: 6 });
});

test("a line becomes a checklist entry and back", () => {
  const on = switchTask("eggs", 4);
  expect(on).toEqual({ text: "- [ ] eggs", at: 10 });
  expect(switchTask(on.text, on.at)).toEqual({ text: "eggs", at: 4 });
  expect(switchTask("- eggs", 6).text).toBe("- [ ] eggs");
});

test("only notes with structure open for reading", () => {
  expect(hasMarkup("Milk, eggs. 3 * 4 = 12")).toBe(false);
  expect(hasMarkup("# Plan")).toBe(true);
});

test("expiry counts whole days", () => {
  const now = new Date(2026, 0, 10, 23, 59).getTime();
  expect(expiry("2026-01-11", now)).toEqual({ text: "Expires in 1 day", soon: true });
  expect(expiry("2026-01-10", now).text).toBe("Expires today");
  expect(expiry("2026-01-09", now)).toEqual({ text: "Expired yesterday", soon: true });
  expect(expiry("2027-01-09", now).soon).toBe(false);
});

test("a thumbnail shows a note the way it reads", () => {
  expect(sketch("## Before *we* go\n\n- [x] Book\n- [ ] Water **plants**\n- milk\n---\n> Boat at `7`\n| Day | Sky |\n| --- | --- |\n[ferry](https://a.b)")).toEqual([
    { kind: "title", text: "Before we go" },
    { kind: "done", text: "Book" },
    { kind: "todo", text: "Water plants" },
    { kind: "point", text: "milk" },
    { kind: "text", text: "Boat at 7" },
    { kind: "text", text: "Day  Sky" },
    { kind: "text", text: "ferry" },
  ]);
});
