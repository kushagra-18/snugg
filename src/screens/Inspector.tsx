import { Check, Copy, Download, Eye, EyeOff, Heart, Paperclip, Trash2, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { api, type Item, type ItemDetail, type SecretField } from "../lib/api";
import { bytes, count, expiry, kindOf, moment } from "../lib/format";
import { attempt, exportItems, favorite, openItem, refresh, selectedItems, toast, trash, useStore } from "../lib/store";
import { cx, IconButton } from "../ui/controls";
import { ItemArt } from "../ui/ItemArt";
import { ConflictNotice } from "./Conflict";

export function useDetail(id: string | null): ItemDetail | null {
  const revision = useStore((s) => s.revision);
  const [detail, setDetail] = useState<ItemDetail | null>(null);
  useEffect(() => {
    let current = true;
    if (!id) setDetail(null);
    else api.item(id).then((d) => current && setDetail(d), () => current && setDetail(null));
    return () => void (current = false);
  }, [id, revision]);
  return detail?.id === id ? detail : null;
}

/** A field that hides its value until asked, and copies without showing it. */
export function SecretRow({ id, index, field }: { id: string; index: number; field: SecretField }) {
  const [value, setValue] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const seconds = useStore((s) => s.preferences.clear_clipboard_seconds);
  // Revealed values don't stay on screen, or in memory, for long.
  useEffect(() => {
    if (value === null) return;
    const timer = setTimeout(() => setValue(null), 30_000);
    return () => clearTimeout(timer);
  }, [value]);
  const shown = field.concealed ? value : field.value;
  return (
    <div className="group flex items-start gap-1 py-2">
      <div className="min-w-0 flex-1">
        <div className="text-sm text-soft">{field.label}</div>
        <div className={cx("mt-0.5 font-mono break-all whitespace-pre-wrap", shown !== null && "selectable")}>
          {shown ?? <span className="tracking-[0.15em] text-faint">••••••••••</span>}
        </div>
      </div>
      {field.concealed && (
        <IconButton
          label={value === null ? `Show ${field.label}` : `Hide ${field.label}`}
          onClick={async () => {
            if (value !== null) return setValue(null);
            const revealed = await attempt(api.reveal(id, index));
            if (revealed !== undefined) setValue(revealed);
          }}
        >
          {value === null ? <Eye size={14} /> : <EyeOff size={14} />}
        </IconButton>
      )}
      <IconButton
        label={`Copy ${field.label}`}
        onClick={async () => {
          if (!(await attempt(api.copyField(id, index).then(() => true)))) return;
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
          if (seconds) toast(`Copied. It clears itself in ${seconds} seconds.`);
        }}
      >
        {copied ? <Check size={14} className="text-sage" /> : <Copy size={14} />}
      </IconButton>
    </div>
  );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex gap-3 py-[3px]">
    <dt className="w-16 shrink-0 text-soft">{label}</dt>
    <dd className="min-w-0 flex-1 break-words">{children}</dd>
  </div>
);

export function Attachments({ items }: { items: Item[] }) {
  return (
    <ul className="-mx-1.5">
      {items.map((item) => (
        <li key={item.id}>
          <button type="button" onClick={() => openItem(item)} className="flex h-7 w-full items-center gap-2 rounded-sm px-1.5 text-left hover:bg-hover">
            <Paperclip size={13} className="shrink-0 text-soft" />
            <span className="min-w-0 flex-1 truncate">{item.name}</span>
            <span className="text-sm text-soft">{bytes(item.size)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="border-t border-line px-4 py-3">
    <h3 className="mb-1.5 text-sm font-semibold text-soft">{title}</h3>
    {children}
  </section>
);

const cloudWords = {
  local: "On this computer only",
  pending: "Waiting to sync",
  synced: "Synced",
  "cloud-only": "In your Drive, not here yet",
};

function Tags({ item }: { item: ItemDetail }) {
  const known = useStore((s) => s.overview?.tags) ?? [];
  const [text, setText] = useState("");
  const save = (tags: string[]) => attempt(api.change(item.id, { tags }).then(refresh));
  const add = () => {
    if (text.trim()) void save([...item.tags, ...text.split(",")]);
    setText("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1">
      {item.tags.map((tag) => (
        <span key={tag} className="flex h-[22px] items-center gap-0.5 rounded-full bg-tint pr-1 pl-2.5 text-sm">
          {tag}
          <button
            type="button"
            aria-label={`Remove ${tag}`}
            onClick={() => void save(item.tags.filter((t) => t !== tag))}
            className="grid size-4 place-items-center rounded-sm text-soft hover:text-ink"
          >
            <X size={10} />
          </button>
        </span>
      ))}
      <input
        value={text}
        list="known-tags"
        placeholder="Add a tag"
        aria-label="Add a tag"
        onChange={(e) => setText(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            add();
          } else if (e.key === "Backspace" && !text && item.tags.length) {
            void save(item.tags.slice(0, -1));
          }
        }}
        className="h-[22px] min-w-16 flex-1 bg-transparent text-sm outline-none"
      />
      <datalist id="known-tags">
        {known.filter((t) => !item.tags.includes(t)).map((t) => <option key={t} value={t} />)}
      </datalist>
    </div>
  );
}

function NameBox({ item }: { item: ItemDetail }) {
  const [name, setName] = useState(item.name);
  useEffect(() => setName(item.name), [item.name]);
  const save = () => {
    if (!name.trim() || name === item.name) return setName(item.name);
    void attempt(api.change(item.id, { name }).then(refresh));
  };
  return (
    <textarea
      rows={1}
      value={name}
      aria-label="Name"
      onChange={(e) => setName(e.target.value.replace(/\n/g, ""))}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setName(item.name);
      }}
      className="field-sizing-content max-h-24 w-full resize-none rounded-sm bg-transparent px-1 py-0.5 text-center font-display text-lg font-semibold outline-none hover:bg-hover focus:bg-raised focus:shadow-[0_0_0_1px_var(--accent)]"
    />
  );
}

function NoteBox({ item }: { item: ItemDetail }) {
  const [note, setNote] = useState(item.note);
  useEffect(() => setNote(item.note), [item.note]);
  return (
    <textarea
      rows={2}
      value={note}
      placeholder="Anything worth remembering"
      aria-label="Notes"
      onChange={(e) => setNote(e.target.value)}
      onBlur={() => note !== item.note && void attempt(api.change(item.id, { note }).then(refresh))}
      className="field-sizing-content -mx-1.5 block max-h-52 w-[calc(100%+12px)] resize-none rounded-sm bg-transparent px-1.5 py-1 outline-none hover:bg-hover focus:bg-raised focus:shadow-[0_0_0_1px_var(--accent)]"
    />
  );
}

function Details({ item }: { item: ItemDetail }) {
  const syncing = useStore((s) => s.sync.state !== "off");
  return (
    <>
      <div className="px-4 pt-1 pb-3">
        <button
          type="button"
          onDoubleClick={() => openItem(item)}
          tabIndex={-1}
          aria-label="Open"
          className="mb-2 grid h-[150px] w-full place-items-center"
        >
          <ItemArt item={item} size={128} />
        </button>
        <NameBox key={item.id} item={item} />
        <div className="mt-0.5 flex items-center justify-center gap-1 text-soft">
          {kindOf(item)}
          {item.kind === "file" && ` · ${bytes(item.size)}`}
          <IconButton
            label={item.favorite ? "Remove from Favorites" : "Add to Favorites"}
            onClick={() => void favorite([item])}
            className="size-6!"
          >
            <Heart size={14} fill={item.favorite ? "currentColor" : "none"} className={item.favorite ? "text-rose" : ""} />
          </IconButton>
        </div>
      </div>
      <ConflictNotice item={item} className="mx-3 mb-3" />
      {item.secret && (
        <div className="divide-y divide-line border-t border-line px-4">
          {item.secret.fields.map((field, n) => (
            <SecretRow key={`${item.id}${n}`} id={item.id} index={n} field={field} />
          ))}
        </div>
      )}
      {item.attachments.length > 0 && (
        <Section title="Attached">
          <Attachments items={item.attachments} />
        </Section>
      )}
      <Section title="Tags">
        <Tags key={item.id} item={item} />
      </Section>
      <Section title="Notes">
        <NoteBox key={item.id} item={item} />
      </Section>
      <Section title="Details">
        <dl>
          <Fact label="Added">{moment(item.created_at)}</Fact>
          <Fact label="Edited">{moment(item.modified_at)}</Fact>
          {item.expires && (
            <Fact label="Expiry">
              <span className={cx(expiry(item.expires).soon && "text-danger")}>{expiry(item.expires).text}</span>
            </Fact>
          )}
          {syncing && <Fact label="Drive">{cloudWords[item.cloud]}</Fact>}
          {syncing && item.kind === "file" && item.cloud !== "cloud-only" && (
            <Fact label="Offline">{item.pinned ? "Always kept here" : "Available"}</Fact>
          )}
        </dl>
      </Section>
      {item.kind !== "file" && item.versions.length > 1 && (
        <Section title="Earlier versions">
          <ul className="-mx-1.5">
            {item.versions.map((v) => (
              <li key={v.id} className="group flex h-7 items-center rounded-sm px-1.5 hover:bg-hover">
                <span className="flex-1">{moment(v.at)}</span>
                {v.current ? (
                  <span className="text-sm text-soft">Current</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void attempt(api.restoreVersion(item.id, v.id).then(refresh))}
                    className="rounded-sm px-1 text-sm text-accent opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    Go back to this
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

const Several = ({ items }: { items: Item[] }) => (
  <div className="px-4 pt-6 text-center">
    <div className="relative mx-auto h-[130px] w-[150px]">
      {items.slice(0, 3).reverse().map((item, n, all) => (
        <div
          key={item.id}
          className="absolute inset-0 grid place-items-center"
          style={{ transform: `rotate(${(n - (all.length - 1) / 2) * 7}deg)` }}
        >
          <ItemArt item={item} size={96} />
        </div>
      ))}
    </div>
    <p className="mt-3 text-lg font-semibold">{count(items.length, "item")}</p>
    <p className="text-soft">{bytes(items.reduce((sum, i) => sum + i.size, 0))} in all</p>
    {!items[0]!.trashed_at && (
      <div className="mt-3 flex justify-center gap-1">
        <IconButton label="Favorite all" onClick={() => void favorite(items)}><Heart size={15} /></IconButton>
        <IconButton label="Save copies" onClick={() => void exportItems(items.map((i) => i.id))}><Download size={15} /></IconButton>
        <IconButton label="Move to Trash" onClick={() => void trash(items.map((i) => i.id))}><Trash2 size={15} /></IconButton>
      </div>
    )}
  </div>
);

export function Inspector() {
  const store = useStore();
  const items = selectedItems(store);
  const detail = useDetail(items.length === 1 ? items[0]!.id : null);
  return (
    <aside aria-label="Info" className="w-[276px] shrink-0 overflow-y-auto border-l border-line bg-bg pt-3 pb-6 @max-2xl:absolute @max-2xl:inset-y-0 @max-2xl:right-0 @max-2xl:z-30 @max-2xl:shadow-lift">
      {items.length > 1 ? (
        <Several items={items} />
      ) : detail ? (
        <Details item={detail} />
      ) : items.length === 0 ? (
        <p className="px-6 pt-24 text-center text-soft">Select something to see its details.</p>
      ) : null}
    </aside>
  );
}
