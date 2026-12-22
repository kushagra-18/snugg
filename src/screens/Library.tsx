import { ArchiveRestore, ArrowDownUp, Download, Ellipsis, FolderInput, Heart, Import, KeyRound, LayoutGrid, List, ListFilter, PanelRight, Plus, Search, StickyNote, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Nib } from "../brand/Nib";
import { api } from "../lib/api";
import { count, shortcut } from "../lib/format";
import {
  bringIn,
  clearSelection,
  exportItems,
  favorite,
  newNote,
  notices,
  openFirst,
  openItem,
  places,
  restore,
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
import { Button, Confirm, cx, IconButton, Menu, Sheet } from "../ui/controls";
import { SidebarButton } from "../ui/SidebarButton";
import { useNarrow } from "../ui/useNarrow";
import { Browser, rowStep } from "./Browser";
import { Drive } from "./Drive";
import { EmptyTrash } from "./EmptyTrash";
import { Inspector } from "./Inspector";
import { itemEntries, purgeQuestion } from "./menus";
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

function SearchBox() {
  const search = useStore((s) => s.search);
  return (
    <div className="relative mr-1 w-[280px] min-w-20 shrink-[20]">
      <Search size={14} className="pointer-events-none absolute top-2 left-2.5 text-faint" />
      <input
        id="search"
        value={search}
        placeholder="Search"
        aria-label="Search"
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            setSearch("");
            e.currentTarget.blur();
          } else if (e.key === "ArrowDown") {
            e.currentTarget.blur();
            step(1);
          } else if (e.key === "Enter" && search.trim()) {
            e.currentTarget.blur();
            void openFirst();
          } else return;
          e.preventDefault();
        }}
        className="peer h-[30px] w-full rounded-full border border-transparent bg-ink/6 pr-12 pl-8 text-ellipsis outline-none @max-lg:not-focus:placeholder:text-transparent transition-[background,box-shadow] duration-100 hover:bg-ink/9 focus:border-accent focus:bg-raised focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_18%,transparent)]"
      />
      {search ? (
        <button type="button" aria-label="Clear search" onClick={() => setSearch("")} className="absolute inset-y-0 right-1 grid w-6 place-items-center text-faint hover:text-ink">
          <X size={13} />
        </button>
      ) : (
        <kbd className="pointer-events-none absolute top-[7px] right-3 font-sans text-sm text-faint peer-focus:hidden @max-3xl:hidden">{shortcut("F")}</kbd>
      )}
    </div>
  );
}

function LayoutSwitch() {
  const layout = useStore((s) => s.layout);
  const options = [["grid", "Show as grid", LayoutGrid], ["list", "Show as list", List]] as const;
  return (
    <div role="group" aria-label="Layout" className="mx-0.5 flex rounded-md bg-ink/6 p-0.5 @max-lg:hidden">
      {options.map(([id, label, Icon]) => (
        <button
          key={id}
          type="button"
          aria-label={label}
          aria-pressed={layout === id}
          title={label}
          onClick={() => setLayout(id)}
          className={cx("grid h-[26px] w-7 place-items-center rounded-sm transition-colors duration-100", layout === id ? "bg-raised text-ink shadow-[0_1px_2px_#0000001f]" : "text-soft hover:text-ink")}
        >
          <Icon size={15} />
        </button>
      ))}
    </div>
  );
}

