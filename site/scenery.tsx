import { type CSSProperties, type ReactNode, useEffect, useRef } from "react";

import { things } from "../src/screens/Film";
import { still } from "./hooks";
import { brush, grow, poke, rustle } from "./springs";

/** Everything outdoors is drawn here. Shapes repeat from a seed, so the hedge
 * grows the same way every time. */

const seeded = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};

const greens = [
  ["#7f9d69", "#6b8a58"],
  ["#91ab74", "#7b9762"],
  ["#66865a", "#54734b"],
  ["#b3b06a", "#9c9a58"],
] as const;

/** Something that bends when touched, rooted at its own origin. */
function Springy({ give = 10, onPoke, children }: { give?: number; onPoke?: (times: number, target: Element) => void; children: ReactNode }) {
  const ref = useRef<SVGGElement>(null);
  useEffect(() => grow(ref.current!, give), [give]);
  return (
    <g
      ref={ref}
      className="springy"
      onPointerEnter={(e) => e.pointerType === "mouse" && brush(ref.current!, e.movementX)}
      onClick={(e) => onPoke?.(poke(ref.current!, e.clientX, e.clientY), e.currentTarget)}
    >
      {children}
    </g>
  );
}

/** A hazel leaf, stem at the origin, tip to the right. Poke it a few times and
 * it lets go. Another grows back. */
function Leaf({ tone, turn, size, x, y, sway }: { tone: number; turn: number; size: number; x: number; y: number; sway: number }) {
  const [light, dark] = greens[tone % greens.length]!;
  const loose = useRef<SVGGElement>(null);
  const falling = useRef(false);
  const fall = async (times: number) => {
    const el = loose.current!;
    if (times % 3 || falling.current || still()) return;
    falling.current = true;
    // Down the page, whichever way this leaf happens to point.
    const angle = (-turn * Math.PI) / 180;
    const to = (dx: number, dy: number, spin: number) =>
      `translate(${((dx * Math.cos(angle) - dy * Math.sin(angle)) / size).toFixed(0)}px, ${((dx * Math.sin(angle) + dy * Math.cos(angle)) / size).toFixed(0)}px) rotate(${spin}deg)`;
    await el.animate(
      [
        { transform: to(0, 0, 0), easing: "ease-in" },
        { transform: to(-60, 120, 50), easing: "ease-in-out" },
        { transform: to(35, 260, -40), easing: "ease-in-out" },
        { transform: to(-50, 410, 60), opacity: 1, easing: "ease-in-out" },
        { transform: to(10, 540, 10), opacity: 0 },
      ],
      { duration: 2600, fill: "forwards" },
    ).finished;
    el.getAnimations().forEach((a) => a.cancel());
    el.animate([{ transform: "scale(0)" }, { transform: "scale(1)" }], { duration: 1400, delay: 900, fill: "backwards", easing: "cubic-bezier(.3,1.4,.6,1)" });
    falling.current = false;
  };
  return (
    <g transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(1)}) scale(${size.toFixed(2)})`}>
      <Springy give={34} onPoke={fall}>
        <g ref={loose}>
          <g className="sway" style={{ "--d": `${-sway * 6}s`, "--t": `${5 + sway * 3}s` } as CSSProperties}>
            <path d="M-10 0H8" stroke="#6b5138" strokeWidth="3" strokeLinecap="round" />
            <path d="M6 0C8-20 22-37 42-39l3-4 5 4c14 0 24 6 32 14l6-1-1 6c8 8 14 15 21 20-8 1-60 2-102 0Z" fill={light} />
            <path d="M6 0c3 20 17 36 36 38l4 4 4-4c14-1 24-7 31-15l6 1-1-6C94 11 101 5 108 0 96-3 46-3 6 0Z" fill={dark} />
            <path d="M8 0h92M26 0 40-26M44 0 60-28M62 0 77-21M78 0l10-12M26 0l14 25M44 0l15 27M62 0l14 20M78 0l10 11" fill="none" stroke="#f3ecd2" strokeOpacity=".38" strokeWidth="1.800" strokeLinecap="round" />
          </g>
        </g>
      </Springy>
    </g>
  );
}

/** Two nuts in their ragged husks. */
export function Hazelnut({ x = 0, y = 0, size = 1, turn = 0, husk = true }: { x?: number; y?: number; size?: number; turn?: number; husk?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${size})`}>
      <path d="M0 27C-17 27-25 13-23-3-21-17-10-24 0-28 10-24 21-17 23-3 25 13 17 27 0 27Z" fill="#b87f4b" />
      <path d="M0 27C10 27 20 20 22 6c1-9-2-18-7-24 2 17 0 32-15 45Z" fill="#9b673a" />
      <path d="M-14-1c0-7 4-12 9-15" fill="none" stroke="#e3b685" strokeWidth="4" strokeLinecap="round" />
      {husk ? (
        <path d="M-25-1c-4-10-3-20 3-28l6 7 4-11 7 9 6-11 5 11 8-9 3 11 7-6c5 8 6 17 2 27l-8-7-5 9-7-9-6 10-7-10-6 9-5-9Z" fill="#8fa86c" />
      ) : (
        <path d="M-13-17C-8-22-4-25 0-28c4 3 8 6 13 11-9 4-18 4-26 0Z" fill="#d9b58a" />
      )}
    </g>
  );
}

