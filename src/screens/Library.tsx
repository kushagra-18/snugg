import { ArrowDownUp, FolderInput, Import, KeyRound, LayoutGrid, List, ListFilter, PanelRight, Plus, Search, StickyNote, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Mascot } from "../brand/Mascot";
import { api } from "../lib/api";
import { count, shortcut } from "../lib/format";
import {
  bringIn,
  clearSelection,
  newNote,
  notices,
  openItem,
  places,
  run,
  selectAll,
  selectedItems,
  setFilter,
  setLayout,
  setSearch,
  setSort,
  show,
  step,
  type Sort,
  toggleInspector,
  trash,
  useStore,
} from "../lib/store";
import { Button, cx, IconButton, Menu, Sheet } from "../ui/controls";
import { Browser, rowStep } from "./Browser";
import { EmptyTrash } from "./EmptyTrash";
import { Inspector } from "./Inspector";
import { NoteEditor } from "./NoteEditor";
import { Preview } from "./Preview";
import { SecretCard, SecretEditor } from "./Secrets";
import { Settings } from "./Settings";
import { Sidebar } from "./Sidebar";

const sorts: [Sort, string][] = [
  ["added", "Date added"],
  ["modified", "Date edited"],
  ["name", "Name"],
  ["kind", "Kind"],
  ["size", "Size"],
];

const kinds: [string | null, string][] = [
  [null, "Any kind"],
  ["image", "Pictures"],
  ["video", "Videos"],
  ["audio", "Audio"],
  ["pdf", "PDFs"],
  ["text", "Text files"],
  ["note", "Notes"],
  ["secret", "Secrets"],
];
const dates: [number | null, string][] = [
  [null, "Any time"],
  [7, "Past week"],
  [30, "Past month"],
  [365, "Past year"],
];

function Toolbar({ title }: { title: string }) {
  const { items, search, sort, descending, layout, inspector, selection, loaded, kind, days } = useStore();
  const chosen = selection.ids.size;
  const inTrash = useStore((s) => s.place.view === "trash" && !s.place.collection);
  const [emptying, setEmptying] = useState(false);
  return (
    <header data-tauri-drag-region className="@container flex h-[52px] shrink-0 items-center gap-1 pr-3 pl-5">
      <div className="pointer-events-none min-w-0 flex-1">
        <h1 className="truncate text-lg leading-5 font-semibold">{title}</h1>
        <p className="h-4 truncate text-sm text-soft">
          {loaded && (chosen > 1 ? `${chosen} of ${items.length} selected` : count(items.length, "item"))}
        </p>
      </div>
      <div className="relative mr-1 w-[190px] min-w-24 shrink">
        <Search size={13} className="pointer-events-none absolute top-[7px] left-2 text-faint" />
        <input
          id="search"
          value={search}
          placeholder="Search"
          aria-label="Search"
          spellCheck={false}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setSearch("");
              e.currentTarget.blur();
            }
          }}
          className="h-7 w-full rounded-md bg-ink/6 pr-6 pl-7 outline-none focus:bg-raised focus:shadow-[0_0_0_1px_var(--accent)]"
        />
        {search && (
          <button type="button" aria-label="Clear search" onClick={() => setSearch("")} className="absolute inset-y-0 right-0 grid w-6 place-items-center text-faint hover:text-ink">
            <X size={12} />
          </button>
        )}
      </div>
      <Menu
        align="end"
        entries={[
          ...kinds.map(([id, label]) => ({ label, checked: kind === id, run: () => setFilter({ kind: id }) })),
          "divider",
          ...dates.map(([id, label]) => ({ label, checked: days === id, run: () => setFilter({ days: id }) })),
        ]}
      >
        <IconButton label="Filter" active={!!(kind || days)}>
          <ListFilter size={15} />
        </IconButton>
      </Menu>
      <Menu
        align="end"
        entries={sorts.map(([id, label]) => ({
          label,
          checked: sort === id,
          hint: sort === id ? (descending ? "↓" : "↑") : undefined,
          run: () => setSort(id),
        }))}
      >
        <IconButton label="Sort">
          <ArrowDownUp size={15} />
        </IconButton>
      </Menu>
      <IconButton
        label={layout === "grid" ? "Show as list" : "Show as grid"}
        onClick={() => setLayout(layout === "grid" ? "list" : "grid")}
      >
        {layout === "grid" ? <List size={16} /> : <LayoutGrid size={15} />}
      </IconButton>
      <IconButton label="Info" hint={shortcut("I")} active={inspector} onClick={toggleInspector}>
        <PanelRight size={16} />
      </IconButton>
      <span className="w-1" />
      {inTrash ? (
        <Button disabled={!items.length} onClick={() => setEmptying(true)}>
          <Trash2 size={14} /> Empty Trash
        </Button>
      ) : (
        <>
          <Menu
            align="end"
            entries={[
              { label: "New note", icon: <StickyNote size={14} />, hint: shortcut("N"), run: () => void newNote() },
              { label: "Add a folder…", icon: <FolderInput size={14} />, run: () => run("add-folder") },
              { label: "New secret…", icon: <KeyRound size={14} />, run: () => show({ type: "secret-editor", id: null }) },
            ]}
          >
            <Button aria-label="New item">
              <Plus size={14} /> <span className="@max-xl:hidden">New</span>
            </Button>
          </Menu>
          <Button look="primary" aria-label="Add files" onClick={() => void bringIn(api.importFiles(useStore.getState().place.collection))}>
            <Import size={14} /> <span className="@max-xl:hidden">Add files</span>
          </Button>
        </>
      )}
      {emptying && <EmptyTrash onClose={() => setEmptying(false)} />}
    </header>
  );
}

