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
import { bytes, count } from "./format";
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
  | { type: "drive" }
  | null;

interface State {
  phase: "loading" | "welcome" | "locked" | "open";
  platform: string;
  version: string;
  repository: string | null;
  updates: boolean;
  tour: boolean;
  vaults: KnownVault[];
  vaultId: string | null;
  preferences: Preferences;

  overview: Overview | null;
  place: Place;
  search: string;
  sort: Sort;
  descending: boolean;
  kind: string | null;
  days: number | null;
  layout: Layout;
  items: Item[];
  loaded: boolean;
  selection: Selection;
  /** Bumped when item contents may have changed under an open view. */
  revision: number;
  open: Open;
  inspector: boolean;
  sidebar: boolean;
  /** The sidebar, shown over the page in a window too narrow for both. */
  drawer: boolean;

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
/** Places that only show up when there's something in them. */
export const notices: Record<string, string> = {
  conflicts: "Edited twice",
  expiring: "Expiring soon",
};

const vaultless = {
  overview: null,
  place: { view: "all", collection: null, tag: null },
  search: "",
  items: [],
  loaded: false,
  selection: nothing,
  open: null,
  sync: { state: "off", message: null, progress: null, last_synced: null, damaged: 0, waiting: 0 },
  dragging: false,
  importing: null,
  toasts: [],
  celebrate: false,
  drawer: false,
} satisfies Partial<State>;

const remembered = (key: string, fallback: string) => localStorage.getItem(key) ?? fallback;

export const useStore = create<State>()(() => ({
  phase: "loading",
  platform: "macos",
  version: "",
  repository: null,
  updates: false,
  tour: false,
  kind: null,
  days: null,
  vaults: [],
  vaultId: null,
  preferences: {
    theme: "system",
    auto_lock_minutes: 15,
    clear_clipboard_seconds: 30,
    keep_everything: true,
    lock_on_sleep: true,
    lock_with_screen: true,
    lock_on_blur: false,
    accent: "caramel",
    start_place: "all",
    sync_paused: false,
    sync_minutes: 5,
    seen_tour: false,
  },
  sort: "added",
  descending: true,
  layout: remembered("layout", "grid") === "list" ? "list" : "grid",
  inspector: remembered("inspector", "no") === "yes",
  sidebar: remembered("sidebar-shown", "yes") === "yes",
  revision: 0,
  ...vaultless,
}));

const get = useStore.getState;
const set = useStore.setState;

// ---------------------------------------------------------------- messages

let nextToast = 1;
export function toast(text: string, options: Omit<Toast, "id" | "text"> = {}) {
  const id = nextToast++;
  // Saying the same thing twice replaces the first.
  set((s) => ({ toasts: [...s.toasts.filter((t) => t.text !== text).slice(-2), { id, text, ...options }] }));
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
  const { place, search, sort, descending, kind, days } = get();
  const [overview, items] = await Promise.all([
    api.overview(),
    api.list({ ...place, search, sort, descending, kind, days }),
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
    repository: launch.repository,
    updates: launch.updates,
    vaults: launch.vaults,
    preferences: launch.preferences,
    vaultId: launch.open ?? next ?? launch.last_vault ?? launch.vaults[0]?.id ?? null,
  });
  if (launch.open) await enter(launch.open);
  else set({ phase: launch.vaults.length && next !== ADDING ? "locked" : "welcome" });
  if (!launch.vaults.length && !launch.preferences.seen_tour) set({ tour: true });
}

export async function enter(id: string) {
  const [{ vaults, open }, sync] = await Promise.all([api.launch(), api.syncStatus()]);
  // It may have locked itself while someone was writing down a recovery key.
  const phase = open === id ? "open" : "locked";
  const start = get().preferences.start_place;
  const view = start in places ? start : "all";
  set({ ...vaultless, place: { ...vaultless.place, view }, vaults, vaultId: id, sync, phase });
  await refresh();
  const expiring = get().overview?.counts.expiring;
  if (expiring)
    toast(`${count(expiring, "secret")} ${expiring === 1 ? "expires" : "expire"} soon`, {
      action: { label: "Show", run: () => go({ view: "expiring" }) },
    });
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

function whenOnline(handler: () => void) {
  window.addEventListener("online", handler);
  return () => window.removeEventListener("online", handler);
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
    backend.on("menu", run),
    whenOnline(() => get().sync.state === "offline" && void api.syncNow()),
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
    kind: null,
    days: null,
    drawer: false,
  });
  void refresh();
}

