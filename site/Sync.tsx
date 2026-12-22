import { DriveMark } from "../src/brand/DriveLogo";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { Mascot } from "../src/brand/Mascot";
import { Sealed, things } from "../src/screens/Film";
import { still, useSeen } from "./hooks";
import { Thing } from "./scenery";

/** Something put into the vault on one computer, on its way to the other. */
type Sent = { id: number; kind: number; from: 0 | 1; at: number };
type P = [x: number, y: number];

const SLOTS = 6;
// Seconds after something is added: it leaves, is in the cloud, sets off, and has landed.
const LEAVE = 0.55, UP = 1.75, DOWN = 2.25, LAND = 3.45, OPEN = 3.95;
const start: Sent[] = [0, 1, 3].map((kind, id) => ({ id, kind, from: 0, at: -60 }));

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const during = (t: number, from: number, to: number) => {
  const n = clamp((t - from) / (to - from));
  return n * n * (3 - 2 * n);
};
/** Arrives a touch past the mark and settles. */
const settle = (n: number) => 1 + 2.4 * (clamp(n) - 1) ** 3 + 1.4 * (clamp(n) - 1) ** 2;
const mix = (a: number, b: number, n: number) => a + (b - a) * n;

/** The scene is laid out twice, so it isn't tiny on a phone. */
const layouts = {
  wide: { box: [1200, 660], at: [[272, 426], [928, 426]] as P[], size: 1.24, cloud: [600, 212] as P, big: 1.25 },
  tall: { box: [640, 690], at: [[160, 540], [480, 540]] as P[], size: 0.79, cloud: [320, 232] as P, big: 1.4 },
};
const slot = (n: number): P => [-38 + (n % 3) * 70, -46 + Math.floor((n % SLOTS) / 3) * 76];

const Screen = ({ busy, children }: { busy: boolean; children: ReactNode }) => (
  <>
    <rect x="-157" y="-99" width="314" height="194" rx="6" fill="#fffdf8" />
    <path d="M-157-93a6 6 0 0 1 6-6h66v194h-66a6 6 0 0 1-6-6Z" fill="#f3ecdf" />
    <rect x="-151" y="-88" width="60" height="25" rx="6" fill="#fff" stroke={busy ? "#3f7490" : "#dacfbd"} strokeWidth="1.300" />
    <g transform="translate(-146 -83.500) scale(.185)"><DriveMark /></g>
    {busy ? (
      <circle cx="-104" cy="-75.500" r="5" fill="none" stroke="#3f7490" strokeWidth="2.200" strokeLinecap="round" strokeDasharray="21 11" className="spin" />
    ) : (
      <path d="m-109-75.500 3.500 3.700 6.500-7.200" fill="none" stroke="#55744c" strokeWidth="2.600" strokeLinecap="round" strokeLinejoin="round" />
    )}
    {["#8c5b32", "#3f7490", "#a87420", "#587a4c"].map((tone, n) => (
      <g key={tone} transform={`translate(-145 ${-48 + n * 15})`}>
        <rect width="7" height="7" rx="2.200" fill={tone} />
        <rect x="13" y="1.500" width={[32, 24, 28, 22][n]} height="4" rx="2" fill="#cfc2ac" />
      </g>
    ))}
    {children}
  </>
);

const Laptop = ({ children }: { children: ReactNode }) => (
  <g>
    <rect x="-167" y="-109" width="334" height="214" rx="14" fill="#403830" />
    {children}
    <path d="M-194 104h388v5a11 11 0 0 1-11 11h-366a11 11 0 0 1-11-11Z" fill="#d3c4aa" />
    <path d="M-30 104h60a7 7 0 0 1-7 6h-46a7 7 0 0 1-7-6Z" fill="#a8977b" />
  </g>
);
const Desktop = ({ children }: { children: ReactNode }) => (
  <g>
    <path d="M-22 100h44l6 20h-56Z" fill="#a8977b" />
    <rect x="-62" y="115" width="124" height="7" rx="3.500" fill="#d3c4aa" />
    <rect x="-167" y="-109" width="334" height="214" rx="10" fill="#5b4c3f" />
    {children}
  </g>
);

