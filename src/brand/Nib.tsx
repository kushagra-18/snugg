import { useEffect, useRef, useState } from "react";

import { Mascot } from "./Mascot";

/** Nib, who hops and looks up for a moment when poked, then dozes off again. */
export function Nib({ size, awake = false, className = "" }: { size: number; awake?: boolean; className?: string }) {
  const [poked, setPoked] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const body = useRef<HTMLSpanElement>(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const poke = () => {
    clearTimeout(timer.current);
    setPoked(true);
    timer.current = setTimeout(() => setPoked(false), 1800);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    body.current?.animate(
      [
        { transform: "none" },
        { transform: "scale(1.05, .92)", offset: 0.18 },
        { transform: `translateY(${-size * 0.09}px) scale(.98, 1.04)`, offset: 0.45 },
        { transform: "scale(1.04, .95)", offset: 0.76 },
        { transform: "none" },
      ],
      { duration: 480, easing: "ease-out" },
    );
  };
  return (
    // Only for fun, so it stays out of the Tab order and never takes the
    // focus away from the password field.
    <button
      type="button"
      tabIndex={-1}
      aria-label="Wake Nib"
      onMouseDown={(e) => e.preventDefault()}
      onClick={poke}
      className={`w-fit cursor-pointer rounded-full ${className}`}
    >
      <span ref={body} className="block origin-bottom">
        <Mascot size={size} awake={awake || poked} />
      </span>
    </button>
  );
}