export function setFilter(filter: { kind?: string | null; days?: number | null }) {
  set({ ...filter, items: [], loaded: false });
  void refresh();
}

let typing: ReturnType<typeof setTimeout>;
export function setSearch(search: string) {
  set({ search });
  clearTimeout(typing);
  typing = setTimeout(() => void refresh(), 90);
}

/** The same words, but everywhere. */
export function searchEverything() {
  const { search } = get();
  go({ view: "all" });
  setSearch(search);
}

export async function openFirst() {
  clearTimeout(typing);
  await attempt(refresh());
  const [first] = get().items;
  if (!first) return;
  select(first.id);
  openItem(first);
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

export const tooNarrow = "(max-width: 719px)";
export function toggleSidebar() {
  if (matchMedia(tooNarrow).matches) return set((s) => ({ drawer: !s.drawer }));
  const sidebar = !get().sidebar;
  localStorage.setItem("sidebar-shown", sidebar ? "yes" : "no");
  set({ sidebar });
}

export const show = (open: Open) => set({ open, drawer: false });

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

export const duplicate = (ids: string[]) => then(api.duplicate(ids));

export function pin(ids: string[], pinned: boolean, collection: string | null = null) {
  return then(api.setPinned(ids, collection, pinned));
}

export async function freeUp(ids: string[] | null) {
  if (ids) await attempt(api.setPinned(ids, null, false));
  const freed = await attempt(api.freeUp(ids));
  if (freed === undefined) return;
  await refresh();
  toast(freed ? `Freed ${bytes(freed)}. The files are in your Drive.` : "Nothing to free. These files aren't in your Drive yet.");
}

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
  if (report.cancelled) {
    toast(report.added.length ? `Stopped. ${count(report.added.length, "file")} made it in.` : "Stopped. Nothing was added.");
  } else if (first) {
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

// ---------------------------------------------------------------- commands

export async function endTour() {
  set({ tour: false });
  if (!get().preferences.seen_tour) await savePreferences({ seen_tour: true });
}

const focusSearch = () => {
  show(null);
  requestAnimationFrame(() => document.querySelector<HTMLInputElement>("#search")?.select());
};

/** Everything that has a shortcut or a place in the menu bar. */
const commands: Record<string, () => void> = {
  settings: () => show({ type: "settings", tab: "general" }),
  lock: () => void api.lock(),
  "new-note": () => void newNote(),
  "new-secret": () => show({ type: "secret-editor", id: null }),
  "add-files": () => void bringIn(api.importFiles(get().place.collection)),
  "add-folder": () => void bringIn(api.importFolder(get().place.collection)),
  find: focusSearch,
  grid: () => setLayout("grid"),
  list: () => setLayout("list"),
  info: toggleInspector,
  sidebar: toggleSidebar,
};
const worksOverSheets = ["settings", "lock"];

let latest = { id: "", at: 0 };
export function run(id: string) {
  if (id === "tour") return set({ tour: true });
  if (get().phase !== "open") return;
  const covered = !!document.querySelector("[role=dialog], [role=menu]");
  if (covered && !worksOverSheets.includes(id)) return;
  // The page and the menu bar can both see one key press.
  if (latest.id === id && Date.now() - latest.at < 200) return;
  latest = { id, at: Date.now() };
  commands[id]?.();
}
