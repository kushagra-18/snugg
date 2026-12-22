import { Pause, Play } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState } from "react";

import { Button, IconButton } from "../ui/controls";
import { chapters, Film, LENGTH } from "./Film";

const ends = chapters.map((_, n) => chapters[n + 1]?.at ?? LENGTH);
/** A moment from each chapter that says it all, for people who prefer stillness. */
const stills = [4, 9.6, 14.3, 22.3, LENGTH];

export function Tour({ onDone }: { onDone: () => void }) {
  const [still] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [t, setT] = useState(still ? stills[0]! : 0);
  const [playing, setPlaying] = useState(!still);
  const over = t >= LENGTH;
  const chapter = Math.max(0, chapters.findLastIndex((c) => c.at <= t));
  const start = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      // A hidden window stops the clock instead of skipping ahead.
      const passed = Math.min(0.1, (now - last) / 1000);
      last = now;
      setT((t) => Math.min(LENGTH, t + passed));
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  useEffect(() => {
    if (over) (setPlaying(false), start.current?.focus());
  }, [over]);

  const jump = (to: number) => {
    const n = Math.min(chapters.length - 1, Math.max(0, to));
    setT(still ? stills[n]! : chapters[n]!.at);
    if (!still) setPlaying(true);
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onDone()}>
      <Dialog.Portal>
        <Dialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") jump(chapter + 1);
            if (e.key === "ArrowLeft") jump(chapter - 1);
            if (e.key === " " && !still && !(e.target as HTMLElement).closest("button")) setPlaying(!playing);
          }}
          className="fade fixed inset-0 z-50 flex flex-col bg-bg outline-none"
        >
          <Dialog.Title className="sr-only">How Snugg works</Dialog.Title>
          <header data-tauri-drag-region className="flex h-[52px] shrink-0 items-center justify-end px-4">
            {!over && <Button look="quiet" onClick={onDone}>Skip</Button>}
          </header>
          <div className="grid min-h-0 flex-1 place-items-center px-6">
            <Film t={t} className="max-h-full w-full max-w-[1120px]" />
          </div>
          <p className="sr-only" aria-live="polite">{chapters[chapter]!.title}. {chapters[chapter]!.text}</p>
          <footer className="flex h-[76px] shrink-0 items-center justify-center gap-3 pb-4">
            {over || (still && chapter === chapters.length - 1) ? (
              <>
                <Button large onClick={() => jump(0)}>Watch again</Button>
                <Button ref={start} look="primary" large className="px-7!" onClick={onDone}>Get started</Button>
              </>
            ) : (
              <>
                {!still && (
                  <IconButton label={playing ? "Pause" : "Play"} onClick={() => setPlaying(!playing)}>
                    {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
                  </IconButton>
                )}
                <div className="flex gap-1.5">
                  {chapters.map((c, n) => {
                    const done = still ? (n <= chapter ? 1 : 0) : Math.min(1, Math.max(0, (t - c.at) / (ends[n]! - c.at)));
                    return (
                      <button key={c.at} type="button" aria-label={c.title} aria-current={n === chapter ? "step" : undefined} onClick={() => jump(n)} className="group grid h-6 w-12 place-items-center">
                        <span className="h-[3px] w-full overflow-hidden rounded-full bg-line-strong">
                          <span className="block h-full bg-accent" style={{ width: `${done * 100}%` }} />
                        </span>
                      </button>
                    );
                  })}
                </div>
                {still ? <Button onClick={() => jump(chapter + 1)}>Next</Button> : <span className="w-7" />}
              </>
            )}
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