const Mound = ({ flip }: { flip?: boolean }) => (
  <g transform={`translate(0 124) scale(${flip ? -1 : 1} 1)`}>
    <path d="M-236 18C-200-22-90-34 10-28s190 14 226 46c8 9 0 16-12 16h-448c-12 0-20-7-12-16Z" fill="#94ad7c" transform="translate(0 6)" />
    <path d="M-236 26C-150-2-40 2 50-2s140 8 186 28c6 7 0 12-12 12h-448c-12 0-18-5-12-12Z" fill="#6f8f60" transform="translate(0 2)" />
    {[-204, -196, -186, 176, 188, 197].map((x, n) => (
      <path key={x} d={`M${x} 22q${n % 2 ? 3 : -3}-14 ${n % 2 ? 8 : -7}-26q1 14 ${n % 2 ? -1 : 14} 26Z`} fill="#567550" />
    ))}
    {[[-168, 2], [208, 4]].map(([x, y]) => (
      <g key={x} transform={`translate(${x} ${y})`}>
        <path d="M0 0v24" stroke="#567550" strokeWidth="3" />
        {[0, 72, 144, 216, 288].map((a) => <ellipse key={a} cy="-7" rx="4" ry="6.500" fill="#fffaf0" transform={`rotate(${a})`} />)}
        <circle r="4" fill="#e0a13f" />
      </g>
    ))}
  </g>
);

