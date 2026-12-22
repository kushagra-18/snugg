import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, Heart } from "lucide-react";
import { type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import { Mascot } from "../brand/Mascot";
import { api, type Item } from "../lib/api";
import { bytes, day, kindOf, monthOf } from "../lib/format";
import {
  bringIn,
  clearSelection,
  newNote,
  openItem,
  select,
  selectedItems,
  setFilter,
  setSearch,
  setSort,
  show,
  type Sort,
  useStore,
} from "../lib/store";
import { Button, Confirm, cx, type Entry, RightClick } from "../ui/controls";
import { CloudMark, ItemArt } from "../ui/ItemArt";
import { itemEntries, purgeQuestion } from "./menus";

/** How many items a step up or down covers in the layout on screen. */
export const rowStep = { current: 1 };

function useWidth(ref: React.RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

const press = (item: Item) => ({
  "data-item": item.id,
  onMouseDown: (e: MouseEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    select(item.id, { toggle: e.metaKey || e.ctrlKey, range: e.shiftKey });
  },
  onContextMenu: () => {
    if (!useStore.getState().selection.ids.has(item.id)) select(item.id);
  },
  onDoubleClick: () => openItem(item),
});

function Tile({ item, selected }: { item: Item; selected: boolean }) {
  return (
    <div
      role="option"
      aria-selected={selected}
      aria-label={item.name}
      {...press(item)}
      className="flex min-w-0 flex-col items-center px-1.5 pt-1.5"
    >
      <div
        className={cx(
          "grid h-[128px] w-full max-w-[148px] place-items-center rounded-lg",
          selected && "bg-ink/9",
        )}
      >
        <ItemArt item={item} size={104} />
      </div>
      <div className="mt-1.5 flex max-w-full items-start gap-1">
        <span
          className={cx(
            "line-clamp-2 rounded-sm px-1.5 text-center break-words",
            selected && "bg-accent text-on-accent",
          )}
        >
          {item.name}
        </span>
      </div>
      <div className="mt-0.5 flex h-4 items-center gap-1 text-faint">
        {item.favorite && <Heart size={11} fill="currentColor" className="text-danger/75" />}
        <CloudMark item={item} />
      </div>
    </div>
  );
}

function Rows({
  heights,
  children,
  label,
  focusRow,
}: {
  heights: number[];
  children: (index: number) => ReactNode;
  label: string;
  focusRow: number;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const rows = useVirtualizer({
    count: heights.length,
    getScrollElement: () => scroller.current,
    estimateSize: (n) => heights[n] ?? 100,
    overscan: 4,
    paddingEnd: 20,
  });
  useEffect(() => rows.measure(), [heights, rows]);
  useEffect(() => {
    if (focusRow >= 0) rows.scrollToIndex(focusRow, { align: "auto" });
  }, [focusRow, rows]);
  return (
    <div
      ref={scroller}
      role="listbox"
      aria-label={label}
      aria-multiselectable
      onMouseDown={(e) => e.button === 0 && clearSelection()}
      className="min-h-0 flex-1 overflow-y-auto px-4 [scrollbar-gutter:stable]"
    >
      <div className="relative w-full" style={{ height: rows.getTotalSize() }}>
        {rows.getVirtualItems().map((row) => (
          <div
            key={row.key}
            className="absolute inset-x-0 top-0"
            style={{ height: row.size, transform: `translateY(${row.start}px)` }}
          >
            {children(row.index)}
          </div>
        ))}
      </div>
    </div>
  );
}

function Grid({ width, label }: { width: number; label: string }) {
  const { items, selection } = useStore();
  const columns = Math.max(2, Math.floor((width - 32) / 156));
  rowStep.current = columns;
  const heights = useMemo(
    () => Array.from({ length: Math.ceil(items.length / columns) }, () => 204),
    [items.length, columns],
  );
  const at = items.findIndex((i) => i.id === selection.focus);
  return (
    <Rows heights={heights} label={label} focusRow={at < 0 ? -1 : Math.floor(at / columns)}>
      {(index) => (
        <div className="grid pt-2" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {items.slice(index * columns, (index + 1) * columns).map((item) => (
            <Tile key={item.id} item={item} selected={selection.ids.has(item.id)} />
          ))}
        </div>
      )}
    </Rows>
  );
}

/** Edge-to-edge pictures by month, when sorted by date. */
function Gallery({ width, label }: { width: number; label: string }) {
  const { items, selection, sort } = useStore();
  const columns = Math.max(3, Math.round((width - 32) / 168));
  // 32 for the padding and 11 for the scrollbar.
  const side = Math.floor((width - 43 - (columns - 1) * 4) / columns);
  rowStep.current = columns;

  const { rows, heights, rowOf } = useMemo(() => {
    const rows: (string | Item[])[] = [];
    const rowOf = new Map<string, number>();
    const dated = sort === "added" || sort === "modified";
    let heading = "";
    for (const item of items) {
      const month = dated ? monthOf(sort === "added" ? item.created_at : item.modified_at) : "";
      if (month !== heading) rows.push((heading = month));
      const last = rows.at(-1);
      if (Array.isArray(last) && last.length < columns) last.push(item);
      else rows.push([item]);
      rowOf.set(item.id, rows.length - 1);
    }
    return { rows, rowOf, heights: rows.map((r) => (typeof r === "string" ? 42 : side + 4)) };
  }, [items, sort, columns, side]);

  return (
    <Rows heights={heights} label={label} focusRow={rowOf.get(selection.focus ?? "") ?? -1}>
      {(index) => {
        const row = rows[index];
        if (typeof row === "string") return <h2 className="pt-4 pl-0.5 font-semibold">{row}</h2>;
        return (
          <div className="flex gap-1">
            {row?.map((item) => {
              const selected = selection.ids.has(item.id);
              return (
                <div
                  key={item.id}
                  role="option"
                  aria-selected={selected}
                  aria-label={item.name}
                  title={item.name}
                  {...press(item)}
                  style={{ width: side, height: side }}
                  className="relative grid shrink-0 place-items-center overflow-hidden rounded-[3px] bg-side"
                >
                  <ItemArt item={item} size={side * 0.6} crop />
                  {selected && (
                    <span className="absolute inset-0 rounded-[3px] shadow-[inset_0_0_0_3px_var(--accent),inset_0_0_0_4px_var(--bg)]" />
                  )}
                  {item.favorite && (
                    <Heart size={13} fill="currentColor" className="absolute right-1.5 bottom-1.5 text-[#fffdf9] drop-shadow-[0_1px_1px_#0006]" />
                  )}
                </div>
              );
            })}
          </div>
        );
      }}
    </Rows>
  );
}

const template = "minmax(120px,1fr) minmax(76px,128px) 72px 88px 22px";

function Table({ label }: { label: string }) {
  const { items, selection, sort, descending } = useStore();
  rowStep.current = 1;
  const heights = useMemo(() => items.map(() => 32), [items]);
  const Head = ({ id, children, right }: { id: Sort; children: ReactNode; right?: boolean }) => (
    <button
      type="button"
      onClick={() => setSort(id)}
      className={cx("flex items-center gap-1 hover:text-ink", right && "justify-end", sort === id && "text-ink")}
    >
      {children}
      {sort === id && (descending ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
    </button>
  );
  return (
    <>
      <div
        className="mr-[27px] ml-4 grid h-7 shrink-0 gap-3 border-b border-line px-2 text-sm text-soft"
        style={{ gridTemplateColumns: template }}
      >
        <Head id="name">Name</Head>
        <Head id="kind">Kind</Head>
        <Head id="size" right>Size</Head>
        <Head id={sort === "modified" ? "modified" : "added"}>{sort === "modified" ? "Edited" : "Added"}</Head>
      </div>
      <Rows heights={heights} label={label} focusRow={items.findIndex((i) => i.id === selection.focus)}>
        {(index) => {
          const item = items[index]!;
          const selected = selection.ids.has(item.id);
          return (
            <div
              role="option"
              aria-selected={selected}
              aria-label={item.name}
              {...press(item)}
              className={cx(
                "grid h-8 items-center gap-3 rounded-md px-2",
                selected ? "bg-tint" : index % 2 === 1 && "bg-ink/[0.022]",
              )}
              style={{ gridTemplateColumns: template }}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="grid w-7 shrink-0 place-items-center">
                  <ItemArt item={item} size={24} />
                </span>
                <span className="truncate">{item.name}</span>
                {item.favorite && <Heart size={11} fill="currentColor" className="shrink-0 text-danger/75" />}
              </span>
              <span className="truncate text-soft">{kindOf(item)}</span>
              <span className="text-right text-soft tabular-nums">{bytes(item.size)}</span>
              <span className="truncate text-soft">
                {day(sort === "modified" ? item.modified_at : item.created_at)}
              </span>
              <CloudMark item={item} />
            </div>
          );
        }}
      </Rows>
    </>
  );
}

const quiet: Record<string, [string, string]> = {
  media: ["No photos or videos yet", "Drop some here to tuck them in."],
  documents: ["No documents yet", "Contracts, scans, certificates. Drop them here."],
  notes: ["No notes yet", "For the things you'd rather not leave lying around."],
  secrets: ["No secrets yet", "Logins, API keys, cards, recovery codes."],
  favorites: ["No favorites yet", "Right-click anything to add it."],
  recent: ["Nothing new this month", "Whatever you add next will show up here."],
  trash: ["The Trash is empty", "Things you delete wait here until you empty it."],
};

function Nothing() {
  const { place, search, overview, kind, days } = useStore();
  const everything = place.view === "all" && !place.collection && !place.tag;
  if (search)
    return (
      <Blank title={`Nothing matches “${search.trim()}”`} text="Names, notes, tags and text are searched.">
        <Button onClick={() => setSearch("")}>Clear search</Button>
      </Blank>
    );
  if (kind || days)
    return (
      <Blank title="Nothing matches the filter" text="Try another kind or a longer time.">
        <Button onClick={() => setFilter({ kind: null, days: null })}>Clear filter</Button>
      </Blank>
    );
  if (everything && !overview?.counts.trash)
    return (
      <Blank
        art={<Mascot size={170} className="mb-3" />}
        title="It's nice and quiet in here"
        text="Drop files anywhere in this window. They're encrypted on this computer, and the originals stay put."
      >
        <Button look="primary" onClick={() => void bringIn(api.importFiles(null))}>
          Add files
        </Button>
        <Button onClick={() => void newNote()}>Write a note</Button>
      </Blank>
    );
  const [title, text] = quiet[place.view] ?? ["Nothing here yet", "Drop files here, or add things from the right-click menu."];
  if (place.collection) return <Blank title="Nothing here yet" text="Drop files here, or right-click something to add it." />;
  return (
    <Blank title={title} text={text}>
      {place.view === "notes" && <Button onClick={() => void newNote()}>Write a note</Button>}
      {place.view === "secrets" && (
        <Button onClick={() => show({ type: "secret-editor", id: null })}>Add a secret</Button>
      )}
    </Blank>
  );
}

function Blank({ title, text, art, children }: { title: string; text: string; art?: ReactNode; children?: ReactNode }) {
  return (
    <div className="grid flex-1 place-items-center px-8 pb-16">
      <div className="appear max-w-[300px] text-center">
        {art && <div className="flex justify-center">{art}</div>}
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-1 text-soft">{text}</p>
        {children && <div className="mt-4 flex justify-center gap-2">{children}</div>}
      </div>
    </div>
  );
}

export function Browser({ label }: { label: string }) {
  const { items, loaded, layout, place, dragging } = useStore();
  const [asking, setAsking] = useState<Item[] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);

  let content: ReactNode = null;
  if (loaded && !items.length) content = <Nothing />;
  else if (width > 0) {
    if (layout === "list") content = <Table label={label} />;
    else if (place.view === "media") content = <Gallery width={width} label={label} />;
    else content = <Grid width={width} label={label} />;
  }
  return (
    <>
      <LazyRightClick onPurge={setAsking}>
        <div ref={box} className="relative flex min-h-0 flex-1 flex-col">
          {content}
          {dragging && (
            <div className="fade pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-lg border-2 border-dashed border-accent bg-bg/85">
              <p className="text-lg font-semibold">{place.collection ? `Drop to add to ${label}` : "Drop to tuck in"}</p>
            </div>
          )}
        </div>
      </LazyRightClick>
      {asking && <Confirm {...purgeQuestion(asking)} onClose={() => setAsking(null)} />}
    </>
  );
}

/** One menu for the whole area, built from the selection as it opens. */
function LazyRightClick({ children, onPurge }: { children: ReactNode; onPurge: (items: Item[]) => void }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onContextMenuCapture={(e) => {
        const target = (e.target as HTMLElement).closest<HTMLElement>("[data-item]");
        if (!target) {
          clearSelection();
          setEntries([
            { label: "Add files…", run: () => void bringIn(api.importFiles(useStore.getState().place.collection)) },
            { label: "New note", run: () => void newNote() },
            { label: "New secret…", run: () => show({ type: "secret-editor", id: null }) },
          ]);
          return;
        }
        const id = target.dataset.item!;
        if (!useStore.getState().selection.ids.has(id)) select(id);
        const items = selectedItems(useStore.getState());
        setEntries(itemEntries(items, () => onPurge(items)));
      }}
    >
      <RightClick entries={entries}>{children}</RightClick>
    </div>
  );
}
