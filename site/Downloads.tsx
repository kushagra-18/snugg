import { Download } from "lucide-react";
import type { ReactNode } from "react";

import list from "./downloads.json";

type File = { kind: string; name: string; size: number };
const files = list.files as File[];
const base: string = import.meta.env.VITE_DOWNLOADS ?? "./downloads";

const file = (kind: string) => files.find((f) => f.kind === kind);
const link = (f: File) => ({ href: `${base}/${encodeURIComponent(f.name)}`, download: f.name });
const size = (f: File) => `${Math.max(1, Math.round(f.size / 1e6))} MB`;

type System = "mac" | "windows" | "linux";
/** The visitor's computer, or nothing on a phone or anything unfamiliar. */
const mine = ((): System | undefined => {
  const agent = navigator.userAgent;
  // An iPad says it's a Mac, but no Mac has a touch screen.
  if (/iPhone|iPad|Android|CrOS/.test(agent) || (/Mac/.test(agent) && navigator.maxTouchPoints > 1)) return;
  return /Mac/.test(agent) ? "mac" : /Windows/.test(agent) ? "windows" : /Linux/.test(agent) ? "linux" : undefined;
})();

const line = { fill: "none", strokeLinecap: "round", strokeLinejoin: "round" } as const;
const ink = "#33241b";
const Asleep = ({ x, y, gap = 9 }: { x: number; y: number; gap?: number }) => (
  <g {...line} stroke={ink} strokeWidth="2.400">
    <path d={`M${x - gap - 4} ${y}c2 3.400 6 3.400 8 0M${x + gap - 4} ${y}c2 3.400 6 3.400 8 0`} />
    <path d={`M${x - 3} ${y + 7}c1.500 2.200 4.500 2.200 6 0`} strokeWidth="2" />
  </g>
);

/** Somebody couldn't wait. The bites are out of the left, with the core showing. */
const bites = [[19, 33, 13], [13, 53, 17], [22, 75, 14]] as const;
const whole = "M50 32c-9-8-34-6-34 20 0 21 14 38 25 38 4 0 6-2 9-2s5 2 9 2c11 0 25-17 25-38 0-26-25-28-34-20Z";
const Bitten = ({ id, more }: { id: string; more: number }) => (
  <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
    <rect width="100" height="100" fill="#fff" />
    {bites.map(([x, y, r]) => <circle key={y} cx={x} cy={y} r={r + more} fill="#000" />)}
  </mask>
);
export const Apple = () => (
  <svg viewBox="0 0 100 100" aria-hidden="true">
    <Bitten id="apple-flesh" more={0} />
    <Bitten id="apple-skin" more={8} />
    <path d={whole} fill="#fbeccb" mask="url(#apple-flesh)" />
    <path d={whole} fill="#c9604a" mask="url(#apple-skin)" />
    <path d="M77 48c0-8-4-12-10-13" {...line} stroke="#e6927b" strokeWidth="5" />
    <ellipse cx="33.500" cy="50" rx="1.800" ry="3.200" fill="#6b4630" transform="rotate(14 33.500 50)" />
    <ellipse cx="33" cy="61" rx="1.800" ry="3.200" fill="#6b4630" transform="rotate(-12 33 61)" />
    <path d="M50 33c0-8 1-14 5-20" {...line} stroke="#7b5437" strokeWidth="5" />
    <path d="M56 21c4-10 14-13 24-11-1 10-11 17-24 11Z" fill="#8aa565" />
    <g fill="#fbeccb"><circle cx="17" cy="88" r="2.200" /><circle cx="24" cy="93" r="1.600" /><circle cx="10" cy="93" r="1.500" /></g>
    <Asleep x={61} y={60} gap={8.5} />
  </svg>
);

export const Window = () => (
  <svg viewBox="0 0 100 100" aria-hidden="true">
    <path d="M17 88V48a33 33 0 0 1 66 0v40Z" fill="#b98f68" />
    <path d="M25 84V48a25 25 0 0 1 50 0v36Z" fill="#8fbccb" />
    <circle cx="62" cy="42" r="7" fill="#fbe6b0" />
    <path d="M25 72c14-10 32-9 50 0v12H25Z" fill="#8aa565" />
    <path d="M50 23v61M25 55h50" {...line} stroke="#b98f68" strokeWidth="5" />
    <rect x="10" y="84" width="80" height="9" rx="4.500" fill="#d3ab82" />
    <path d="M30 84c-2-7 1-11 5-14M35 84c0-6 4-9 8-9" {...line} stroke="#5f7b45" strokeWidth="3" />
    <path d="M27 77h17l-2.500 9h-12Z" fill="#c9604a" />
  </svg>
);

