import {
  ChevronsUpDown,
  CalendarClock,
  CircleAlert,
  CirclePause,
  Clock,
  Cloud,
  CloudOff,
  FileText,
  Folder,
  Hash,
  Heart,
  Image,
  Inbox,
  KeyRound,
  LaptopMinimal,
  Lock,
  PanelLeft,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Settings,
  StickyNote,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { type ComponentType, type ReactNode, useRef, useState } from "react";

import { DriveLogo } from "../brand/DriveLogo";
import { Nib } from "../brand/Nib";
import { Wordmark } from "../brand/Wordmark";
import { api, type SyncStatus } from "../lib/api";
import { ago, count, shortcut } from "../lib/format";
import { attempt, go, leaveFor, notices, pin, places, refresh, show, toggleSidebar, useStore } from "../lib/store";
import { Confirm, cx, type Entry, IconButton, Menu, RightClick } from "../ui/controls";
import { EmptyTrash } from "./EmptyTrash";

const icons: Record<string, ComponentType<{ size?: number; className?: string }>> = {
  all: Inbox,
  media: Image,
  documents: FileText,
  notes: StickyNote,
  secrets: KeyRound,
  favorites: Heart,
  recent: Clock,
  trash: Trash2,
  conflicts: TriangleAlert,
  expiring: CalendarClock,
};

const tones: Record<string, string> = {
  all: "text-accent",
  media: "text-sky",
  documents: "text-clay",
  notes: "text-sand",
  secrets: "text-moss",
  favorites: "text-rose",
  recent: "text-plum",
  trash: "text-soft",
  conflicts: "text-danger",
  expiring: "text-sand",
};

function Row({
  icon,
  label,
  number,
  active,
  onClick,
  entries,
  tone = "text-soft",
}: {
  icon: ReactNode;
  tone?: string;
  label: string;
  number?: number;
  active: boolean;
  onClick: () => void;
  entries?: Entry[];
}) {
  const row = (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cx(
        "flex h-[30px] w-full items-center gap-2.5 rounded-md px-2 text-left",
        active ? "bg-raised font-medium shadow-[0_1px_2px_#00000014,0_0_0_1px_var(--line)]" : "hover:bg-hover",
      )}
    >
      <span className={tone}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!!number && (
        <span className="text-sm font-normal text-soft tabular-nums">{number.toLocaleString()}</span>
      )}
    </button>
  );
  return entries ? <RightClick entries={entries}>{row}</RightClick> : row;
}

/** Renames in place, like a file. */
function NameField({ value, onDone }: { value: string; onDone: (name: string | null) => void }) {
  const finished = useRef(false);
  const finish = (name: string | null) => {
    if (finished.current) return;
    finished.current = true;
    onDone(name?.trim() || null);
  };
  return (
    <div className="flex h-7 items-center gap-2 px-2">
      <Folder size={15} className="shrink-0 text-soft" />
      <input
        autoFocus
        defaultValue={value}
        aria-label="Collection name"
        onFocus={(e) => e.target.select()}
        onBlur={(e) => finish(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") finish(e.currentTarget.value);
          if (e.key === "Escape") finish(null);
        }}
        className="-ml-1 h-[22px] w-full min-w-0 rounded-sm border border-accent bg-raised px-1 outline-none"
      />
    </div>
  );
}

export function describeSync(sync: SyncStatus): { text: string; icon: ReactNode; bad?: boolean } {
  switch (sync.state) {
    case "off":
      return { text: "On this computer only", icon: <LaptopMinimal size={14} /> };
    case "syncing": {
      const p = sync.progress;
      return {
        text: p?.total ? `Syncing ${count(Math.max(1, p.total - p.done), "item")}` : "Checking Drive",
        icon: <RefreshCw size={14} className="animate-spin [animation-duration:1.8s]" />,
      };
    }
    case "offline":
      return { text: "Offline. Changes saved here", icon: <CloudOff size={14} /> };
    case "paused":
      return { text: "Sync paused", icon: <CirclePause size={14} /> };
    case "full":
      return { text: "Google Drive is full", icon: <CircleAlert size={14} />, bad: true };
    case "not-connected":
      return { text: "Reconnect Google Drive", icon: <CloudOff size={14} />, bad: true };
    case "error":
      return { text: "Sync ran into a problem", icon: <CircleAlert size={14} />, bad: true };
    default:
      if (sync.damaged)
        return {
          text: `${count(sync.damaged, "damaged file")} in Drive`,
          icon: <CircleAlert size={14} />,
          bad: true,
        };
      return {
        text: sync.waiting ? `${count(sync.waiting, "item")} waiting to sync` : sync.last_synced ? "Everything is synced" : "Ready to sync",
        icon: <Cloud size={14} />,
      };
  }
}

