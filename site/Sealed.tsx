import { Lock, MoveHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { bytes } from "../src/lib/format";
import { still, useSeen } from "./hooks";
import { Thing } from "./scenery";

const things: [name: string, art: number, size: number, id: string][] = [
  ["Lake house, morning.jpg", 0, 5_214_300, "9f27c1e04bd86a53f1c08e7d25ab6093"],
  ["Passport scan.pdf", 3, 1_840_112, "03be5d7fa1964c2e88d10b7f6ea25c94"],
  ["Rental agreement.pdf", 3, 640_870, "c61a08e93f7b42d5b0ee194dc72f8a36"],
  ["Birthday song.mp4", 0, 48_213_004, "7d90f3b612ce4a08a95be63f04c1d72b"],
  ["Recovery codes, mail", 2, 212, "e42b69d01c8f47a3963df5a07be81c5e"],
  ["Letter to Ines", 1, 1_904, "58cd17fa6e0b43929ac4d83b1f60e7a5"],
];

/** The size on disk: content and its length, Padmé padding, header and tags.
 * The same sums as crypto.rs. */
export function sealedSize(size: number) {
  const plain = Math.max(4096, size + 8);
  const e = Math.floor(Math.log2(plain));
  const mask = 2 ** (e - (Math.floor(Math.log2(e)) + 1));
  const padded = Math.ceil(plain / mask) * mask;
  return padded + 56 + 16 * Math.ceil(padded / 2 ** 20);
}

export function Sealed() {
  const [at, setAt] = useState(56);
  const box = useRef<HTMLDivElement>(null);
  const seen = useSeen(box, 0.6);
  const touched = useRef(false);
  // Sweeps across once when it comes into view, to show that it moves.
  useEffect(() => {
    if (!seen || touched.current || still()) return;
    touched.current = true;
    const began = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const n = Math.min(1, Math.max(0, (now - began) / 1700));
      setAt(94 - 38 * (1 - (1 - n) ** 4));
      if (n < 1) frame = requestAnimationFrame(tick);
    });
    const stop = () => cancelAnimationFrame(frame);
    addEventListener("pointerdown", stop, { once: true });
    return stop;
  }, [seen]);
  return (
    <div ref={box} className="sealed" style={{ "--at": `${at}%` } as React.CSSProperties}>
      <div className="sealed-heads" aria-hidden="true">
        <span>You see</span>
        <span>Google sees</span>
      </div>
      <div className="sealed-box">
        <ul className="yours">
          {things.map(([name, art, size]) => (
            <li key={name}>
              <Thing which={art} />
              <span>{name}</span>
              <small>{bytes(size)}</small>
            </li>
          ))}
        </ul>
        <ul className="theirs" aria-label="What Google sees">
          {things.map(([name, , size, id]) => (
            <li key={name}>
              <Lock size={15} />
              <span>{id}.enc</span>
              <small>{bytes(sealedSize(size))}</small>
            </li>
          ))}
        </ul>
        <span className="seam" aria-hidden="true">
          <b><MoveHorizontal size={17} /></b>
        </span>
        <input type="range" min={0} max={100} value={at} aria-label="Slide between what you see and what Google sees" onChange={(e) => setAt(Number(e.target.value))} />
      </div>
    </div>
  );
}
