import type { ReactNode } from "react";

import { Mascot } from "../brand/Mascot";

/**
 * The introduction, drawn as a function of time and nothing else. Showing a
 * moment twice gives the same picture, which makes it easy to scrub and test.
 */
export const chapters = [
  { at: 0, title: "A little safe for your private things", text: "Files, photos, notes and passwords, all in one place." },
  { at: 5, title: "Everything is locked on this computer", text: "Only your password opens it, and it works without internet." },
  { at: 10.6, title: "Connect Google Drive if you want a copy", text: "Open Settings, choose Cloud, then Connect Google Drive." },
  { at: 18.4, title: "Google only ever holds sealed boxes", text: "Sign in on another computer and open them with your password." },
  { at: 24, title: "Keep your recovery key somewhere safe", text: "Lose both the key and your password, and nobody can open your vault." },
];
export const LENGTH = 29.5;

// ------------------------------------------------------------------ motion

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const smooth = (n: number) => n * n * n * (n * (n * 6 - 15) + 10);
/** Arrives a touch past the mark and settles. */
const settle = (n: number) => 1 + 2.1 * (n - 1) ** 3 + 1.1 * (n - 1) ** 2;

/** How far along `t` is between two moments. */
const during = (t: number, from: number, to: number, ease = smooth) =>
  t <= from ? 0 : ease(clamp((t - from) / (to - from)));
/** Fades in at one moment and out at another. */
const between = (t: number, from: number, to: number, fade = 0.4) =>
  during(t, from, from + fade) * (1 - during(t, to - fade, to));
const mix = (a: number, b: number, n: number) => a + (b - a) * n;

type Stop = [at: number, x: number, y: number, scale: number, turn?: number];
/** Moves through a list of places, resting between them. Arcs a little. */
function along(t: number, stops: Stop[], travel = 0.95) {
  let [, x, y, scale, turn = 0] = stops[0]!;
  for (const [at, nx, ny, ns, nt = 0] of stops.slice(1)) {
    const n = during(t, at, at + travel);
    if (!n) break;
    const lift = Math.sin(n * Math.PI) * Math.min(46, Math.hypot(nx - x, ny - y) * 0.13);
    x = mix(x, nx, n);
    y = mix(y, ny, n) - lift;
    scale = mix(scale, ns, n);
    turn = mix(turn, nt, n);
  }
  return `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${turn.toFixed(2)}) scale(${scale.toFixed(4)})`;
}

const At = ({ x = 0, y = 0, s = 1, o = 1, children }: { x?: number; y?: number; s?: number; o?: number; children: ReactNode }) =>
  o > 0.003 ? <g transform={`translate(${x} ${y}) scale(${s})`} opacity={o}>{children}</g> : null;

// ------------------------------------------------------------------- props

