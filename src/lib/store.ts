import { create } from "zustand";

import {
  api,
  backend,
  failure,
  type ImportReport,
  type Item,
  type KnownVault,
  type Overview,
  type Preferences,
  type SyncStatus,
} from "./api";
import { count } from "./format";
import { click, keep, move, nothing, type Selection } from "./selection";

export type Sort = "added" | "modified" | "name" | "size" | "kind";
export type Layout = "grid" | "list";
export interface Place {
  view: string;
  collection: string | null;
  tag: string | null;
}
export interface Toast {
  id: number;
  text: string;
  bad?: boolean;
  action?: { label: string; run: () => void };
}
/** What covers or replaces the browser, if anything. */
export type Open =
  | { type: "preview"; id: string }
  | { type: "note"; id: string }
  | { type: "secret"; id: string }
  | { type: "secret-editor"; id: string | null }
  | { type: "settings"; tab: string }
  | null;

interface State {
  phase: "loading" | "welcome" | "locked" | "open";
  platform: string;
  version: string;
  vaults: KnownVault[];
  vaultId: string | null;
  preferences: Preferences;

  overview: Overview | null;
  place: Place;
  search: string;
  sort: Sort;
  descending: boolean;
  layout: Layout;
  items: Item[];
  loaded: boolean;
  selection: Selection;
  /** Bumped when item contents may have changed under an open view. */
  revision: number;
  open: Open;
  inspector: boolean;

  sync: SyncStatus;
  dragging: boolean;
  importing: [number, number] | null;
  toasts: Toast[];
  celebrate: boolean;
}

export const places: Record<string, string> = {
  all: "All Items",
  media: "Photos & Videos",
  documents: "Documents",
  notes: "Secure Notes",
  secrets: "Secrets",
  favorites: "Favorites",
  recent: "Recently Added",
  trash: "Trash",
};

const vaultless = {
  overview: null,
  place: { view: "all", collection: null, tag: null },
  search: "",
  items: [],
  loaded: false,
  selection: nothing,
  open: null,
  sync: { state: "off", message: null, progress: null, last_synced: null, damaged: 0 },
  dragging: false,
  importing: null,
  toasts: [],
  celebrate: false,
} satisfies Partial<State>;

const remembered = (key: string, fallback: string) => localStorage.getItem(key) ?? fallback;

export const useStore = create<State>()(() => ({
  phase: "loading",
  platform: "macos",
  version: "",
  vaults: [],
  vaultId: null,
  preferences: {
    theme: "system",
    auto_lock_minutes: 15,
    clear_clipboard_seconds: 30,
    keep_everything: true,
  },
  sort: "added",
  descending: true,
  layout: remembered("layout", "grid") === "list" ? "list" : "grid",
  inspector: remembered("inspector", "no") === "yes",
  revision: 0,
  ...vaultless,
}));

const get = useStore.getState;
const set = useStore.setState;

// ---------------------------------------------------------------- messages

let nextToast = 1;
export function toast(text: string, options: Omit<Toast, "id" | "text"> = {}) {
  const id = nextToast++;
  set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, ...options }] }));
  setTimeout(() => dismiss(id), options.bad || options.action ? 7000 : 3200);
}
export const dismiss = (id: number) =>
  set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

/** Runs something the user asked for, and says so plainly if it fails. */
export async function attempt<T>(work: Promise<T>): Promise<T | undefined> {
  try {
    return await work;
  } catch (error) {
    const { code, message } = failure(error);
    if (code !== "cancelled" && code !== "locked") toast(message, { bad: true });
    return undefined;
  }
}

// ----------------------------------------------------------------- loading

let request = 0;
export async function refresh() {
  if (get().phase !== "open") return;
  const mine = ++request;
  const { place, search, sort, descending } = get();
  const [overview, items] = await Promise.all([
    api.overview(),
    api.list({ ...place, search, sort, descending }),
  ]).catch((error) => {
    if (failure(error).code !== "locked") throw error;
    return [null, null] as const;
  });
  // A slower, older answer must not replace a newer one, nor refill a locked vault.
  if (mine !== request || !overview || get().phase !== "open") return;
  const order = items.map((i) => i.id);
  set((s) => ({
    overview,
    items,
    loaded: true,
    selection: keep(s.selection, order),
    revision: s.revision + 1,
  }));
}

/** Where to land after locking, which reloads the page. */
const NEXT = "next";
const ADDING = "adding";

export async function leaveFor(vaultId: string | null) {
  sessionStorage.setItem(NEXT, vaultId ?? ADDING);
  await attempt(api.lock());
}

export async function start() {
  const next = sessionStorage.getItem(NEXT);
  sessionStorage.removeItem(NEXT);
  const launch = await api.launch();
  set({
    platform: launch.platform,
    version: launch.version,
    vaults: launch.vaults,
    preferences: launch.preferences,
    vaultId: launch.open ?? next ?? launch.last_vault ?? launch.vaults[0]?.id ?? null,
  });
  if (launch.open) await enter(launch.open);
  else set({ phase: launch.vaults.length && next !== ADDING ? "locked" : "welcome" });
}

export async function enter(id: string) {
  const [{ vaults, open }, sync] = await Promise.all([api.launch(), api.syncStatus()]);
  // It may have locked itself while someone was writing down a recovery key.
  const phase = open === id ? "open" : "locked";
  set({ ...vaultless, vaults, vaultId: id, sync, phase });
  await refresh();
}