/** A thing from the app, as the tour draws it: photo, note, secret or file. */
export const Thing = ({ which }: { which: number }) => (
  <svg viewBox="-52 -48 104 96" className="thing" aria-hidden="true">{things[which]}</svg>
);

type P = [number, number];
const on = ([a, b, c, d]: [P, P, P, P], t: number) => {
  const u = 1 - t;
  const at = (n: 0 | 1) => u ** 3 * a[n] + 3 * u * u * t * b[n] + 3 * u * t * t * c[n] + t ** 3 * d[n];
  const slope = (n: 0 | 1) => 3 * u * u * (b[n] - a[n]) + 6 * u * t * (c[n] - b[n]) + 3 * t * t * (d[n] - c[n]);
  return { x: at(0), y: at(1), turn: (Math.atan2(slope(1), slope(0)) * 180) / Math.PI };
};

function Branch({ curve, leaves, seed, width = 10, size = 1 }: { curve: [P, P, P, P]; leaves: number; seed: number; width?: number; size?: number }) {
  const next = seeded(seed);
  const [a, b, c, d] = curve;
  return (
    <g>
      <path d={`M${a}C${b} ${c} ${d}`} fill="none" stroke="#6b5138" strokeWidth={width} strokeLinecap="round" />
      <path d={`M${a}C${b} ${c} ${d}`} fill="none" stroke="#8a6b4c" strokeWidth={width * 0.35} strokeLinecap="round" transform="translate(-1 -2)" />
      {Array.from({ length: leaves }, (_, n) => {
        const t = 0.12 + (0.88 * n) / (leaves - 1);
        const p = on(curve, t);
        const side = n === leaves - 1 ? 0 : n % 2 ? 1 : -1;
        return <Leaf key={n} x={p.x} y={p.y} turn={p.turn + side * (48 + next() * 24)} size={size * (0.85 + next() * 0.45) * (1.1 - t * 0.25)} tone={Math.floor(next() * 4)} sway={next()} />;
      })}
    </g>
  );
}

/** Tells Nib that something landed nearby. */
export const THUMP = "snugg-thump";

