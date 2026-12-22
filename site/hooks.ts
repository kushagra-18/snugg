import { type RefObject, useEffect, useState } from "react";

export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Whether an element is on screen, for things that should wait their turn. */
export function useSeen(ref: RefObject<Element | null>, amount = 0.4) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(([e]) => setSeen(e!.isIntersecting), { threshold: amount });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, amount]);
  return seen;
}

/** Runs once per frame at most while the page scrolls or changes size. */
export function useScroll(run: () => void) {
  useEffect(() => {
    let frame = 0;
    const ask = () => (frame ||= requestAnimationFrame(() => ((frame = 0), run())));
    run();
    addEventListener("scroll", ask, { passive: true });
    addEventListener("resize", ask);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", ask);
      removeEventListener("resize", ask);
    };
  });
}