function Scene({ sent, t, shape }: { sent: Sent[]; t: number; shape: keyof typeof layouts }) {
  const { box, at, size, cloud, big } = layouts[shape];
  const spot = (side: number, n: number): P => {
    const [x, y] = slot(n);
    return [at[side]![0] + x * size, at[side]![1] + y * size];
  };
  const away = sent.filter((s) => t - s.at > LEAVE && t - s.at < OPEN);
  // The cloud swells a little as each box goes in.
  const puff = away.reduce((most, s) => Math.max(most, 1 - Math.abs(t - s.at - (UP + 0.1)) / 0.35), 0);
  const awake = away.some((s) => t - s.at > UP - 0.7 && t - s.at < DOWN + 0.5);
  const [cx, cy] = cloud;
  const up = (side: number) => {
    const [x, y] = [at[side]![0], at[side]![1] - 118 * size];
    const out = side ? 1 : -1;
    return `M${x} ${y}C${x} ${y - 90} ${cx + out * 190 * big} ${cy + 20} ${cx + out * 92 * big} ${cy + 8}`;
  };

  return (
    <svg viewBox={`0 0 ${box[0]} ${box[1]}`} role="img" aria-label="Things added on one computer are sealed, pass through Google Drive, and open on the other computer.">
      {[0, 1].map((side) => (
        <path key={side} d={up(side)} fill="none" stroke="#7fa6b0" strokeWidth="4" strokeLinecap="round" strokeDasharray="1 11" />
      ))}
      {[Laptop, Desktop].map((Computer, side) => {
        // Whatever was put in each place last is what's there now.
        const there = sent.filter((s) => t - s.at > (s.from === side ? 0 : OPEN - 0.25));
        return (
          <g key={side} transform={`translate(${at[side]}) scale(${size})`}>
            <Mound flip={!!side} />
            <Computer>
              <Screen busy={away.length > 0}>
                {Array.from({ length: SLOTS }, (_, n) => {
                  const s = there.findLast((s) => s.id % SLOTS === n);
                  if (!s) return null;
                  const [x, y] = slot(n);
                  const shown = s.from === side ? settle((t - s.at) / 0.45) : 1;
                  return <g key={n} transform={`translate(${x} ${y}) scale(${(0.6 * shown).toFixed(3)})`}>{things[s.kind]}</g>;
                })}
              </Screen>
            </Computer>
          </g>
        );
      })}
      {/* Boxes go behind the cloud, so they disappear into it. */}
      {away.map((s) => {
        const p = t - s.at;
        const [ax, ay] = spot(s.from, s.id);
        const [bx, by] = spot(1 - s.from, s.id);
        const rise = during(p, LEAVE, UP), fall = during(p, DOWN, LAND);
        const side = p < DOWN ? s.from : 1 - s.from;
        const n = p < DOWN ? rise : 1 - fall;
        const [x0, y0] = p < DOWN ? [ax, ay] : [bx, by];
        // A curve that climbs first, then heads for the cloud.
        const kx = mix(x0, at[side]![0], 0.5), ky = cy + 40;
        const x = (1 - n) ** 2 * x0 + 2 * (1 - n) * n * kx + n * n * cx;
        const y = (1 - n) ** 2 * y0 + 2 * (1 - n) * n * ky + n * n * (cy + 14);
        const turned = p < DOWN ? during(p, LEAVE, LEAVE + 0.4) : 1 - during(p, LAND, OPEN);
        const flat = Math.max(0.03, Math.abs(Math.cos(turned * Math.PI)));
        const scale = 0.6 * size * mix(1, 1.18, Math.sin(clamp(n) * Math.PI));
        return (
          <g key={s.id} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(Math.sin(n * Math.PI) * (side ? 9 : -9)).toFixed(1)}) scale(${(scale * flat).toFixed(3)} ${scale.toFixed(3)})`}>
            {turned < 0.5 ? things[s.kind] : <Sealed />}
          </g>
        );
      })}
      <g transform={`translate(${cx} ${cy}) scale(${(big * (1 + 0.05 * clamp(puff))).toFixed(3)})`}>
        <path d="M-72 46a38 38 0 0 1-6-75 54 54 0 0 1 103-13 44 44 0 0 1 49 88Z" fill="#cfe0e2" />
        <clipPath id="cloud"><path d="M-72 46a38 38 0 0 1-6-75 54 54 0 0 1 103-13 44 44 0 0 1 49 88Z" /></clipPath>
        <path d="M-130 24c60 16 170 14 260-12v50h-260Z" fill="#b7d0d4" clipPath="url(#cloud)" />
        <g transform="translate(-86 -159)"><Mascot size={112} awake={awake} /></g>
        <g transform="translate(-19 -40) scale(.44)"><DriveMark /></g>
        <text y="22" textAnchor="middle" fontSize="17" fontWeight="600" fontFamily="var(--display)" fill="#2d4a52">Google Drive</text>
      </g>
    </svg>
  );
}

const kinds = ["Photo", "Note", "Password", "File"];
const steps: [string, string][] = [
  ["Connect your Drive", "It's the first thing in Snugg's sidebar. Sign in with Google and that's it."],
  ["Install Snugg on the next computer", "A Mac, a Windows PC and a Linux box can all share one vault."],
  ["Type the same password", "Everything is there. Change something on one and the others catch up."],
];

export function Sync() {
  const box = useRef<HTMLDivElement>(null);
  const seen = useSeen(box, 0.35);
  const [t, setT] = useState(0);
  const [sent, setSent] = useState(start);
  const clock = useRef(0);
  const next = useRef(0.7);
  const [narrow, setNarrow] = useState(() => innerWidth < 760);

  const send = (kind: number) =>
    setSent((all) => {
      const id = all.at(-1)!.id + 1;
      return [...all.slice(-24), { id, kind, from: (id % 2 ? 0 : 1) as 0 | 1, at: clock.current }];
    });

  useEffect(() => {
    const measure = () => setNarrow(innerWidth < 760);
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, []);

  useEffect(() => {
    if (!seen || still()) return;
    let last = performance.now();
    let turn = 2;
    let frame = requestAnimationFrame(function tick(now) {
      clock.current += Math.min(0.05, (now - last) / 1000);
      last = now;
      if (clock.current > next.current) {
        next.current = clock.current + 2.9;
        send(turn++ % 4);
      }
      setT(clock.current);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [seen]);

  return (
    <section className="sync wide" id="sync">
      <div className="heading">
        <h2>Put it in here.<br />Open it there.</h2>
        <p>
          Snugg keeps your secret stuff in step on every computer you own, through the Google Drive
          you already have. It travels sealed, and only your password opens it.
        </p>
      </div>
      <div className="across" ref={box}>
        <Scene sent={sent} t={t} shape={narrow ? "tall" : "wide"} />
        <div className="send" role="group" aria-label="Send something across">
          {kinds.map((name, kind) => (
            <button
              key={name}
              type="button"
              aria-label={`Send a ${name.toLowerCase()} across`}
              onClick={() => {
                send(kind);
                next.current = clock.current + 6;
                // Without motion, it's simply on both.
                if (still()) setT((clock.current += 10));
              }}
            >
              <Thing which={kind} />
              {name}
            </button>
          ))}
        </div>
      </div>
      <ol className="steps">
        {steps.map(([what, how]) => (
          <li key={what}><h3>{what}</h3><p>{how}</p></li>
        ))}
      </ol>
    </section>
  );
}