/** A nut that drops when touched, bounces on the window and grows back. */
function Dropping({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  const ref = useRef<SVGGElement>(null);
  const busy = useRef(false);
  const drop = async () => {
    const el = ref.current!;
    if (busy.current) return;
    busy.current = true;
    const scale = el.ownerSVGElement!.getBoundingClientRect().width / 760;
    const floor = document.querySelector("#demo")!.getBoundingClientRect().top;
    const from = el.getBoundingClientRect();
    rustle(from.left, from.top, 150);
    const h = Math.max(60, (floor - 8 - from.bottom) / scale);
    if (!still()) {
      const time = Math.sqrt(h) * 34;
      const at = (dx: number, dy: number, spin: number) => `translate(${dx}px, ${dy}px) rotate(${spin}deg)`;
      await el.animate([{ transform: at(0, 0, 0) }, { transform: at(0, h, 60) }], { duration: time, easing: "cubic-bezier(.5,0,.9,.6)", fill: "forwards" }).finished;
      dispatchEvent(new Event(THUMP));
      await el.animate(
        [
          { transform: at(0, h, 60), easing: "ease-out" },
          { transform: at(-34, h - 74, 10), easing: "ease-in" },
          { transform: at(-68, h, -70), easing: "ease-out" },
          { transform: at(-88, h - 22, -110), easing: "ease-in" },
          { transform: at(-108, h, -160), easing: "ease-out" },
          { transform: at(-190, h, -360), opacity: 1 },
          { transform: at(-205, h, -400), opacity: 0 },
        ],
        { duration: 1900, fill: "forwards" },
      ).finished;
      el.getAnimations().forEach((a) => a.cancel());
      el.animate([{ transform: "scale(0)" }, { transform: "scale(1)" }], { duration: 1200, delay: 1500, fill: "backwards", easing: "cubic-bezier(.3,1.4,.6,1)" });
    } else dispatchEvent(new Event(THUMP));
    busy.current = false;
  };
  return (
    <g transform={`translate(${x} ${y})`}>
      <g ref={ref} className="springy" onClick={() => void drop()}>{children}</g>
    </g>
  );
}

/** The branch that leans in over the headline. */
export const Hazel = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 760 720" className={className} aria-hidden="true">
    <Branch curve={[[790, 60], [650, 40], [510, 110], [340, 60]]} leaves={11} seed={11} width={13} size={1.08} />
    <Branch curve={[[720, 52], [660, 180], [570, 250], [480, 380]]} leaves={9} seed={29} width={10} />
    <Branch curve={[[790, 240], [740, 330], [710, 430], [650, 540]]} leaves={8} seed={83} width={10} size={1.1} />
    <Dropping x={432} y={148}><Hazelnut size={0.95} turn={14} /></Dropping>
    <Dropping x={474} y={158}><Hazelnut turn={-12} /></Dropping>
    <Dropping x={576} y={318}><Hazelnut size={1.1} turn={8} /></Dropping>
  </svg>
);

// ---------------------------------------------------------------- flowers

const Daisy = ({ x, y, h, s = 1 }: { x: number; y: number; h: number; s?: number }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    <Springy give={13}>
      <path d={`M0 0C6 ${-h * 0.4}-5 ${-h * 0.7} 0 ${-h}`} fill="none" stroke="#4c6a45" strokeWidth="5" strokeLinecap="round" />
      <path d={`M1 ${-h * 0.35}c14-22 30-20 36-14-8 12-22 18-36 14Z`} fill="#5f8053" />
      <g transform={`translate(0 ${-h})`}>
        {Array.from({ length: 13 }, (_, n) => <ellipse key={n} rx="5.600" ry="15" cy="-17" transform={`rotate(${(n * 360) / 13})`} fill={n % 2 ? "#fffaf0" : "#f1e8d4"} />)}
        <circle r="9.500" fill="#e2a83f" />
        <path d="M-6 3a7 7 0 0 0 12 0" fill="none" stroke="#c0852c" strokeWidth="3" strokeLinecap="round" />
      </g>
    </Springy>
  </g>
);

const Foxglove = ({ x, y, h, s = 1 }: { x: number; y: number; h: number; s?: number }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    <Springy give={8}>
      <path d={`M0 0C-8 ${-h * 0.4} 8 ${-h * 0.75} 0 ${-h}`} fill="none" stroke="#4c6a45" strokeWidth="7" strokeLinecap="round" />
      <path d="M0-14c30-50 74-56 96-38-18 32-56 46-96 38Z" fill="#6a8c5c" />
      <path d="M0-14c-30-50-74-56-96-38 18 32 56 46 96 38Z" fill="#587850" />
      {Array.from({ length: 11 }, (_, n) => {
        const size = 1.12 - n * 0.072;
        const side = n % 2 ? 1 : -1;
        return (
          <g key={n} transform={`translate(${side * 4} ${-h * 0.36 - n * h * 0.058}) scale(${side * size} ${size})`}>
            <path d="M0-6C16-14 28-6 34 8c4 9 6 14 11 18-7 7-21 10-31 5C8 20 0 14 0-6Z" fill={n % 3 ? "#b27a8d" : "#a56a7f"} />
            <path d="M14 31c10 5 24 2 31-5-9-4-24-1-31 5Z" fill="#f0d9d6" />
          </g>
        );
      })}
    </Springy>
  </g>
);