const typing = () =>
  document.activeElement?.matches("input, textarea, [contenteditable]") ?? false;

function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Already used by whatever was on top, which may be gone by now.
      if (e.defaultPrevented) return;
      const s = useStore.getState();
      const command = e.metaKey || e.ctrlKey;
      const covered = !!document.querySelector("[role=dialog], [role=menu], [role=listbox][data-state]");
      if (command && !e.shiftKey && !e.altKey) {
        const key = e.key.toLowerCase();
        const actions: Record<string, () => void> = {
          l: () => run("lock"),
          ",": () => run("settings"),
          ...(covered
            ? {}
            : {
                f: () => run("find"),
                n: () => run("new-note"),
                o: () => run("add-files"),
                i: () => run("info"),
                ...(typing() || s.open ? {} : { a: selectAll, Backspace: () => void trash([...s.selection.ids]) }),
              }),
        };
        const action = actions[key] ?? actions[e.key];
        if (action) {
          e.preventDefault();
          action();
        }
        return;
      }
      if (covered) return;
      if (e.key === "Escape" && s.open?.type === "note") return show(null);
      if (typing() || s.open) return;
      // A focused button keeps its own Space and Enter.
      if (document.activeElement?.closest("button") && (e.key === " " || e.key === "Enter")) return;
      const steps: Record<string, number> = {
        ArrowLeft: -1,
        ArrowRight: 1,
        ArrowUp: -rowStep.current,
        ArrowDown: rowStep.current,
      };
      const by = steps[e.key];
      const items = selectedItems(s);
      if (by) step(by, e.shiftKey);
      else if ((e.key === " " || e.key === "Enter") && items.length === 1) openItem(items[0]!);
      else if (e.key === "Delete" && !items[0]?.trashed_at) void trash(items.map((i) => i.id));
      else if (e.key === "Escape") clearSelection();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

const clamp = (width: number) => Math.min(320, Math.max(188, width));

function Importing() {
  const importing = useStore((s) => s.importing);
  if (!importing || importing[0] >= importing[1]) return null;
  const [done, total] = importing;
  return (
    <div role="status" className="fade flex h-8 shrink-0 items-center gap-3 border-t border-line px-5 text-sm text-soft">
      Encrypting {done + 1} of {total}
      <span className="h-[3px] w-32 overflow-hidden rounded-full bg-line">
        <span className="block h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${(done / total) * 100}%` }} />
      </span>
      <button type="button" onClick={() => void api.cancelImport()} className="rounded-sm px-1.5 hover:bg-hover hover:text-ink">
        Stop
      </button>
    </div>
  );
}

export function Library() {
  const { place, overview, open, inspector, celebrate } = useStore();
  const [width, setWidth] = useState(() => clamp(Number(localStorage.getItem("sidebar")) || 224));
  const resizing = useRef(false);
  useKeyboard();
  const title = place.collection
    ? (overview?.collections.find((c) => c.id === place.collection)?.name ?? "")
    : place.tag
      ? `#${place.tag}`
      : (places[place.view] ?? notices[place.view] ?? "");

  return (
    <div className="flex h-full">
      <div className="shrink-0" style={{ width }}>
        <Sidebar />
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        className="relative z-10 -mx-1 w-2 shrink-0 cursor-col-resize"
        onPointerDown={(e) => {
          resizing.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => resizing.current && setWidth(clamp(e.clientX))}
        onPointerUp={() => {
          resizing.current = false;
          localStorage.setItem("sidebar", String(width));
        }}
      >
        <span className="absolute inset-y-0 left-1 w-px bg-line" />
      </div>
      <main className="flex min-w-0 flex-1 flex-col">
        {open?.type === "note" ? (
          <NoteEditor id={open.id} />
        ) : (
          <>
            <Toolbar title={title} />
            <div className="flex min-h-0 flex-1">
              <div className={cx("flex min-w-0 flex-1 flex-col")}>
                <Browser label={title} />
              </div>
              {inspector && <Inspector />}
            </div>
          </>
        )}
        <Importing />
      </main>
      {open?.type === "preview" && <Preview id={open.id} />}
      {open?.type === "secret" && <SecretCard id={open.id} />}
      {open?.type === "secret-editor" && <SecretEditor key={open.id} id={open.id} />}
      {open?.type === "settings" && <Settings tab={open.tab} />}
      {celebrate && !open && (
        <Sheet title="All synced" width={320} bare onClose={() => useStore.setState({ celebrate: false })}>
          <div className="px-6 pt-7 pb-5 text-center">
            <Mascot size={140} awake className="mx-auto" />
            <h2 className="mt-4 text-lg font-semibold">Safe in two places now</h2>
            <p className="mt-1 text-soft">
              Your vault is in your Drive, sealed. Sign in on another computer and it'll be there.
            </p>
            <Button look="primary" className="mt-5 px-6!" onClick={() => useStore.setState({ celebrate: false })}>
              Lovely
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
