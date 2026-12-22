import { useEffect, useRef, useState } from "react";

import { Mascot } from "../src/brand/Mascot";
import { still } from "./hooks";
import { THUMP } from "./scenery";

/** Nib, asleep until something happens. */
export function Nib({ size, className = "" }: { size: number; className?: string }) {
  const [awake, setAwake] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const body = useRef<HTMLSpanElement>(null);
  const wake = (jump: boolean) => {
    clearTimeout(timer.current);
    setAwake(true);
    timer.current = setTimeout(() => setAwake(false), 2600);
    if (jump && !still())
      body.current?.animate(
        [
          { transform: "none" },
          { transform: "scale(1.06, .9)", offset: 0.18 },
          { transform: "translateY(-26px) scale(.97, 1.05)", offset: 0.45 },
          { transform: "scale(1.05, .93)", offset: 0.76 },
          { transform: "none" },
        ],
        { duration: 520, easing: "ease-out" },
      );
  };
  useEffect(() => {
    const thump = () => wake(true);
    addEventListener(THUMP, thump);
    return () => (removeEventListener(THUMP, thump), clearTimeout(timer.current));
  }, []);
  return (
    <button type="button" className={`nib ${className}`} aria-label="Wake Nib, the dormouse" onClick={() => wake(true)} onPointerEnter={(e) => e.pointerType === "mouse" && wake(false)}>
      <span ref={body}><Mascot size={size} awake={awake} /></span>
    </button>
  );
}