function Toolbar({ title }: { title: string }) {
  const { items, search, sort, descending, inspector, selection, loaded, kind, days } = useStore();
  const chosen = selection.ids.size;
  const inTrash = useStore((s) => s.place.view === "trash" && !s.place.collection);
  const [emptying, setEmptying] = useState(false);
  const filters = [
    kind && { label: kinds.find(([id]) => id === kind)?.[1], clear: () => setFilter({ kind: null }) },
    days && { label: dates.find(([id]) => id === days)?.[1], clear: () => setFilter({ days: null }) },
  ].filter((f) => !!f);
  return (
    <div className="@container shrink-0">
      <header data-tauri-drag-region className="group/bar flex h-[52px] items-center gap-1 pr-3 pl-5">
        <SidebarButton />
        <div className={cx("pointer-events-none min-w-[72px] flex-[1_0_auto] @max-3xl:max-w-[38%] @max-lg:group-has-[#search:focus]/bar:hidden", search && "@max-lg:hidden")}>
          <h1 className="truncate text-lg leading-5 font-semibold">{title}</h1>
          <p className="h-4 truncate text-sm text-soft">
            {loaded && (chosen > 1 ? `${chosen} of ${items.length} selected` : search.trim() ? `${items.length || "Nothing"} found` : count(items.length, "item"))}
          </p>
        </div>
        <SearchBox />
        <Menu
          align="end"
          entries={[
            ...kinds.map(([id, label]) => ({ label, checked: kind === id, run: () => setFilter({ kind: id }) })),
            "divider",
            ...dates.map(([id, label]) => ({ label, checked: days === id, run: () => setFilter({ days: id }) })),
          ]}
        >
          <IconButton label="Filter" active={!!(kind || days)}>
            <ListFilter size={16} />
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
        <LayoutSwitch />
        <IconButton label="Info" hint={shortcut("I")} active={inspector} onClick={toggleInspector} className="@max-lg:hidden">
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
                { label: "New note", icon: <StickyNote size={15} className="text-sand" />, hint: shortcut("N"), run: () => void newNote() },
                { label: "New secret…", icon: <KeyRound size={15} className="text-moss" />, run: () => show({ type: "secret-editor", id: null }) },
                { label: "Add a folder…", icon: <FolderInput size={15} className="text-sky" />, run: () => run("add-folder") },
              ]}
            >
              <Button aria-label="New item" title="New item">
                <Plus size={15} /> <span className="@max-3xl:hidden">New</span>
              </Button>
            </Menu>
            <Button look="primary" aria-label="Add files" title={`Add files (${shortcut("O")})`} onClick={() => void bringIn(api.importFiles(useStore.getState().place.collection))}>
              <Import size={15} /> <span className="@max-3xl:hidden">Add files</span>
            </Button>
          </>
        )}
        {emptying && <EmptyTrash onClose={() => setEmptying(false)} />}
      </header>
      {filters.length > 0 && (
        <div className="fade flex items-center gap-1.5 px-5 pt-0.5 pb-2">
          {filters.map((f) => (
            <button key={f.label} type="button" onClick={f.clear} aria-label={`Remove filter ${f.label}`} className="flex h-6 items-center gap-1 rounded-full bg-tint pr-1.5 pl-2.5 text-sm hover:brightness-95">
              {f.label} <X size={12} className="text-soft" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** What can be done with several things at once, without knowing to right-click. */
function SelectionBar() {
  const store = useStore();
  const items = selectedItems(store);
  const [asking, setAsking] = useState(false);
  if (items.length < 2 && !asking) return null;
  const ids = items.map((i) => i.id);
  const gone = !!items[0]?.trashed_at;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-3">
      <div role="toolbar" aria-label="Selected items" className="appear pointer-events-auto flex items-center gap-0.5 rounded-full border border-line bg-raised py-1 pr-1.5 pl-4 shadow-lift">
        <span className="mr-2 font-medium whitespace-nowrap">{items.length} selected</span>
        {gone ? (
          <IconButton label="Put back" onClick={() => void restore(ids)}><ArchiveRestore size={16} /></IconButton>
        ) : (
          <>
            <IconButton label="Favorite all" onClick={() => void favorite(items)}><Heart size={16} /></IconButton>
            <IconButton label="Save copies" onClick={() => void exportItems(ids)}><Download size={16} /></IconButton>
          </>
        )}
        <Menu align="end" entries={itemEntries(items, () => setAsking(true))}>
          <IconButton label="More actions"><Ellipsis size={16} /></IconButton>
        </Menu>
        <IconButton label={gone ? "Delete forever" : "Move to Trash"} className="text-danger!" onClick={() => (gone ? setAsking(true) : void trash(ids))}><Trash2 size={16} /></IconButton>
        <span className="mx-1 h-4 w-px bg-line-strong" />
        <IconButton label="Clear selection" hint="Esc" onClick={clearSelection}><X size={15} /></IconButton>
      </div>
      {asking && <Confirm {...purgeQuestion(items)} onClose={() => setAsking(false)} />}
    </div>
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
                "\\": () => run("sidebar"),
                1: () => run("grid"),
                2: () => run("list"),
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
      if (e.key === "Escape" && s.drawer) return useStore.setState({ drawer: false });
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

const clamp = (width: number) => Math.min(320, Math.max(200, width));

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
  const { place, overview, open, inspector, celebrate, sidebar, drawer } = useStore();
  const narrow = useNarrow();
  const [width, setWidth] = useState(() => clamp(Number(localStorage.getItem("sidebar")) || 232));
  const resizing = useRef(false);
  useKeyboard();
  const title = place.collection
    ? (overview?.collections.find((c) => c.id === place.collection)?.name ?? "")
    : place.tag
      ? `#${place.tag}`
      : (places[place.view] ?? notices[place.view] ?? "");

  return (
    <div className="flex h-full bg-side">
      {narrow && drawer && (
        <div className="fixed inset-0 z-40 flex">
          <div className="fade absolute inset-0 bg-veil" onClick={() => useStore.setState({ drawer: false })} />
          <div className="slide-in relative w-[264px] shadow-lift"><Sidebar /></div>
        </div>
      )}
      {!narrow && sidebar && (
        <>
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
          />
        </>
      )}
      <main
        className={cx(
          "relative flex min-w-0 flex-1 flex-col overflow-hidden bg-bg",
          !narrow && sidebar && "rounded-l-xl shadow-[0_0_0_1px_var(--line),-2px_0_10px_#0000000a]",
        )}
      >
        {open?.type === "note" ? (
          <NoteEditor id={open.id} />
        ) : (
          <>
            <Toolbar title={title} />
            <div className="@container relative flex min-h-0 flex-1">
              <div className="relative flex min-w-0 flex-1 flex-col">
                <Browser label={title} />
                <SelectionBar />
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
      {open?.type === "drive" && <Drive />}
      {celebrate && !open && (
        <Sheet title="All synced" width={320} bare onClose={() => useStore.setState({ celebrate: false })}>
          <div className="px-6 pt-7 pb-5 text-center">
            <Nib size={140} awake className="mx-auto block" />
            <h2 className="mt-4 text-xl font-semibold">Safe in two places now</h2>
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
