import { ChevronLeft, ChevronRight, Download, Heart, Maximize, Minimize, X, ZoomIn, ZoomOut } from "lucide-react";
import { Dialog } from "radix-ui";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { api, backend, failure, type Item } from "../lib/api";
import { bytes, isPicture, isText, isVideo, kindOf } from "../lib/format";
import { attempt, exportItems, favorite, select, show, useStore } from "../lib/store";
import { Button, IconButton } from "../ui/controls";
import { ItemArt } from "../ui/ItemArt";
import { Markdown } from "../ui/Markdown";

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
  if (item.mime === "text/markdown" && text !== null)
    return (
      <div tabIndex={0} className="size-full max-w-3xl overflow-auto rounded-md border border-line bg-sheet px-8 py-5">
        <Markdown text={text} />
      </div>
    );
  return (
    <pre className="selectable size-full max-w-3xl overflow-auto rounded-md border border-line bg-sheet p-5 font-mono text-sm leading-[1.6] whitespace-pre-wrap">
      {text}
    </pre>
  );
}

const steps = [1, 1.5, 2, 3, 4, 6, 8];

/** Fits the window at 1. Beyond that it scrolls, and drags with the pointer. */
function Picture({ source, name, zoom, onZoom, onBroken }: { source: string; name: string; zoom: number; onZoom: (by: number) => void; onBroken: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const held = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // Zoom around the middle of what's on screen.
    el.scrollTo((el.scrollWidth - el.clientWidth) / 2, (el.scrollHeight - el.clientHeight) / 2);
  }, [zoom]);
  useEffect(() => {
    const el = box.current;
    let last = 0;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (e.timeStamp - last < 120 || !e.deltaY) return;
      last = e.timeStamp;
      onZoom(e.deltaY < 0 ? 1 : -1);
    };
    el?.addEventListener("wheel", wheel, { passive: false });
    return () => el?.removeEventListener("wheel", wheel);
  });
  return (
    <div
      ref={box}
      onDoubleClick={() => onZoom(zoom > 1 ? -steps.length : 2)}
      onPointerDown={(e) => {
        if (zoom === 1) return;
        held.current = { x: e.clientX, y: e.clientY };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!held.current) return;
        e.currentTarget.scrollBy(held.current.x - e.clientX, held.current.y - e.clientY);
        held.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerUp={() => (held.current = null)}
      className={zoom > 1 ? "size-full cursor-grab overflow-auto active:cursor-grabbing" : "size-full overflow-hidden"}
    >
      <div className="grid place-items-center" style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}>
        <img src={source} alt={name} onError={onBroken} className="max-h-full max-w-full rounded-sm object-contain" style={zoom > 1 ? { width: "100%", height: "100%" } : undefined} />
      </div>
    </div>
  );
}

function Contents({ item, zoom, onZoom }: { item: Item; zoom: number; onZoom: (by: number) => void }) {
  const [broken, setBroken] = useState(false);
  const source = backend.asset("file", item);
  if (broken)
    return <Unavailable item={item} reason="This file couldn't be opened. It may still be in your Drive." />;
  if (isPicture(item))
    return <Picture source={source} name={item.name} zoom={zoom} onZoom={onZoom} onBroken={() => setBroken(true)} />;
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
  const [level, setLevel] = useState(0);
  const [full, setFull] = useState(false);
  useEffect(() => setLevel(0), [id]);
  const zoom = (by: number) => setLevel((n) => Math.min(steps.length - 1, Math.max(0, n + by)));
  const fill = (on: boolean) => (setFull(on), void attempt(api.fullScreen(on)));
  const filled = useRef(false);
  filled.current = full;
  // Never leave the window full screen once the preview is gone.
  useEffect(() => () => void (filled.current && api.fullScreen(false)), []);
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
            if (e.key === "+" || e.key === "=") zoom(1);
            if (e.key === "-") zoom(-1);
            if (e.key === "0") setLevel(0);
            if (e.key === "f" && !e.metaKey && !e.ctrlKey) fill(!full);
            if (e.key === " " && !(e.target as HTMLElement).closest("button")) {
              e.preventDefault();
              show(null);
            }
          }}
          onEscapeKeyDown={(e) => {
            if (!full) return;
            e.preventDefault();
            fill(false);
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
            {isPicture(item) && (
              <>
                <IconButton label="Zoom out" hint="-" disabled={level === 0} onClick={() => zoom(-1)}><ZoomOut size={16} /></IconButton>
                <span className="w-9 text-center text-sm text-soft tabular-nums">{steps[level]! * 100}%</span>
                <IconButton label="Zoom in" hint="+" disabled={level === steps.length - 1} onClick={() => zoom(1)}><ZoomIn size={16} /></IconButton>
              </>
            )}
            <IconButton label={full ? "Leave full screen" : "Full screen"} hint="F" onClick={() => fill(!full)}>
              {full ? <Minimize size={15} /> : <Maximize size={15} />}
            </IconButton>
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
            <Contents key={item.id} item={item} zoom={steps[level]!} onZoom={zoom} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