export const Penguin = () => (
  <svg viewBox="0 0 100 100" aria-hidden="true">
    <path d="M50 8c17 0 25 13 25 30 0 10 9 19 9 33 0 15-15 21-34 21S16 86 16 71c0-14 9-23 9-33C25 21 33 8 50 8Z" fill="#4b5a68" />
    <path d="M50 27c5-7 17-4 17 8 0 9-4 11-1 18 4 8 7 13 7 19 0 11-10 15-23 15s-23-4-23-15c0-6 3-11 7-19 3-7-1-9-1-18 0-12 12-15 17-8Z" fill="#fff3dc" />
    <path d="M37 38c2 3.400 6 3.400 8 0M55 38c2 3.400 6 3.400 8 0" {...line} stroke={ink} strokeWidth="2.400" />
    <path d="M43 45c3-3 11-3 14 0-2 5-5 7-7 7s-5-2-7-7Z" fill="#e0a13f" />
    <path d="M24 92c0-6 6-9 12-7s7 7 7 7ZM76 92c0-6-6-9-12-7s-7 7-7 7Z" fill="#e0a13f" />
  </svg>
);

/** Two phones in one bed, not quite ready to get up. */
export const Phones = () => (
  <svg viewBox="0 0 168 104" aria-hidden="true">
    <rect x="4" y="22" width="160" height="58" rx="12" fill="#8a6446" />
    <rect x="22" y="26" width="124" height="34" rx="14" fill="#fff3dc" />
    <g className="doze">
      <rect x="36" y="6" width="40" height="80" rx="9" fill="#33241b" />
      <rect x="39.500" y="9.500" width="33" height="73" rx="6" fill="#a8c6cc" />
      <rect x="50" y="12.500" width="12" height="3.600" rx="1.800" fill="#33241b" />
      <Asleep x={56} y={32} gap={7} />
    </g>
    <g className="doze">
      <rect x="92" y="6" width="40" height="80" rx="6" fill="#33241b" />
      <rect x="95.500" y="9.500" width="33" height="73" rx="3.500" fill="#b9cf98" />
      <circle cx="112" cy="14.500" r="2" fill="#33241b" />
      <Asleep x={112} y={32} gap={7} />
    </g>
    <path d="M8 62c26-9 52-9 76-2s52 6 76-1v31a10 10 0 0 1-10 10H18A10 10 0 0 1 8 90Z" fill="#c9604a" />
    <path d="M8 62c26-9 52-9 76-2s52 6 76-1v9c-24 7-52 8-76 1s-50-7-76 2Z" fill="#fff3dc" opacity=".9" />
    <path d="M46 74v25M84 78v21M122 77v22M9 87h150" {...line} stroke="#fff3dc" strokeWidth="1.800" strokeDasharray="5 6" opacity=".45" />
  </svg>
);

const homes: { system: System; name: string; art: ReactNode; first: [string, string]; others: [string, string][] }[] = [
  { system: "mac", name: "macOS", art: <Apple />, first: ["mac-arm", "M1 or newer"], others: [["mac-intel", "For Intel Macs"]] },
  { system: "windows", name: "Windows", art: <Window />, first: ["windows", "64-bit installer"], others: [["windows-msi", ".msi"]] },
  { system: "linux", name: "Linux", art: <Penguin />, first: ["linux", "AppImage"], others: [["linux-deb", ".deb"], ["linux-rpm", ".rpm"]] },
];

/** The right installer for this computer, straight from the top of the page. */
export function HeroDownload() {
  const home = homes.find((h) => h.system === mine);
  const first = home && file(home.first[0]);
  // A Mac doesn't say which chip it has, so let people choose below.
  if (!first || mine === "mac") return <a className="press" href="#get">{home ? `Download for ${home.name}` : "Get Snugg"}</a>;
  return <a className="press" {...link(first)}>Download for {home.name}</a>;
}

export function Downloads() {
  return (
    <>
      <div className="homes">
        {homes.map(({ system, name, art, first: [kind, what], others }) => {
          const first = file(kind);
          return (
            <div key={system} className={`home ${system === mine ? "yours-now" : ""}`}>
              {art}
              <h3>{name}</h3>
              <small>{what}{first && `, ${size(first)}`}</small>
              {first ? (
                <a className="press light" aria-label={`Download for ${name}, ${what}, ${size(first)}`} {...link(first)}>
                  <Download size={17} /> Download
                </a>
              ) : (
                <small>Not ready yet</small>
              )}
              <div className="others">
                {others.map(([kind, label]) => {
                  const other = file(kind);
                  return other && <a key={kind} aria-label={`Download for ${name}, ${label}, ${size(other)}`} {...link(other)}>{label}</a>;
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="phones">
        <Phones />
        <div>
          <h3>iPhone and Android</h3>
          <p>Still in bed. Coming soon.</p>
        </div>
      </div>
      <div className="first-open">
        <h3>The first time you open it</h3>
        <p>
          Snugg isn't signed with Apple or Microsoft yet, so your computer will ask if you're sure.{" "}
          <b>On a Mac,</b> open it once, then go to System Settings, Privacy &amp; Security, and choose Open Anyway.{" "}
          <b>On Windows,</b> choose More info, then Run anyway. The Windows and Linux versions
          are brand new, and nobody has used them for long.
        </p>
      </div>
    </>
  );
}
