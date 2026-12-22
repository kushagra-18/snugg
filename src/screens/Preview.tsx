import { ChevronLeft, ChevronRight, Download, Heart, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { type ReactNode, useEffect, useState } from "react";

import { api, backend, failure, type Item } from "../lib/api";
import { bytes, isPicture, isText, isVideo, kindOf } from "../lib/format";
import { exportItems, favorite, select, show, useStore } from "../lib/store";
import { Button, IconButton } from "../ui/controls";
import { ItemArt } from "../ui/ItemArt";

function Unavailable({ item, reason }: { item: Item; reason?: string }) {
  return (
    <div className="text-center">
      <div className="flex justify-center">
        <ItemArt item={{ ...item, thumb: null }} size={130} />
      </div>
      <p className="mt-5 text-soft">{reason ?? "This kind of file can't be shown here."}</p>
      <Button className="mt-3" onClick={() => void exportItems([item.id])}>
        <Download size={14} /> Save a copy…
      </Button>
    </div>
  );
}

function TextFile({ item }: { item: Item }) {
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let current = true;
    api.textPreview(item.id).then(
      (t) => current && setText(t),
      (error) => current && setProblem(failure(error).message),
    );
    return () => void (current = false);
  }, [item.id]);
  if (problem) return <Unavailable item={item} reason={problem} />;
  return (
    <pre className="selectable size-full max-w-3xl overflow-auto rounded-md border border-line bg-sheet p-5 font-mono text-sm leading-[1.6] whitespace-pre-wrap">
      {text}
    </pre>
  );
}

function Contents({ item }: { item: Item }) {
  const [broken, setBroken] = useState(false);
  const source = backend.asset("file", item);
  if (broken)
    return <Unavailable item={item} reason="This file couldn't be opened. It may still be in your Drive." />;
  if (isPicture(item))
    return (
      <img src={source} alt={item.name} onError={() => setBroken(true)} className="max-h-full max-w-full rounded-sm object-contain shadow-[0_2px_16px_#0000002e]" />
    );
  if (isVideo(item))
    return <video src={source} controls autoPlay onError={() => setBroken(true)} className="max-h-full max-w-full rounded-sm" />;
  if (item.mime.startsWith("audio/"))
    return (
      <div className="text-center">
        <div className="mb-6 flex justify-center">
          <ItemArt item={item} size={130} />
        </div>
        <audio src={source} controls autoPlay onError={() => setBroken(true)} />
      </div>
    );
  if (item.mime === "application/pdf")
    return <iframe src={source} title={item.name} className="size-full rounded-sm border border-line bg-sheet" />;
  if (isText(item)) return <TextFile item={item} />;
  return <Unavailable item={item} />;
}

export function Preview({ id }: { id: string }) {
  const items = useStore((s) => s.items);
  const files = items.filter((i) => i.kind === "file");
  const at = files.findIndex((i) => i.id === id);
  const item = files[at];

  const turn = (by: number) => {
    const next = files[at + by];
    if (!next) return;
    select(next.id);
    show({ type: "preview", id: next.id });
  };
  useEffect(() => {
    if (!item) show(null);
  }, [item]);
  if (!item) return null;

  const Arrow = ({ by, label, children }: { by: number; label: string; children: ReactNode }) => (
    <IconButton label={label} disabled={!files[at + by]} onClick={() => turn(by)}>
      {children}
    </IconButton>
  );
  return (
    <Dialog.Root open onOpenChange={(open) => !open && show(null)}>
      <Dialog.Portal>
        <Dialog.Content
          aria-describedby={undefined}
          onKeyDown={(e) => {
            if ((e.target as HTMLElement).closest("video, audio, pre")) return;
            if (e.key === "ArrowLeft") turn(-1);
            if (e.key === "ArrowRight") turn(1);
            if (e.key === " " && !(e.target as HTMLElement).closest("button")) {
              e.preventDefault();
              show(null);
            }
          }}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
          className="fade fixed inset-0 z-30 flex flex-col bg-bg outline-none"
        >
          <header data-tauri-drag-region className="flex h-[52px] shrink-0 items-center gap-1 border-b border-line pr-3 pl-[88px]">
            <Arrow by={-1} label="Previous"><ChevronLeft size={17} /></Arrow>
            <Arrow by={1} label="Next"><ChevronRight size={17} /></Arrow>
            <div className="pointer-events-none ml-2 min-w-0 flex-1">
              <Dialog.Title className="truncate font-semibold">{item.name}</Dialog.Title>
              <p className="text-sm text-soft">{kindOf(item)} · {bytes(item.size)}</p>
            </div>
            <IconButton label={item.favorite ? "Remove from Favorites" : "Add to Favorites"} onClick={() => void favorite([item])}>
              <Heart size={15} fill={item.favorite ? "currentColor" : "none"} className={item.favorite ? "text-danger" : ""} />
            </IconButton>
            <IconButton label="Save a copy" onClick={() => void exportItems([item.id])}>
              <Download size={15} />
            </IconButton>
            <IconButton label="Close" hint="Space" onClick={() => show(null)}>
              <X size={16} />
            </IconButton>
          </header>
          <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] place-items-center p-6">
            <Contents key={item.id} item={item} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
