import { expect, test } from "vitest";

import { click, keep, move, nothing, only } from "./selection";

const order = ["a", "b", "c", "d", "e", "f"];
const ids = (s: { ids: Set<string> }) => [...s.ids].sort().join("");

test("clicking follows the usual rules", () => {
  let s = click(nothing, order, "b", {});
  s = click(s, order, "d", { range: true });
  expect(ids(s)).toBe("bcd");
  s = click(s, order, "a", { range: true });
  expect(ids(s)).toBe("ab");
  s = click(s, order, "e", { toggle: true });
  expect(ids(s)).toBe("abe");
  s = click(s, order, "b", { toggle: true });
  expect(ids(s)).toBe("ae");
  expect(ids(click(s, order, "c", {}))).toBe("c");
});

test("arrow keys move, extend and stop at the edges", () => {
  expect(ids(move(nothing, order, 1, false))).toBe("a");
  expect(ids(move(nothing, order, -3, false))).toBe("f");
  const s = move(only("b"), order, 3, true);
  expect(ids(s)).toBe("bcde");
  expect(ids(move(s, order, -1, true))).toBe("bcd");
  expect(ids(move(only("e"), order, 3, false))).toBe("e");
  expect(ids(move(nothing, [], 1, false))).toBe("");
});

test("items that disappear are deselected", () => {
  const s = click(only("b"), order, "d", { range: true });
  const kept = keep(s, ["a", "c"]);
  expect(ids(kept)).toBe("c");
  expect(kept.anchor).toBeNull();
});