const line = { fill: "none", strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** The four kinds of thing, each about 90 across, centred on the origin. */
export const things: ReactNode[] = [
  <g key="photo">
    <rect x="-46" y="-38" width="92" height="76" rx="7" fill="var(--sheet)" stroke="var(--line-strong)" />
    <rect x="-39" y="-31" width="78" height="62" rx="3" fill="#a9bcc4" />
    <circle cx="19" cy="-14" r="8" fill="#f3dfb4" />
    <path d="M-39 14c12-15 25-19 39-7 12-9 25-9 39 1v20a3 3 0 0 1-3 3h-72a3 3 0 0 1-3-3Z" fill="#7d9678" />
    <path d="M-39 22c18-8 48-9 78-1v7a3 3 0 0 1-3 3h-72a3 3 0 0 1-3-3Z" fill="#5f7b62" />
  </g>,
  <g key="note">
    <rect x="-34" y="-44" width="68" height="88" rx="6" fill="var(--sheet)" stroke="var(--line-strong)" />
    <path d="M-34-36v-2a6 6 0 0 1 6-6h56a6 6 0 0 1 6 6v2Z" fill="#c29a4a" />
    <path d="M-22-23h28" {...line} stroke="var(--ink)" strokeWidth="4.500" />
    <path d="M-8-7h30M-8 9h24M-8 25h28" {...line} stroke="var(--line-strong)" strokeWidth="3.500" />
    <rect x="-24" y="-11.500" width="9" height="9" rx="2.500" fill="#c29a4a" />
    <path d="M-22.500 4.500h6a1.500 1.500 0 0 1 1.500 1.500v6a1.500 1.500 0 0 1-1.500 1.500h-6a1.500 1.500 0 0 1-1.500-1.500v-6a1.500 1.500 0 0 1 1.500-1.500ZM-22.500 20.500h6a1.500 1.500 0 0 1 1.500 1.500v6a1.500 1.500 0 0 1-1.500 1.500h-6a1.500 1.500 0 0 1-1.500-1.500v-6a1.500 1.500 0 0 1 1.500-1.500Z" {...line} stroke="#c29a4a" strokeWidth="1.600" />
  </g>,
  <g key="secret">
    <rect x="-48" y="-31" width="96" height="62" rx="8" fill="#47728a" />
    <path d="M-48 11c20-14 36-5 52-2s30 11 44-12v26a8 8 0 0 1-8 8h-80a8 8 0 0 1-8-8Z" fill="#fff" opacity=".1" />
    <path d="M-48 21c24-9 40 2 58 0s26-9 38-7v9a8 8 0 0 1-8 8h-80a8 8 0 0 1-8-8Z" fill="#fff" opacity=".1" />
    <g {...line} stroke="#fffdf9" strokeWidth="4">
      <circle cx="-30" cy="-13" r="7" />
      <path d="M-23-13h18v6M-12-13v5" />
    </g>
    {[0, 1, 2, 3, 4, 5].map((n) => <circle key={n} cx={-35 + n * 10} cy="17" r="3.200" fill="#fffdf9" opacity=".85" />)}
  </g>,
  <g key="file">
    <path d="M-34-37a7 7 0 0 1 7-7h38l23 23v58a7 7 0 0 1-7 7h-54a7 7 0 0 1-7-7Z" fill="var(--sheet)" stroke="var(--line-strong)" />
    <path d="M11-44v16a7 7 0 0 0 7 7h16Z" fill="#b4695c" opacity=".3" />
    <path d="M-20-16h38M-20-5h38M-20 6h24" {...line} stroke="#b4695c" strokeWidth="3" opacity=".7" />
    <path d="M-34 18h68v19a7 7 0 0 1-7 7h-54a7 7 0 0 1-7-7Z" fill="#b4695c" />
    <text y="35.500" textAnchor="middle" fontSize="13" fontWeight="700" letterSpacing=".8" fill="#fffdf9">PDF</text>
  </g>,
];

/** What anyone without the password sees. */
const Sealed = () => (
  <g>
    <rect x="-38" y="-38" width="76" height="76" rx="11" fill="var(--accent)" />
    <rect x="-32" y="-32" width="64" height="64" rx="7" {...line} stroke="var(--on-accent)" strokeWidth="2" strokeDasharray="6 6" opacity=".45" />
    <path d="M-9-3v-6a9 9 0 0 1 18 0v6" {...line} stroke="var(--on-accent)" strokeWidth="4.500" />
    <rect x="-14" y="-4" width="28" height="21" rx="5" fill="var(--on-accent)" />
  </g>
);

/** Turns over from a thing to a sealed box, `n` of the way. */
const Turning = ({ thing, n }: { thing: number; n: number }) => (
  <g transform={`scale(${Math.max(0.02, Math.abs(Math.cos(n * Math.PI))).toFixed(3)} 1)`}>
    {n < 0.5 ? things[thing] : <Sealed />}
  </g>
);

const Laptop = ({ children }: { children?: ReactNode }) => (
  <g>
    <rect x="-166" y="-108" width="332" height="212" rx="13" fill="var(--bezel)" />
    <rect x="-157" y="-99" width="314" height="194" rx="5" fill="var(--bg)" />
    {children}
    <path d="M-192 104h384v5a11 11 0 0 1-11 11h-362a11 11 0 0 1-11-11Z" fill="var(--line-strong)" />
    <path d="M-30 104h60a7 7 0 0 1-7 6h-46a7 7 0 0 1-7-6Z" fill="var(--ink-faint)" />
  </g>
);

/** Drive, drawn as a plain cloud. Google's logo isn't ours to redraw. */
const Cloud = () => (
  <g>
    <path d="M-72 46a38 38 0 0 1-6-75 54 54 0 0 1 103-13 44 44 0 0 1 49 88Z" fill="var(--raised)" stroke="var(--line-strong)" strokeWidth="2.500" />
  </g>
);

const Label = ({ x, y, size = 8, weight = 400, anchor, fill = "var(--ink)", children }: { x: number; y: number; size?: number; weight?: number; anchor?: "middle" | "end"; fill?: string; children: string }) => (
  <text x={x} y={y} fontSize={size} fontWeight={weight} textAnchor={anchor} fill={fill}>{children}</text>
);

const Press = ({ x, y, width, on, children }: { x: number; y: number; width: number; on: number; children: string }) => (
  <g transform={`translate(${x} ${y}) scale(${1 - 0.05 * on})`}>
    <rect x={-width / 2} y="-9" width={width} height="18" rx="4.500" fill="var(--accent)" />
    <Label x={0} y={2.900} anchor="middle" weight={600} fill="var(--on-accent)">{children}</Label>
  </g>
);

// ------------------------------------------------------------------ scenes

const CLICKS = { gear: 12.3, cloud: 13.4, connect: 14.6, allow: 16.2 };
const press = (t: number, at: number) => between(t, at - 0.12, at + 0.28, 0.14);

/** The real path through the app, in small. Drawn inside the laptop. */
function Connecting({ t }: { t: number }) {
  const settings = during(t, CLICKS.gear + 0.1, CLICKS.gear + 0.5, settle) * (1 - during(t, 18.2, 18.6));
  const cloud = during(t, CLICKS.cloud, CLICKS.cloud + 0.2);
  const browser = during(t, CLICKS.connect + 0.25, CLICKS.connect + 0.75, settle) * (1 - during(t, CLICKS.allow + 0.3, CLICKS.allow + 0.65));
  const done = during(t, CLICKS.allow + 0.6, CLICKS.allow + 1, settle);
  const tabs = ["General", "Security", "Storage", "Cloud", "About"];
  return (
    <g>
      <path d="M-157-94a5 5 0 0 1 5-5h67v194h-67a5 5 0 0 1-5-5Z" fill="var(--side)" />
      <Label x={-147} y={-78} size={9} weight={600}>Home</Label>
      {[["All Items", "accent"], ["Photos", "sky"], ["Notes", "sand"], ["Secrets", "moss"]].map(([name, tone], n) => (
        <g key={name}>
          {n === 0 && <rect x="-151" y="-69" width="60" height="14" rx="4" fill="var(--raised)" stroke="var(--line)" strokeWidth=".7" />}
          <rect x="-146.500" y={-64.500 + n * 15} width="5" height="5" rx="1.600" fill={`var(--${tone})`} />
          <Label x={-137.500} y={-59.300 + n * 15} size={7.200}>{name!}</Label>
        </g>
      ))}
      <path d="M-157 74h72" stroke="var(--line-strong)" strokeWidth=".7" />
      <g transform={`translate(-143 84.500) scale(${1 - 0.12 * press(t, CLICKS.gear)})`} {...line} stroke="var(--ink-soft)" strokeWidth="1.500">
        <circle r="4.200" />
        <circle r="1.300" />
        <path d="M0-6v1.800M0 4.200V6M-6 0h1.800M4.200 0H6M-4.200-4.200l1.200 1.200M3 3l1.200 1.200M4.200-4.200 3-3M-3 3l-1.200 1.200" />
      </g>
      {things.map((thing, n) => (
        <At key={n} x={-42 + (n % 2) * 76 + 30} y={-46 + Math.floor(n / 2) * 72} s={0.52}>{thing}</At>
      ))}

      <rect x="-157" y="-99" width="314" height="194" rx="5" fill="#33281f" opacity={0.35 * clamp(settings)} />
      <At x={0} y={-2 + (1 - settings) * 7} o={clamp(settings)}>
        <rect x="-122" y="-76" width="244" height="152" rx="7" fill="var(--bg)" stroke="var(--line-strong)" />
        <path d="M-122-69a7 7 0 0 1 7-7h51V76h-51a7 7 0 0 1-7-7Z" fill="var(--side)" />
        {tabs.map((name, n) => (
          <g key={name}>
            {n === 0 && <rect x="-117" y="-68" width="48" height="14" rx="3.500" fill="var(--ink)" opacity={0.1 * (1 - cloud)} />}
            {n === 3 && <rect x="-117" y="-20" width="48" height="14" rx="3.500" fill="var(--ink)" opacity={0.1 * cloud} />}
            <Label x={-112} y={-58 + n * 16} size={7.500}>{name}</Label>
          </g>
        ))}
        <At o={1 - cloud}>
          {[0, 1, 2].map((n) => (
            <path key={n} d={`M-48 ${-48 + n * 24}h${[52, 40, 60][n]}M74 ${-48 + n * 24}h30`} {...line} stroke="var(--line-strong)" strokeWidth="4" />
          ))}
        </At>
        <At o={cloud * (1 - clamp(done))}>
          <Label x={29} y={-22} size={9} weight={600} anchor="middle">Keep this vault in your Google Drive</Label>
          <Label x={29} y={-8} size={7} anchor="middle" fill="var(--ink-soft)">Snugg can only see files it creates.</Label>
          <Press x={29} y={15} width={100} on={press(t, CLICKS.connect)}>Connect Google Drive</Press>
        </At>
        <At x={29} y={-6} s={mix(0.7, 1, done)} o={clamp(done)}>
          <circle cy="-8" r="15" fill="var(--sage)" />
          <path d="m-6.500-8 4.500 4.800 8.500-9.300" {...line} stroke="var(--bg)" strokeWidth="3" />
          <Label x={0} y={23} size={9} weight={600} anchor="middle">Everything is synced</Label>
        </At>
      </At>

      <At x={14} y={(1 - browser) * 22} o={clamp(browser)}>
        <rect x="-92" y="-66" width="184" height="126" rx="7" fill="var(--sheet)" stroke="var(--line-strong)" />
        <path d="M-92-51v-8a7 7 0 0 1 7-7H85a7 7 0 0 1 7 7v8Z" fill="var(--side)" />
        {[0, 1, 2].map((n) => <circle key={n} cx={-84 + n * 7} cy="-58.500" r="2" fill="var(--line-strong)" />)}
        <Label x={0} y={-56} size={6} anchor="middle" fill="var(--ink-soft)">Your browser</Label>
        <Label x={0} y={-24} size={9.500} weight={600} anchor="middle">Let Snugg use your Drive?</Label>
        <Label x={0} y={-8} size={7} anchor="middle" fill="var(--ink-soft)">Only the files Snugg creates</Label>
        <Press x={0} y={26} width={62} on={press(t, CLICKS.allow)}>Allow</Press>
      </At>
      <Pointer t={t} />
    </g>
  );
}

function Pointer({ t }: { t: number }) {
  const where = along(t, [
    [0, 70, 70, 1],
    [CLICKS.gear - 0.85, -142, 86, 1],
    [CLICKS.cloud - 0.75, -88, -13, 1],
    [CLICKS.connect - 0.85, 58, 16, 1],
    [CLICKS.allow - 0.85, 32, 28, 1],
    [CLICKS.allow + 0.7, 118, 66, 1],
  ], 0.7);
  const hit = Object.values(CLICKS).find((at) => t >= at && t < at + 0.5);
  return (
    <g transform={where} opacity={between(t, 11.2, 18)}>
      {hit !== undefined && <circle r={3 + 24 * (t - hit)} {...line} stroke="var(--accent)" strokeWidth="1.500" opacity={1 - (t - hit) * 2} />}
      <path d="M0 0v13.500l3.300-3 2.300 5.200 2.500-1.100-2.300-5h4.500Z" fill="var(--ink)" stroke="var(--bg)" strokeWidth="1" strokeLinejoin="round" />
    </g>
  );
}

const grid = [-108, -36, 36, 108];
const edges: Stop[] = [
  [0, -90, 90, 0.8, -30],
  [0, 210, -90, 0.8, 24],
  [0, 760, -90, 0.8, -22],
  [0, 1050, 110, 0.8, 32],
];

/** Where each thing lies beside Nib. */
const beside: [number, number, number, number][] = [
  [226, 280, 1.12, -9],
  [322, 330, 1, 6],
  [634, 334, 1.04, -5],
  [736, 278, 1.08, 8],
];

/** Things fly in, get to know Nib, then move into the laptop and lock. */
function Things({ t }: { t: number }) {
  return things.map((_, n) => {
    const arrive = 0.5 + n * 0.42;
    const pack = 5.1 + n * 0.14;
    const [x, y, scale, turn] = beside[n]!;
    const place = along(t, [edges[n]!, [arrive, x, y, scale, turn], [pack, 480 + grid[n]! * 1.2, 176, 0.62]]);
    const locked = during(t, 8.1 + n * 0.12, 8.7 + n * 0.12);
    return (
      <g key={n} transform={place} opacity={1 - during(t, 10.5, 10.9)}>
        <Turning thing={n} n={locked} />
      </g>
    );
  });
}

function Password({ t }: { t: number }) {
  const typed = Math.floor(clamp((t - 6.7) / 1.2) * 9);
  const closed = during(t, 8, 8.35, settle);
  return (
    <At x={0} y={47} o={between(t, 6.2, 10.9)}>
      <rect x="-72" y="-13" width="144" height="26" rx="6" fill="var(--raised)" stroke={closed > 0.5 ? "var(--accent)" : "var(--line-strong)"} strokeWidth="1.300" />
      {Array.from({ length: typed }, (_, n) => <circle key={n} cx={-56 + n * 10} cy="0" r="2.900" fill="var(--ink)" />)}
      <g transform="translate(54 1)">
        <path d="M-4.500-1v-3.500a4.500 4.500 0 0 1 9 0V-1" transform={`translate(0 ${-3 * (1 - closed)}) rotate(${-24 * (1 - closed)} 4.500 -1)`} {...line} stroke="var(--accent)" strokeWidth="2.200" />
        <rect x="-7" y="-1.500" width="14" height="10" rx="2.500" fill="var(--accent)" />
      </g>
    </At>
  );
}

/** Sealed boxes travel up to Drive and down to another computer. */
function Travelling({ t }: { t: number }) {
  if (t < 19 || t > 24.4) return null;
  return [0, 1, 2].map((n) => {
    const place = along(t, [
      [0, 232, 262, 0.5],
      [19.4 + n * 0.32, 440 + n * 40, 108, 0.46],
      [21.1 + n * 0.32, 668 + n * 66, 262, 0.6],
    ], 1);
    const opened = 1 - during(t, 22.5 + n * 0.14, 23.1 + n * 0.14);
    return (
      <g key={n} transform={place} opacity={between(t, 19.3 + n * 0.32, 24.4, 0.3)}>
        <Turning thing={n} n={opened} />
      </g>
    );
  });
}

const Blanket = ({ up }: { up: number }) => (
  <g transform={`translate(0 ${((1 - up) * 150 + 20).toFixed(2)})`}>
    <path d="M318 318c30-18 62-8 96-14 52-9 104-9 152 2 34 7 62-4 92 14 18 11 24 32 30 60 3 14-7 22-22 23-118 7-240 7-356 0-15-1-25-9-22-23 6-30 12-51 30-62Z" fill="var(--accent)" />
    <path d="M318 318c30-18 62-8 96-14 52-9 104-9 152 2 34 7 62-4 92 14l6 21c-32-17-62-8-98-15-46-9-98-9-148 0-38 6-72-3-106 15Z" fill="var(--on-accent)" opacity=".16" />
    <path d="M400 330l-14 72M486 324v80M572 330l16 72" {...line} stroke="var(--on-accent)" strokeWidth="2" strokeDasharray="7 8" opacity=".4" />
    <path d="M296 370c120 12 260 12 386-1" {...line} stroke="var(--on-accent)" strokeWidth="2" strokeDasharray="7 8" opacity=".4" />
  </g>
);

function RecoveryKey({ t }: { t: number }) {
  const place = along(t, [[0, 480, -110, 1.1, -8], [24.4, 480, 122, 1.25, -2], [26.6, 656, 268, 0.82, 9]], 0.9);
  return (
    <g transform={place}>
      <rect x="-104" y="-50" width="208" height="100" rx="9" fill="var(--sheet)" stroke="var(--line-strong)" />
      <Label x={-86} y={-24} size={12} weight={600}>Recovery key</Label>
      {["K7QM  29FD  W3XT", "8HNR  PV4C  J6LA"].map((row, n) => (
        <text key={row} x="-86" y={4 + n * 22} fontSize="14" fontFamily="var(--font-mono)" fill="var(--ink-soft)" xmlSpace="preserve">{row}</text>
      ))}
      <path d="M64-28a8 8 0 1 0 16 0 8 8 0 1 0-16 0m8 8v17m0-7h6" {...line} stroke="var(--accent)" strokeWidth="3.500" />
    </g>
  );
}

function Nib({ t }: { t: number }) {
  const first = t < 9;
  const away = during(t, 5, 5.8);
  const back = during(t, 24.1, 25, settle);
  if ((first && away === 1) || (!first && back === 0)) return null;
  const awake = first && t > 0.9 && t < 4.2 && !(t > 2.6 && t < 2.72);
  const y = first ? mix(168, 560, away) : mix(520, 162, back);
  return (
    <g transform={`translate(348 ${y})`}>
      <Mascot size={264} awake={awake} />
    </g>
  );
}

function Captions({ t }: { t: number }) {
  return chapters.map(({ at, title, text }, n) => {
    const until = chapters[n + 1]?.at ?? Infinity;
    if (t < at - 0.1 || t > until) return null;
    const shown = during(t, at + (n ? 0.25 : 0.1), at + 0.75) * (1 - during(t, until - 0.3, until));
    return (
      <g key={at} opacity={shown} transform={`translate(0 ${((1 - during(t, at, at + 0.75)) * 9).toFixed(2)})`} textAnchor="middle">
        <text x="480" y="472" fontSize="29" fontWeight="600" fontFamily="var(--font-display)" fill="var(--ink)">{title}</text>
        <text x="480" y="502" fontSize="16.500" fill="var(--ink-soft)">{text}</text>
      </g>
    );
  });
}

export function Film({ t, className }: { t: number; className?: string }) {
  const enter = during(t, 5, 5.9);
  const near = during(t, 10.5, 11.4);
  const apart = during(t, 18.2, 19.1);
  const leave = during(t, 23.8, 24.6);
  const laptop = {
    x: mix(480, 236, apart),
    y: mix(mix(640, 206, enter), mix(222, 280, apart), near) + leave * 420,
    s: mix(mix(1.2, 1.68, near), 0.82, apart),
  };
  const other = during(t, 18.6, 19.5);
  return (
    <svg viewBox="0 0 960 540" className={className} role="img" aria-label="How Snugg works, in five short scenes" fontFamily="var(--font-sans)">
      <defs>
        <clipPath id="stage"><rect width="960" height="436" /></clipPath>
      </defs>
      <g clipPath="url(#stage)">
        <At x={480} y={104 - during(t, 23.8, 24.5) * 260} s={mix(0.6, 1.1, during(t, 18.9, 19.6, settle))} o={clamp(during(t, 18.9, 19.3))}>
          <Cloud />
        </At>
        {enter > 0 && leave < 1 && (
          <g transform={`translate(${laptop.x.toFixed(2)} ${laptop.y.toFixed(2)}) scale(${laptop.s.toFixed(4)})`}>
            <Laptop>
              <Password t={t} />
              {t > 10.4 && <At o={during(t, 10.8, 11.3)}><Connecting t={t} /></At>}
            </Laptop>
          </g>
        )}
        {other > 0 && leave < 1 && (
          <g transform={`translate(${mix(1200, 724, other).toFixed(2)} ${280 + leave * 420}) scale(.82)`}><Laptop /></g>
        )}
        <Travelling t={t} />
        <Nib t={t} />
        <Things t={t} />
        {t > 24 && <RecoveryKey t={t} />}
        {t > 26 && <Blanket up={during(t, 26.8, 27.9, settle)} />}
      </g>
      <Captions t={t} />
    </svg>
  );
}
