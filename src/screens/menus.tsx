import {
  ArchiveRestore,
  CopyPlus,
  CloudDownload,
  CloudOff,
  Download,
  Eye,
  FolderMinus,
  FolderPlus,
  Heart,
  HeartOff,
  Info,
  Pencil,
  Pin,
  Trash2,
} from "lucide-react";

import type { Item } from "../lib/api";
import { shortcut } from "../lib/format";
import {
  duplicate,
  exportItems,
  favorite,
  file,
  freeUp,
  openItem,
  pin,
  purge,
  restore,
  toggleInspector,
  trash,
  useStore,
} from "../lib/store";
import type { Entry } from "../ui/controls";

/** What can be done with a selection. Shared by every place that offers it. */
export function itemEntries(items: Item[], onPurge: () => void): Entry[] {
  const { overview, place, inspector, sync, preferences } = useStore.getState();
  const ids = items.map((i) => i.id);
  const [first] = items;
  if (!first) return [];
  if (first.trashed_at) {
    return [
      { label: "Put back", icon: <ArchiveRestore size={14} />, run: () => void restore(ids) },
      "divider",
      { label: "Delete forever…", icon: <Trash2 size={14} />, danger: true, run: onPurge },
    ];
  }
  const one = items.length === 1;
  const loved = items.every((i) => i.favorite);
  const collections = overview?.collections ?? [];
  const files = items.filter((i) => i.kind === "file");
  const kept = files.every((i) => i.pinned);
  const syncing = sync.state !== "off";
  // Only worth offering when files don't all stay here anyway.
  const offline: Entry[] =
    syncing && files.length > 0 && !preferences.keep_everything
      ? [
          kept
            ? { label: "Don't always keep here", icon: <Pin size={14} />, run: () => void pin(files.map((i) => i.id), false) }
            : { label: "Always keep here", icon: <CloudDownload size={14} />, run: () => void pin(files.map((i) => i.id), true) },
          {
            label: "Remove download",
            icon: <CloudOff size={14} />,
            disabled: files.every((i) => i.cloud === "cloud-only"),
            run: () => void freeUp(files.map((i) => i.id)),
          },
        ]
      : [];
  const here = collections.find((c) => c.id === place.collection);
  return [
    ...(one
      ? [
          {
            label: first.kind === "note" ? "Open" : first.kind === "secret" ? "Show" : "Preview",
            icon: first.kind === "note" ? <Pencil size={14} /> : <Eye size={14} />,
            hint: "Space",
            run: () => openItem(first),
          },
          ...(inspector
            ? []
            : [
                {
                  label: "Get info",
                  icon: <Info size={14} />,
                  hint: shortcut("I"),
                  run: toggleInspector,
                },
              ]),
        ]
      : []),
    {
      label: loved ? "Remove from Favorites" : "Add to Favorites",
      icon: loved ? <HeartOff size={14} /> : <Heart size={14} />,
      run: () => void favorite(items),
    },
    {
      label: "Add to collection",
      icon: <FolderPlus size={14} />,
      disabled: collections.length === 0,
      children: collections.map((c) => ({
        label: c.name,
        disabled: c.id === place.collection,
        run: () => void file(ids, c, true),
      })),
    },
    ...(here
      ? [
          {
            label: `Remove from ${here.name}`,
            icon: <FolderMinus size={14} />,
            run: () => void file(ids, here, false),
          },
        ]
      : []),
    { label: "Duplicate", icon: <CopyPlus size={14} />, run: () => void duplicate(ids) },
    ...offline,
    { label: "Save a copy…", icon: <Download size={14} />, run: () => void exportItems(ids) },
    "divider",
    { label: "Move to Trash", icon: <Trash2 size={14} />, danger: true, run: () => void trash(ids) },
  ];
}

export const purgeQuestion = (items: Item[]) => ({
  title: items.length === 1 ? `Delete “${items[0]!.name}”?` : `Delete ${items.length} items?`,
  description: "This removes it from every device, and Snugg can't bring it back. It isn't a secure wipe of the disk.",
  action: "Delete forever",
  onConfirm: () => void purge(items.map((i) => i.id)),
});
