import { X } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "./lib/api";
import { drawMissingPosters } from "./lib/posters";
import { dismiss, endTour, listenToBackend, start, useStore } from "./lib/store";
import { Library } from "./screens/Library";
import { Welcome } from "./screens/Setup";
import { Tour } from "./screens/Tour";
import { Unlock } from "./screens/Unlock";
import { cx } from "./ui/controls";

function useTheme() {
  const theme = useStore((s) => s.preferences.theme);
  useEffect(() => {
    const system = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "dark" || (theme === "system" && system.matches);
      document.documentElement.dataset.theme = dark ? "dark" : "light";
    };
    apply();
    system.addEventListener("change", apply);
    return () => system.removeEventListener("change", apply);
  }, [theme]);
  const platform = useStore((s) => s.platform);
  useEffect(() => void (document.documentElement.dataset.platform = platform), [platform]);
  const accent = useStore((s) => s.preferences.accent);
  useEffect(() => void (document.documentElement.dataset.accent = accent), [accent]);
}

/** Tells the core about real input, so it knows when to lock. */
function useActivity() {
  useEffect(() => {
    let last = 0;
    const touch = () => {
      if (Date.now() - last < 10_000 || useStore.getState().phase !== "open") return;
      last = Date.now();
      void api.active();
    };
    const events = ["pointermove", "pointerdown", "keydown", "wheel"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, touch));
  }, []);
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  // Leave room for the selection bar.
  const raised = useStore((s) => s.selection.ids.size > 1 && !s.open);
  return (
    <div role="status" className={cx("pointer-events-none fixed inset-x-4 z-[60] flex flex-col items-center gap-2", raised ? "bottom-20" : "bottom-5")}>
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cx(
            "appear pointer-events-auto flex max-w-[460px] items-center gap-3 rounded-lg border bg-raised py-2 pr-2 pl-3.5 shadow-lift",
            t.bad ? "border-danger/50" : "border-line",
          )}
        >
          <span>{t.text}</span>
          {t.action && (
            <button
              type="button"
              className="rounded-sm px-1.5 font-medium text-accent hover:bg-hover"
              onClick={() => {
                t.action!.run();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="grid size-5 place-items-center rounded-sm text-faint hover:text-ink">
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function App() {
  const phase = useStore((s) => s.phase);
  const vaults = useStore((s) => s.vaults);
  const items = useStore((s) => s.items);
  const tour = useStore((s) => s.tour);
  const [problem, setProblem] = useState("");
  useTheme();
  useActivity();
  useEffect(() => {
    const stop = listenToBackend();
    start().catch((error) => setProblem(String(error?.message ?? error)));
    return stop;
  }, []);
  useEffect(() => void drawMissingPosters(), [items]);

  if (problem)
    return <p className="grid h-full place-items-center px-10 text-center">Snugg couldn't start. {problem}</p>;
  return (
    <>
      {phase === "welcome" && (
        <Welcome onCancel={vaults.length ? () => useStore.setState({ phase: "locked" }) : undefined} />
      )}
      {phase === "locked" && <Unlock />}
      {phase === "open" && <Library />}
      {tour && <Tour onDone={() => void endTour()} />}
      <Toasts />
    </>
  );
}
