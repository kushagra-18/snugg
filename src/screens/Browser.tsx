import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, Heart } from "lucide-react";
import { type MouseEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Mascot } from "../brand/Mascot";
import { Nib } from "../brand/Nib";
import { api, type Item } from "../lib/api";
import { bytes, day, kindOf, monthOf } from "../lib/format";
import {
  bringIn,
  clearSelection,
  newNote,
  openItem,
  searchEverything,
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
import { Marked } from "../ui/Marked";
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

/** A snippet without its Markdown. */
const plain = (text?: string | null) => text?.replace(/[*`~]+|(^|\s)[#>|-]+(?=\s)|\[[ xX]\]\s/g, "$1").replace(/\s+/g, " ").trim() ?? "";

function Tile({ item, selected }: { item: Item; selected: boolean }) {
  return (
    <div
      role="option"
      aria-selected={selected}
      aria-label={item.name}
      {...press(item)}
      className={cx("group flex min-w-0 flex-col items-center rounded-lg px-2 pt-2 pb-2.5", selected ? "bg-tint" : "hover:bg-hover")}
    >
      <div className="grid h-[122px] w-full place-items-center">
        <ItemArt item={item} size={106} />
      </div>
      <span className="mt-2 line-clamp-2 max-w-full text-center font-medium break-words">
        <Marked text={item.name} hits={item.found?.hits} />
      </span>
      <span className="mt-0.5 flex max-w-full items-center gap-1 text-sm text-soft">
        {item.favorite && <Heart size={11} fill="currentColor" aria-label="Favorite" className="shrink-0 text-rose" />}
        <CloudMark item={item} />
        <span className="truncate" title={plain(item.found?.snippet) || undefined}>{plain(item.found?.snippet) || kindOf(item)}</span>
      </span>
    </div>
  );
}

/** Things in rows, with headings between groups. */
function useRows(items: Item[], columns: number, headingOf: (item: Item) => string) {
  return useMemo(() => {
    const rows: (string | Item[])[] = [];
    const rowOf = new Map<string, number>();
    let heading = "";
    for (const item of items) {
      const next = headingOf(item);
      if (next !== heading) rows.push((heading = next));
      const last = rows.at(-1);
      if (Array.isArray(last) && last.length < columns) last.push(item);
      else rows.push([item]);
      rowOf.set(item.id, rows.length - 1);
    }
    return { rows, rowOf };
  }, [items, columns, headingOf]);
}

const closeness = (item: Item) => (item.found?.close ? "Close matches" : "");
const Heading = ({ children }: { children: string }) => <h2 className="pt-4 pl-2 text-lg leading-5 font-semibold">{children}</h2>;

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
  const columns = Math.max(2, Math.floor((width - 32) / 160));
  rowStep.current = columns;
  const { rows, rowOf } = useRows(items, columns, closeness);
  // The Mac's text is a size smaller, but the line height is the same.
  const heights = useMemo(() => rows.map((r) => (typeof r === "string" ? 44 : 206)), [rows]);
  return (
    <Rows heights={heights} label={label} focusRow={rowOf.get(selection.focus ?? "") ?? -1}>
      {(index) => {
        const row = rows[index]!;
        if (typeof row === "string") return <Heading>{row}</Heading>;
        return (
          <div className="grid items-start gap-x-1 pt-1" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {row.map((item) => (
              <Tile key={item.id} item={item} selected={selection.ids.has(item.id)} />
            ))}
          </div>
        );
      }}
    </Rows>
  );
}

/** Edge-to-edge pictures by month, when sorted by date. */
function Gallery({ width, label }: { width: number; label: string }) {
  const { items, selection, sort } = useStore();
  const columns = Math.max(3, Math.round((width - 32) / 168));
  // 32 for the padding and 11 for the scrollbar.
  const side = Math.floor((width - 43 - (columns - 1) * 6) / columns);
  rowStep.current = columns;

  const headingOf = useCallback(
    (item: Item) =>
      closeness(item) || (sort === "added" ? monthOf(item.created_at) : sort === "modified" ? monthOf(item.modified_at) : ""),
    [sort],
  );
  const { rows, rowOf } = useRows(items, columns, headingOf);
  const heights = useMemo(() => rows.map((r) => (typeof r === "string" ? 44 : side + 6)), [rows, side]);

  return (
    <Rows heights={heights} label={label} focusRow={rowOf.get(selection.focus ?? "") ?? -1}>
      {(index) => {
        const row = rows[index];
        if (typeof row === "string") return <Heading>{row}</Heading>;
        return (
          <div className="flex gap-1.5">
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
                  className="relative grid shrink-0 place-items-center overflow-hidden rounded-md bg-side"
                >
                  <ItemArt item={item} size={side * 0.6} crop />
                  {selected && (
                    <span className="absolute inset-0 rounded-md shadow-[inset_0_0_0_3px_var(--accent),inset_0_0_0_5px_var(--bg)]" />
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

/** Columns give way as the space does, least useful first. */
const template = (width: number) =>
  width > 620 ? "minmax(120px,1fr) minmax(76px,128px) 72px 92px 22px" : width > 440 ? "minmax(120px,1fr) 72px 92px 22px" : "minmax(0,1fr) 92px 22px";

function Table({ width, label }: { width: number; label: string }) {
  const { items, selection, sort, descending } = useStore();
  rowStep.current = 1;
  const { rows, rowOf } = useRows(items, 1, closeness);
  const heights = useMemo(() => rows.map((r) => (typeof r === "string" ? 44 : 36)), [rows]);
  const gridTemplateColumns = template(width);
  const showKind = width > 620;
  const showSize = width > 440;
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
        style={{ gridTemplateColumns }}
      >
        <Head id="name">Name</Head>
        {showKind && <Head id="kind">Kind</Head>}
        {showSize && <Head id="size" right>Size</Head>}
        <Head id={sort === "modified" ? "modified" : "added"}>{sort === "modified" ? "Edited" : "Added"}</Head>
      </div>
      <Rows heights={heights} label={label} focusRow={rowOf.get(selection.focus ?? "") ?? -1}>
        {(index) => {
          const row = rows[index]!;
          if (typeof row === "string") return <Heading>{row}</Heading>;
          const item = row[0]!;
          const selected = selection.ids.has(item.id);
          return (
            <div
              role="option"
              aria-selected={selected}
              aria-label={item.name}
              {...press(item)}
              className={cx(
                "grid h-[35px] items-center gap-3 rounded-md px-2",
                selected ? "bg-tint" : "hover:bg-hover",
              )}
              style={{ gridTemplateColumns }}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="grid w-7 shrink-0 place-items-center">
                  <ItemArt item={item} size={25} />
                </span>
                <span className={cx("truncate", item.found?.snippet && "shrink-0 max-w-[60%]")}><Marked text={item.name} hits={item.found?.hits} /></span>
                {item.favorite && <Heart size={11} fill="currentColor" className="shrink-0 text-rose" />}
                {item.found?.snippet && <span className="min-w-0 truncate text-sm text-soft">{plain(item.found.snippet)}</span>}
              </span>
              {showKind && <span className="truncate text-soft">{kindOf(item)}</span>}
              {showSize && <span className="text-right text-soft tabular-nums">{bytes(item.size)}</span>}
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
      <Blank title={`Nothing matches “${search.trim()}”`} text={everything ? "Small typos are fine, so it may just not be here. Hidden values are never searched." : "It might be somewhere else in the vault."}>
        {!everything && <Button look="primary" onClick={searchEverything}>Search everything</Button>}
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

function Blank({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <div className="grid flex-1 place-items-center px-8 pb-16">
      <div className="appear max-w-[300px] text-center">
        <Nib size={150} className="mx-auto mb-4 block" />
        <h2 className="text-xl font-semibold text-balance">{title}</h2>
        <p className="mt-1.5 text-balance text-soft">{text}</p>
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
    if (layout === "list") content = <Table width={width} label={label} />;
    else if (place.view === "media") content = <Gallery width={width} label={label} />;
    else content = <Grid width={width} label={label} />;
  }
  return (
    <>
      <LazyRightClick onPurge={setAsking}>
        <div ref={box} className="relative flex min-h-0 flex-1 flex-col">
          {content}
          {dragging && (
            <div className="fade pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-xl border-2 border-dashed border-accent bg-bg/90">
              <p className="text-center font-display text-xl font-semibold">
                <Mascot size={130} awake className="mx-auto mb-3" />
                {place.collection ? `Drop to add to ${label}` : "Drop to tuck in"}</p>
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