/** Syncing is what Snugg is for, so it comes before everything else. */
function DriveCard() {
  const sync = useStore((s) => s.sync);
  const status = describeSync(sync);
  const off = sync.state === "off";
  // The logo alone means all is well. Anything else gets a small mark on it.
  const badge = status.bad || ["syncing", "offline", "paused"].includes(sync.state);
  const p = sync.state === "syncing" ? sync.progress : null;
  return (
    <div className="relative mb-2.5">
      <button
        type="button"
        title={sync.message ?? (sync.last_synced ? `Last synced ${ago(sync.last_synced)}` : undefined)}
        onClick={() => show({ type: "drive" })}
        className={cx(
          "block w-full overflow-hidden rounded-lg border p-2 text-left transition-colors duration-100",
          off ? "border-sky/35 bg-sky/12 hover:bg-sky/18" : "border-line bg-raised hover:border-line-strong",
        )}
      >
        <span className={cx("flex items-center gap-2.5", !off && "pr-7")}>
          <span className="relative grid size-8 shrink-0 place-items-center">
            <DriveLogo size={24} />
            {badge && (
              <span className={cx("absolute -right-1 -bottom-0.5 grid size-4 place-items-center rounded-full bg-raised [&>svg]:size-3", status.bad ? "text-danger" : "text-soft")}>
                {status.icon}
              </span>
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium">Google Drive</span>
            {!off && <span className={cx("block truncate text-sm", status.bad ? "text-danger" : "text-soft")}>{status.text}</span>}
          </span>
        </span>
        {off && (
          <>
            <span className="mt-2 block px-0.5 text-sm text-soft">Open this vault on your other computers too.</span>
            <span className="mt-2 grid h-7 place-items-center rounded-md bg-accent font-medium text-on-accent">Connect</span>
          </>
        )}
        {!!p?.total && (
          <span className="absolute inset-x-2 bottom-1 h-[3px] overflow-hidden rounded-full bg-line">
            <span className="block h-full rounded-full bg-sky transition-[width] duration-300" style={{ width: `${(p.done / p.total) * 100}%` }} />
          </span>
        )}
      </button>
      {!off && sync.state !== "syncing" && sync.state !== "not-connected" && sync.state !== "paused" && (
        <IconButton label="Sync now" className="absolute! top-1/2 right-1.5 -mt-3.5" onClick={() => void attempt(api.syncNow())}>
          <RefreshCw size={14} />
        </IconButton>
      )}
    </div>
  );
}

export function Sidebar() {
  const { overview, place, sync, vaults, vaultId, platform } = useStore();
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const [emptying, setEmptying] = useState(false);
  const keepsAll = useStore((s) => s.preferences.keep_everything);
  const status = describeSync(sync);

  const deleteCollection = async (id: string) => {
    if (!(await attempt(api.deleteCollection(id).then(() => true)))) return;
    if (place.collection === id) go({ view: "all" });
    else await refresh();
  };

  const switcher = (
    <Menu
      width={204}
      entries={[
        ...vaults.map((v) => ({
          label: v.id === vaultId ? (overview?.name ?? v.name) : v.name,
          checked: v.id === vaultId,
          run: () => void (v.id !== vaultId && leaveFor(v.id)),
        })),
        "divider",
        { label: "Add a vault…", checked: false, run: () => void leaveFor(null) },
      ]}
    >
      <button
        type="button"
        className="flex h-8 w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left hover:bg-hover"
      >
        <span className="min-w-0 flex-1 truncate font-display text-lg font-semibold">
          {overview?.name ?? " "}
        </span>
        <ChevronsUpDown size={13} className="text-faint" />
      </button>
    </Menu>
  );

  return (
    <nav aria-label="Vault" className="flex h-full flex-col bg-side">
      <div
        data-tauri-drag-region
        className={cx("flex shrink-0 items-center", platform === "macos" ? "h-[52px] pr-2.5 pl-[84px]" : "h-[52px] px-2.5")}
      >
        {platform === "macos" ? <Wordmark height={16} className="pointer-events-none text-soft" /> : switcher}
        <span className="pointer-events-none flex-1" />
        <IconButton label="Hide sidebar" hint={shortcut("\\")} onClick={toggleSidebar}>
          <PanelLeft size={16} />
        </IconButton>
      </div>
      {platform === "macos" && <div className="px-2.5 pb-2">{switcher}</div>}

      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2.5 pt-px pb-12">
        <DriveCard />
        {Object.entries(places).map(([view, label]) => {
          const Icon = icons[view]!;
          const active = place.view === view && !place.collection && !place.tag;
          return (
            <div key={view} className={view === "favorites" ? "pt-3" : undefined}>
              <Row
                icon={<Icon size={16} />}
                tone={tones[view]}
                label={label}
                number={overview?.counts[view]}
                active={active}
                onClick={() => go({ view })}
                entries={
                  view === "trash"
                    ? [
                        {
                          label: "Empty Trash…",
                          icon: <Trash2 size={14} />,
                          disabled: !overview?.counts.trash,
                          run: () => setEmptying(true),
                        },
                      ]
                    : undefined
                }
              />
            </div>
          );
        })}

        {Object.entries(notices).map(([view, label]) => {
          const Icon = icons[view]!;
          const active = place.view === view && !place.collection && !place.tag;
          const number = overview?.counts[view];
          if (!number && !active) return null;
          return (
            <Row key={view} icon={<Icon size={16} />} tone={tones[view]} label={label} number={number} active={active} onClick={() => go({ view })} />
          );
        })}

        <div className="flex items-center justify-between pt-4 pb-0.5 pl-2">
          <h2 className="text-sm font-semibold text-soft">Collections</h2>
          <IconButton label="New collection" className="size-6!" onClick={() => setEditing("new")}>
            <Plus size={14} />
          </IconButton>
        </div>
        {overview?.collections.map((c) =>
          editing === c.id ? (
            <NameField
              key={c.id}
              value={c.name}
              onDone={(name) => {
                setEditing(null);
                if (name && name !== c.name)
                  void attempt(api.renameCollection(c.id, name)).then(refresh);
              }}
            />
          ) : (
            <Row
              key={c.id}
              icon={<Folder size={15} />}
              label={c.name}
              number={c.count}
              active={place.collection === c.id}
              onClick={() => go({ collection: c.id })}
              entries={[
                { label: "Rename", icon: <Pencil size={14} />, run: () => setTimeout(() => setEditing(c.id)) },
                ...(sync.state !== "off" && !keepsAll
                  ? [{
                      label: c.pinned ? "Don't always keep here" : "Always keep here",
                      icon: <Pin size={14} />,
                      run: () => void pin([], !c.pinned, c.id),
                    }]
                  : []),
                {
                  label: "Delete collection…",
                  icon: <Trash2 size={14} />,
                  danger: true,
                  run: () => setRemoving(c),
                },
              ]}
            />
          ),
        )}
        {editing === "new" && (
          <NameField
            value=""
            onDone={(name) => {
              setEditing(null);
              if (name)
                void attempt(api.createCollection(name)).then((id) => id && go({ collection: id }));
            }}
          />
        )}
        {!overview?.collections.length && editing !== "new" && (
          <p className="px-2 text-sm text-soft">Group things that belong together.</p>
        )}

        {!!overview?.tags.length && (
          <>
            <h2 className="pt-4 pb-1.5 pl-2 text-sm font-semibold text-soft">Tags</h2>
            {overview.tags.map((tag) => (
              <Row
                key={tag}
                icon={<Hash size={14} />}
                label={tag}
                active={place.tag === tag}
                onClick={() => go({ tag })}
              />
            ))}
          </>
        )}
      </div>

      <footer className="relative border-t border-line-strong/60 px-2.5 py-2">
        <Nib size={62} awake={sync.state === "syncing" || !!status.bad} className="absolute right-4 bottom-full -mb-[5px]" />
        <div className="flex items-center">
          <button
            type="button"
            title={`Lock vault (${shortcut("L")})`}
            onClick={() => void api.lock()}
            className="flex h-[30px] flex-1 items-center gap-2.5 rounded-md px-2 text-left hover:bg-hover"
          >
            <Lock size={14} className="text-soft" /> Lock vault
          </button>
          <IconButton
            label="Settings"
            hint={shortcut(",")}
            onClick={() => show({ type: "settings", tab: "general" })}
          >
            <Settings size={15} />
          </IconButton>
        </div>
      </footer>

      {removing && (
        <Confirm
          title={`Delete “${removing.name}”?`}
          description="Only the collection goes. Everything in it stays in your vault."
          action="Delete collection"
          onConfirm={() => void deleteCollection(removing.id)}
          onClose={() => setRemoving(null)}
        />
      )}
      {emptying && <EmptyTrash onClose={() => setEmptying(false)} />}
    </nav>
  );
}