const Fern = ({ x, y, h, lean }: { x: number; y: number; h: number; lean: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${lean})`}>
    <Springy give={9}>
      <path d={`M0 0Q${lean * 0.3} ${-h * 0.6} ${lean} ${-h}`} fill="none" stroke="#3f5c3b" strokeWidth="4.500" strokeLinecap="round" />
      {Array.from({ length: 15 }, (_, n) => {
        const t = 0.12 + (n / 14) * 0.86;
        const px = 2 * t * (1 - t) * lean * 0.3 + t * t * lean;
        const py = -(2 * t * (1 - t) * h * 0.6 + t * t * h);
        const w = 62 * Math.sin(Math.PI * Math.min(1, 0.26 + t * 0.74)) ** 0.7 + 7;
        return [-1, 1].map((side) => <path key={`${n}${side}`} transform={`translate(${px.toFixed(1)} ${py.toFixed(1)}) rotate(${side * 14})`} d={`M0 0Q${(side * w) / 2} -15 ${side * w} -7Q${(side * w) / 2} 7 0 5Z`} fill={side > 0 ? "#5f8456" : "#4d7047"} />);
      })}
    </Springy>
  </g>
);

/** Plants in front of the window, so it stands in the meadow and not on it. */
export const Thicket = ({ side }: { side: "left" | "right" }) => (
  <svg viewBox="0 0 360 560" className={`thicket ${side}`} aria-hidden="true">
    {side === "left" ? (
      <>
        <Fern x={70} y={560} h={300} lean={-14} />
        <Foxglove x={96} y={560} h={430} />
        <Foxglove x={36} y={560} h={330} s={0.9} />
        <Fern x={120} y={566} h={240} lean={24} />
        <Daisy x={176} y={560} h={150} s={1.1} />
        <Daisy x={222} y={562} h={104} />
        <Daisy x={14} y={560} h={130} />
      </>
    ) : (
      <>
        <Fern x={276} y={560} h={330} lean={12} />
        <Fern x={236} y={564} h={250} lean={-26} />
        <Foxglove x={322} y={560} h={390} s={0.95} />
        <Daisy x={268} y={560} h={212} s={1.2} />
        <Daisy x={214} y={560} h={156} s={1.15} />
        <Daisy x={306} y={562} h={128} />
        <Daisy x={166} y={562} h={92} s={0.95} />
      </>
    )}
  </svg>
);

const Mushroom = ({ x, y, s, tone = "#b4695c" }: { x: number; y: number; s: number; tone?: string }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    <Springy give={7}>
      <path d="M-8 0c3-12 3-22 1-34H7C5-22 5-12 9 0Z" fill="#f0e1c6" />
      <path d="M-30-30c0-20 14-32 30-32s30 12 30 32c-18 7-42 7-60 0Z" fill={tone} />
      <circle cx="-12" cy="-42" r="4.500" fill="#f8e9d2" /><circle cx="6" cy="-51" r="4" fill="#f8e9d2" /><circle cx="15" cy="-37" r="3.500" fill="#f8e9d2" />
    </Springy>
  </g>
);

const Cloud = ({ x, y, s, speed }: { x: number; y: number; s: number; speed: number }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    <path className="drift" style={{ "--t": `${speed}s` } as CSSProperties} d="M-88 24c-19 0-30-11-27-24 3-12 16-17 27-14 2-19 20-31 39-26 8-17 33-22 48-6 16-9 37 0 39 17 17-4 32 5 33 20 1 18-12 33-34 33Z" fill="#fffaf0" opacity=".85" />
  </g>
);

const blades = (seed: number, count: number, width: number, base: number, tall: number) => {
  const next = seeded(seed);
  return Array.from({ length: count }, (_, n) => {
    const x = (n / count) * width + next() * 14;
    const h = tall * (0.45 + next() * 0.75);
    const lean = (next() - 0.5) * 26;
    return `M${x.toFixed(0)} ${base}q${(lean * 0.2).toFixed(0)} ${(-h * 0.6).toFixed(0)} ${lean.toFixed(0)} ${(-h).toFixed(0)}q${(-lean * 0.1 + 5).toFixed(0)} ${(h * 0.5).toFixed(0)} ${(-lean + 8).toFixed(0)} ${h.toFixed(0)}Z`;
  }).join("");
};

/** The view past the hedge. Stretches across, keeps its height. */
export const Meadow = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 1600 760" preserveAspectRatio="xMidYMax slice" className={className} aria-hidden="true">
    <circle cx="1010" cy="352" r="74" fill="#fff3d2" />
    <Cloud x={745} y={352} s={0.7} speed={70} />
    <Cloud x={905} y={100} s={0.8} speed={95} />
    <Cloud x={1330} y={300} s={1.05} speed={80} />
    <path d="M0 452c150-50 280-84 430-52 120 26 200 60 330 28 160-40 270-100 430-66 160 34 270 70 410 34v364H0Z" fill="#b9c79a" />
    <path d="M0 520c190-64 350-16 520-32 200-18 330-86 540-52 190 30 330 88 540 40v284H0Z" fill="#94ad7c" />
    {[90, 140, 1120, 1170, 1225, 700].map((x, n) => (
      <g key={x} transform={`translate(${x} ${[506, 500, 462, 466, 474, 480][n]}) scale(${[1, 0.8, 0.8, 1, 0.75, 0.7][n]})`}>
        <path d="M-3 0h6v24h-6Z" fill="#6b5138" />
        <path d="M0-62c20 0 32 18 28 36 8 16-6 32-28 32s-36-16-28-32c-4-18 8-36 28-36Z" fill="#6f8f60" />
        <path d="M0-62c20 0 32 18 28 36 8 16-6 32-28 32 14-20 14-48 0-68Z" fill="#5d7c51" />
      </g>
    ))}
    <path d="M0 604c240-70 420-20 640-24 240-6 420-72 640-40 130 18 220 34 320 14v206H0Z" fill="#6f8f60" />
    <path d={blades(7, 130, 1620, 690, 74)} fill="#567550" />
    <path d="M0 676c300-34 560-8 800-6 280 2 520-34 800-10v100H0Z" fill="#567550" />
  </svg>
);

/** Grass on top, soil below, roots reaching down into the dark. */
export const Ground = () => (
  <svg viewBox="0 0 1600 560" preserveAspectRatio="xMidYMin slice" className="ground" aria-hidden="true">
    <path d={blades(19, 150, 1620, 128, 84)} fill="#7f9d69" />
    <path d={blades(41, 170, 1620, 136, 58)} fill="#66865a" />
    <Daisy x={196} y={128} h={104} s={0.9} />
    <Daisy x={236} y={128} h={74} s={0.8} />
    <Foxglove x={1392} y={132} h={210} s={0.62} />
    <Daisy x={1436} y={130} h={96} s={0.9} />
    <Daisy x={1346} y={130} h={64} s={0.8} />
    <Mushroom x={560} y={128} s={0.85} />
    <Mushroom x={596} y={130} s={0.55} />
    <Daisy x={1010} y={128} h={84} s={0.75} />
    <path d="M0 116c220-22 420 14 640 2 300-16 560-22 960 8v80H0Z" fill="#66865a" />
    <path d="M0 158c180-14 330 20 560 8 330-18 640-14 1040 10v384H0Z" fill="#6d4f38" />
    <path d="M0 270c260-34 420 26 720 8 330-20 560-30 880 14v268H0Z" fill="#523a2b" />
    <path d="M0 404c280-30 500 30 800 10 300-20 560-20 800 14v132H0Z" fill="#3a2a21" />
    <g fill="none" stroke="#a5835f" strokeLinecap="round" strokeWidth="7" opacity=".8">
      <path d="M212 150c6 60-26 84-16 140s-14 70-8 116M208 236c26 22 24 50 48 70M198 302c-26 14-30 40-52 52" />
      <path d="M1330 158c-8 48 22 70 10 128s16 64 6 120M1338 250c-30 18-26 46-54 62M1346 322c28 12 30 38 56 46" />
      <path d="M760 160c4 34-12 50-6 84M756 208c16 12 16 24 30 34" strokeWidth="5" />
    </g>
    {[[420, 236, 15], [470, 330, 22], [980, 246, 18], [1120, 356, 26], [640, 392, 17], [80, 344, 20], [1500, 260, 16]].map(([x, y, r], n) => (
      <ellipse key={n} cx={x} cy={y} rx={r! * 1.4} ry={r} fill={n % 2 ? "#8c705a" : "#7d6350"} />
    ))}
    <Hazelnut x={1190} y={446} size={0.8} turn={64} husk={false} />
    <Hazelnut x={326} y={412} size={0.7} turn={-38} husk={false} />
  </svg>
);

/** Straw and leaves for the last room. */
export const Nest = ({ children }: { children: ReactNode }) => {
  const next = seeded(5);
  return (
    <div className="nest">
      <span className="rest" data-stop />
      {children}
      <svg viewBox="0 0 520 130" aria-hidden="true">
        {Array.from({ length: 90 }, (_, n) => {
          const x = 30 + next() * 460;
          const y = 44 + next() * 66 + (Math.abs(x - 260) / 260) ** 2 * -26;
          const w = 40 + next() * 60;
          return <path key={n} d={`M${(x - w / 2).toFixed(0)} ${(y + next() * 14).toFixed(0)}q${(w / 2).toFixed(0)} ${(10 + next() * 18).toFixed(0)} ${w.toFixed(0)} ${(next() * 16 - 8).toFixed(0)}`} fill="none" stroke={["#c9a56a", "#b48e55", "#dcbf87", "#967343"][n % 4]} strokeWidth="5" strokeLinecap="round" />;
        })}
        <Leaf x={70} y={96} turn={-14} size={0.8} tone={3} sway={0} />
        <Leaf x={440} y={104} turn={192} size={0.85} tone={0} sway={0.4} />
        <Leaf x={250} y={116} turn={8} size={0.6} tone={1} sway={0.7} />
      </svg>
    </div>
  );
};

// ------------------------------------------------------------ inside rooms

/** Light comes from one lantern, in two flat steps, like a paper cut. */
export const Wall = ({ at }: { at: string }) => (
  <>
  <div className="rim" aria-hidden="true" />
  <div className="wall" style={{ "--x": at } as CSSProperties} aria-hidden="true">
    <i /><i />
    <svg className="lantern" viewBox="-40 -10 80 150">
      <g className="hang">
        <path d="M0-10v46" stroke="#a5835f" strokeWidth="4" />
        <path d="M-15 48a15 13 0 0 1 30 0" fill="none" stroke="#c9a56a" strokeWidth="4" />
        <path d="M-22 48h44l-4 10h-36Z" fill="#8a6646" />
        <path d="M-18 58h36l4 48h-44Z" fill="#f7d98c" />
        <path d="M0 68c11 12 11 27 0 32-11-5-11-20 0-32Z" fill="#e59a3c" />
        <path d="M0 80c5 6 5 14 0 17-5-3-5-11 0-17Z" fill="#fff3cf" />
        <path d="M-7 58-9 106M7 58l2 48" stroke="#8a6646" strokeWidth="3" />
        <path d="M-25 106h50v9h-50Z" fill="#8a6646" />
      </g>
    </svg>
  </div>
  </>
);

/** What stands on each room's floor. */
export const props: ReactNode[] = [
  <svg key="desk" viewBox="0 0 190 90">
    <path d="M4 74h96v16H4Z" fill="#7d9678" /><path d="M12 58h80v16H12Z" fill="#c9a56a" /><path d="M6 42h88v16H6Z" fill="#a5605a" />
    <path d="M14 47h10v6H14Zm8 16h10v6H22ZM12 79h10v6H12Z" fill="#fff3dc" opacity=".6" />
    <path d="M124 60h32l6 30h-44Z" fill="#45606b" /><path d="M130 52h20v9h-20Z" fill="#5b7a86" />
    <path d="M140 54C142 30 156 8 184 2c-2 22-14 40-38 46" fill="#f4e7cf" /><path d="M140 54C148 34 162 18 182 4" stroke="#b9a383" strokeWidth="2.500" fill="none" />
  </svg>,
  <svg key="jar" viewBox="0 0 190 90">
    <path d="M10 20h70v58a12 12 0 0 1-12 12H22a12 12 0 0 1-12-12Z" fill="#c9dcd8" opacity=".3" />
    {[[27, 76], [47, 76], [64, 76], [36, 61], [56, 61], [28, 48], [47, 46]].map(([x, y], n) => <Hazelnut key={n} x={x} y={y} size={0.38} turn={n * 47} husk={false} />)}
    <path d="M10 20h70v58a12 12 0 0 1-12 12H22a12 12 0 0 1-12-12Z" fill="none" stroke="#dfe9e2" strokeOpacity=".7" strokeWidth="3" /><path d="M6 10h78v12H6Z" fill="#b48e55" />
    <Mushroom x={126} y={90} s={0.95} tone="#b18a5f" /><Mushroom x={160} y={90} s={0.6} tone="#b18a5f" />
  </svg>,
  <svg key="mugs" viewBox="0 0 190 90">
    <path d="M10 34h54v40a16 16 0 0 1-16 16H26a16 16 0 0 1-16-16Z" fill="#6f98a0" /><path d="M64 44h8a12 12 0 0 1 0 25h-8" fill="none" stroke="#6f98a0" strokeWidth="8" />
    <path d="M110 34h54v40a16 16 0 0 1-16 16h-22a16 16 0 0 1-16-16Z" fill="#c58b5a" /><path d="M110 44h-8a12 12 0 0 0 0 25h8" fill="none" stroke="#c58b5a" strokeWidth="8" />
    <path d="M10 52h54v9H10Zm100 0h54v9h-54Z" fill="#fff3dc" opacity=".75" />
    <path className="steam" d="M28 24c-6-8 6-11 0-20M46 24c-6-8 6-11 0-20M128 24c-6-8 6-11 0-20M146 24c-6-8 6-11 0-20" fill="none" stroke="#fff3dc" strokeOpacity=".5" strokeWidth="3.500" strokeLinecap="round" />
  </svg>,
  <svg key="boots" viewBox="0 0 190 90">
    <path d="M10 14h30v44c14 4 26 10 28 24H10Z" fill="#a5605a" /><path d="M6 80h64v10H6Z" fill="#5f3533" /><path d="M10 14h30v9H10Z" fill="#c98379" />
    <path d="M78 14h30v44c14 4 26 10 28 24H78Z" fill="#b56c65" /><path d="M74 80h64v10H74Z" fill="#5f3533" /><path d="M78 14h30v9H78Z" fill="#c98379" />
    <path d="M172 90V22" stroke="#8a6646" strokeWidth="5" /><path d="M172-6c-12 24-15 44-14 66h28c1-22-2-42-14-66Z" fill="#7d9678" /><path d="M172-6v66" stroke="#5f7b62" strokeWidth="3" />
  </svg>,
];

/** Odds and ends lost in the soil between rooms. */
const lost: Record<string, ReactNode> = {
  worm: <path d="M-46 8c10-24 26-18 32 0s24 18 34-2 20-14 26-4" fill="none" stroke="#c58478" strokeWidth="13" strokeLinecap="round" />,
  key: <g fill="none" stroke="#a88a4e" strokeWidth="8" strokeLinecap="round"><circle cx="-26" r="14" /><path d="M-12 0h52M40 0v14M24 0v11" /></g>,
  button: <g><circle r="21" fill="#6f98a0" /><circle r="15" fill="none" stroke="#547c85" strokeWidth="3" /><g fill="#2a1e18"><circle cx="-5" cy="-5" r="3" /><circle cx="5" cy="-5" r="3" /><circle cx="-5" cy="5" r="3" /><circle cx="5" cy="5" r="3" /></g></g>,
  shell: <g><circle r="22" fill="#b18a6a" /><path d="M0 0c4-8 14-3 12 6S-6 17-12 8-8-16 4-16" fill="none" stroke="#7d5c44" strokeWidth="4" strokeLinecap="round" /></g>,
  stones: <g fill="#5c4738"><ellipse cx="-28" rx="22" ry="15" /><ellipse cx="8" cy="10" rx="15" ry="11" fill="#6b5545" /><ellipse cx="30" cy="-8" rx="11" ry="8" /></g>,
  root: <g fill="none" stroke="#6b5138" strokeLinecap="round"><path d="M-60-46C-30-40-34-6 0-4s30 34 60 36" strokeWidth="9" /><path d="M-26-22c-14 10-12 26-24 34M8-2c12-10 26-8 36-20" strokeWidth="5" /></g>,
};
export const Lost = ({ what, x, y, turn = 0, size = 1 }: { what: string; x: string; y: string; turn?: number; size?: number }) => (
  <svg className="lost" viewBox="-70 -55 140 110" style={{ left: x, top: y, width: 140 * size, transform: `rotate(${turn}deg)` }} aria-hidden="true">{lost[what]}</svg>
);