export function forget() {
  if (get().phase !== "open") return;
  request++;
  const next = sessionStorage.getItem(NEXT);
  set((s) => ({
    ...vaultless,
    phase: next === ADDING ? "welcome" : "locked",
    vaultId: next && next !== ADDING ? next : s.vaultId,
  }));
  backend.discard();
}

export function listenToBackend() {
  const stops = [
    backend.on("locked", forget),
    backend.on("changed", () => void refresh()),
    backend.on("sync", (sync) => {
      const settled = get().sync.state === "syncing" && sync.state === "idle";
      set({ sync });
      if (settled) void refresh();
    }),
    backend.on("first-sync", () => set({ celebrate: true })),
    backend.on("drag", (dragging) => set({ dragging })),
    backend.on("dropped", () => void bringIn(api.importDropped(get().place.collection))),
    backend.on("importing", (importing) => set({ importing })),
  ];
  return () => stops.forEach((stop) => stop());
}

// -------------------------------------------------------------- navigation

export function go(place: Partial<Place>) {
  set({
    place: { view: "all", collection: null, tag: null, ...place },
    search: "",
    items: [],
    loaded: false,
    selection: nothing,
    open: null,
  });
  void refresh();
}

let typing: ReturnType<typeof setTimeout>;
export function setSearch(search: string) {
  set({ search });
  clearTimeout(typing);
  typing = setTimeout(() => void refresh(), 90);
}

export function setSort(sort: Sort) {
  const { sort: old, descending } = get();
  const natural = sort === "added" || sort === "modified" || sort === "size";
  set({ sort, descending: sort === old ? !descending : natural });
  void refresh();
}

export function setLayout(layout: Layout) {
  localStorage.setItem("layout", layout);
  set({ layout });
}

export function toggleInspector() {
  const inspector = !get().inspector;
  localStorage.setItem("inspector", inspector ? "yes" : "no");
  set({ inspector });
}

export const show = (open: Open) => set({ open });

export function openItem(item: Item) {
  if (item.trashed_at) return;
  if (item.kind === "note") show({ type: "note", id: item.id });
  else if (item.kind === "secret") show({ type: "secret", id: item.id });
  else show({ type: "preview", id: item.id });
}

// --------------------------------------------------------------- selection

const order = () => get().items.map((i) => i.id);
export const select = (id: string, how: { toggle?: boolean; range?: boolean } = {}) =>
  set((s) => ({ selection: click(s.selection, order(), id, how) }));
export const step = (by: number, extend = false) =>
  set((s) => ({ selection: move(s.selection, order(), by, extend) }));
export const selectAll = () =>
  set((s) => ({ selection: { ...s.selection, ids: new Set(order()) } }));
export const clearSelection = () => set({ selection: nothing });
export const selectedItems = (s: State) => s.items.filter((i) => s.selection.ids.has(i.id));

// ----------------------------------------------------------------- actions

async function then(work: Promise<unknown>, after?: () => void) {
  if (!(await attempt(work.then(() => true)))) return;
  await refresh();
  after?.();
}

export const favorite = (items: Item[]) => {
  const on = !items.every((i) => i.favorite);
  return then(api.setFavorite(items.map((i) => i.id), on));
};

export function trash(ids: string[]) {
  if (!ids.length) return;
  return then(api.trash(ids), () =>
    toast(ids.length === 1 ? "Moved to Trash" : `Moved ${ids.length} items to Trash`, {
      action: { label: "Undo", run: () => void then(api.restore(ids)) },
    }),
  );
}
export const restore = (ids: string[]) =>
  then(api.restore(ids), () => toast(`Restored ${count(ids.length, "item")}`));
export const purge = (ids: string[]) => then(api.purge(ids));
export const emptyTrash = () => then(api.emptyTrash());

export function file(ids: string[], collection: { id: string; name: string }, member: boolean) {
  return then(api.setMembership(ids, collection.id, member), () =>
    toast(member ? `Added to ${collection.name}` : `Removed from ${collection.name}`),
  );
}

export async function newNote() {
  const id = await attempt(api.createNote("Untitled", "", get().place.collection));
  if (!id) return;
  if (!["all", "notes", "recent"].includes(get().place.view)) go({ view: "notes" });
  await refresh();
  show({ type: "note", id });
}

export async function bringIn(work: Promise<ImportReport>) {
  const report = await attempt(work);
  set({ importing: null });
  if (!report) return;
  const { place } = get();
  if (place.view === "trash" && report.added.length) go({ view: "all" });
  await refresh();
  const [first] = report.failed;
  if (first) {
    const others = report.failed.length - 1;
    toast(`${first[0]} wasn't added. ${first[1]}${others ? ` (${others} more)` : ""}`, {
      bad: true,
    });
  } else if (report.added.length) {
    toast(`Added ${count(report.added.length, "file")}. The originals are where you left them.`);
  }
}

export async function exportItems(ids: string[]) {
  const saved = await attempt(api.exportItems(ids));
  if (saved) toast(`Saved ${count(saved, "unlocked copy", "unlocked copies")}`);
}

export async function savePreferences(patch: Partial<Preferences>) {
  const preferences = { ...get().preferences, ...patch };
  set({ preferences });
  await attempt(api.savePreferences(preferences));
}
