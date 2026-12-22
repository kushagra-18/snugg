import { Check, Lock, RefreshCw } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { toggleTask } from "../src/lib/markdown";
import { Markdown } from "../src/ui/Markdown";
import { still, useScroll } from "./hooks";
import { Hazelnut, Thing } from "./scenery";

function Notes() {
  const [text, setText] = useState("## Before we go\n\n- [x] Book the ferry\n- [ ] Water the plants\n- [ ] Leave the key with **Ines**");
  return (
    <div className="paper note">
      <Markdown text={text} onToggle={(nth) => setText(toggleTask(text, nth))} />
    </div>
  );
}

const letters = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!#%&*+-=?@_~";
function invent(length: number) {
  let made = "";
  // Skipping the uneven tail keeps every character equally likely.
  while (made.length < length) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte! < 256 - (256 % letters.length)) made += letters[byte! % letters.length];
  }
  return made;
}

function Passwords() {
  const [length, setLength] = useState(20);
  const [made, setMade] = useState(() => invent(20));
  return (
    <div className="paper">
      <div className="made">
        <output aria-label="Made-up password">{made}</output>
        <button type="button" aria-label="Another one" onClick={() => setMade(invent(length))}><RefreshCw size={16} /></button>
      </div>
      <label className="length">
        <span>{length} characters</span>
        <input type="range" min={8} max={40} value={length} onChange={(e) => (setLength(Number(e.target.value)), setMade(invent(Number(e.target.value))))} />
      </label>
    </div>
  );
}

function Conflict() {
  const [kept, setKept] = useState<number | null>(null);
  const sides = [
    ["From your laptop", "The spare key is with Ines at number 14."],
    ["From your desktop", "Ines is away in January. Ask Tomas."],
  ];
  return (
    <div className="sides">
      {sides.map(([from, text], n) => (
        <button key={from} type="button" aria-pressed={kept === n} onClick={() => setKept(kept === n ? null : n)} className={`paper side ${kept !== null && kept !== n ? "under" : ""}`}>
          <small>{from}</small>
          <span>{text}</span>
          <em>{kept === n ? <><Check size={14} /> Kept</> : kept === null ? "Keep this one" : "In earlier versions"}</em>
        </button>
      ))}
    </div>
  );
}

function Locking() {
  const [locked, setLocked] = useState(false);
  return (
    <div className={`paper vault ${locked ? "locked" : ""}`}>
      <div className="shelf" aria-hidden={locked}>
        {[0, 1, 2, 3].map((n) => <Thing key={n} which={n} />)}
      </div>
      <div className="cover" aria-hidden={!locked}><Lock size={22} /></div>
      <button type="button" onClick={() => setLocked(!locked)}>{locked ? "Unlock" : "Walk away"}</button>
    </div>
  );
}

const rooms: { title: string; text: string; scene: ReactNode }[] = [
  { title: "Write things down", text: "Notes save as you type and keep their history. Checklists tick right on the page.", scene: <Notes /> },
  { title: "Stop inventing passwords", text: "Snugg makes one from your system's random source. Copied secrets leave the clipboard by themselves.", scene: <Passwords /> },
  { title: "Changed in two places?", text: "Nothing gets overwritten quietly. Both edits are kept, and you pick.", scene: <Conflict /> },
  { title: "It locks behind you", text: "After a while idle, or when the computer sleeps. Files are never left lying around decrypted.", scene: <Locking /> },
];

/** Rooms joined by a tunnel. A hazelnut rolls through it as the page moves. */
export function Burrow({ children }: { children: ReactNode }) {
  const area = useRef<HTMLDivElement>(null);
  const line = useRef<SVGPathElement>(null);
  const nut = useRef<SVGGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0, d: "" });

  useLayoutEffect(() => {
    const root = area.current!;
    const measure = () => {
      const box = root.getBoundingClientRect();
      const stops = [...root.querySelectorAll("[data-stop]")].map((el) => {
        const r = el.getBoundingClientRect();
        return [r.left - box.left + r.width / 2, r.top - box.top + r.height / 2] as const;
      });
      let d = `M${box.width / 2} -60`;
      let [x, y] = [box.width / 2, -60];
      for (const [nx, ny] of stops) {
        const half = (ny - y) / 2;
        d += `C${x} ${y + half} ${nx} ${ny - half} ${nx} ${ny}`;
        [x, y] = [nx, ny];
      }
      setSize({ w: box.width, h: box.height, d });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useScroll(() => {
    const path = line.current;
    if (!path || !size.d || !nut.current) return;
    const box = area.current!.getBoundingClientRect();
    const wanted = still() ? 0 : Math.min(box.height, Math.max(0, innerHeight * 0.52 - box.top));
    // The tunnel only ever goes down, so the right point can be searched for.
    const total = path.getTotalLength();
    let [low, high] = [0, total];
    for (let n = 0; n < 14; n++) {
      const middle = (low + high) / 2;
      if (path.getPointAtLength(middle).y < wanted) low = middle;
      else high = middle;
    }
    const p = path.getPointAtLength(low);
    nut.current.setAttribute("transform", `translate(${p.x} ${p.y}) rotate(${low / 0.42})`);
  });

  return (
    <div ref={area} className="burrow">
      <svg className="tunnel" width={size.w} height={size.h} aria-hidden="true">
        <path ref={line} d={size.d} />
        <g ref={nut}><Hazelnut husk={false} size={0.85} /></g>
      </svg>
      {rooms.map(({ title, text, scene }) => (
        <section key={title} className="room" data-stop>
          <div className="words">
            <h3>{title}</h3>
            <p>{text}</p>
          </div>
          {scene}
        </section>
      ))}
      {children}
    </div>
  );
}
