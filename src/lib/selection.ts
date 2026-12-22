/** Finder's rules for clicking, with the anchor kept separately. */
export interface Selection {
  ids: Set<string>;
  anchor: string | null;
  focus: string | null;
}

export const nothing: Selection = { ids: new Set(), anchor: null, focus: null };
export const only = (id: string): Selection => ({ ids: new Set([id]), anchor: id, focus: id });

export function click(
  selection: Selection,
  order: string[],
  id: string,
  { toggle = false, range = false },
): Selection {
  if (range && selection.anchor) {
    const [a, b] = [order.indexOf(selection.anchor), order.indexOf(id)];
    if (a >= 0 && b >= 0) {
      const ids = new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1));
      return { ids, anchor: selection.anchor, focus: id };
    }
  }
  if (toggle) {
    const ids = new Set(selection.ids);
    if (!ids.delete(id)) ids.add(id);
    return { ids, anchor: id, focus: id };
  }
  return only(id);
}

export function move(
  selection: Selection,
  order: string[],
  step: number,
  extend: boolean,
): Selection {
  if (!order.length) return nothing;
  const at = selection.focus ? order.indexOf(selection.focus) : -1;
  const next = at < 0 ? (step > 0 ? 0 : order.length - 1) : at + step;
  // Moving off a short last row or past an edge stays put.
  const id = order[next] ?? order[at];
  return id ? click(selection, order, id, { range: extend }) : nothing;
}

/** Drops anything that is no longer listed. */
export function keep(selection: Selection, order: string[]): Selection {
  const ids = new Set(order.filter((id) => selection.ids.has(id)));
  const has = (id: string | null) => (id && ids.has(id) ? id : null);
  return { ids, anchor: has(selection.anchor), focus: has(selection.focus) };
}
