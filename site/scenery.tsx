import type { CSSProperties, ReactNode } from "react";

import { things } from "../src/screens/Film";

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

/** A hazel leaf, stem at the origin, tip to the right. */
function Leaf({ tone, turn, size, x, y, sway }: { tone: number; turn: number; size: number; x: number; y: number; sway: number }) {
  const [light, dark] = greens[tone % greens.length]!;
  return (
    <g transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(1)}) scale(${size.toFixed(2)})`}>
      <g className="sway" style={{ "--d": `${-sway * 6}s`, "--t": `${5 + sway * 3}s` } as CSSProperties}>
        <path d="M-10 0H8" stroke="#6b5138" strokeWidth="3" strokeLinecap="round" />
        <path d="M6 0C8-20 22-37 42-39l3-4 5 4c14 0 24 6 32 14l6-1-1 6c8 8 14 15 21 20-8 1-60 2-102 0Z" fill={light} />
        <path d="M6 0c3 20 17 36 36 38l4 4 4-4c14-1 24-7 31-15l6 1-1-6C94 11 101 5 108 0 96-3 46-3 6 0Z" fill={dark} />
        <path d="M8 0h92M26 0 40-26M44 0 60-28M62 0 77-21M78 0l10-12M26 0l14 25M44 0l15 27M62 0l14 20M78 0l10 11" fill="none" stroke="#f3ecd2" strokeOpacity=".38" strokeWidth="1.800" strokeLinecap="round" />
      </g>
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

/** The branch that leans in over the headline. */
export const Hazel = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 760 720" className={className} aria-hidden="true">
    <Branch curve={[[770, 60], [640, 40], [500, 110], [330, 60]]} leaves={11} seed={11} width={13} size={1.08} />
    <Branch curve={[[700, 52], [650, 180], [560, 250], [470, 380]]} leaves={9} seed={29} width={10} />
    <Branch curve={[[775, 240], [730, 330], [700, 430], [640, 540]]} leaves={8} seed={83} width={10} size={1.1} />
    <g className="sway slow">
      <Hazelnut x={432} y={148} size={0.95} turn={14} />
      <Hazelnut x={472} y={156} size={1} turn={-12} />
    </g>
    <g className="sway slow" style={{ "--d": "-2s" } as CSSProperties}>
      <Hazelnut x={572} y={318} size={1.1} turn={8} />
    </g>
  </svg>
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
