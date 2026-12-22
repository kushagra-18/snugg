import {
  Braces,
  CloudDownload,
  CreditCard,
  IdCard,
  Landmark,
  LifeBuoy,
  Pin,
  ScrollText,
  TriangleAlert,
  Wifi,
  FileKey,
  KeyRound,
  Play,
  RectangleEllipsis,
  TerminalSquare,
} from "lucide-react";
import { useState } from "react";

import { type Item, backend } from "../lib/api";
import { extension, isVideo } from "../lib/format";
import { sketch } from "../lib/markdown";

export const secretIcons = {
  login: RectangleEllipsis,
  "api-key": Braces,
  "ssh-key": TerminalSquare,
  env: FileKey,
  card: CreditCard,
  bank: Landmark,
  wifi: Wifi,
  codes: LifeBuoy,
  license: ScrollText,
  identity: IdCard,
  other: KeyRound,
};
export const secretIcon = (template: string) =>
  secretIcons[template as keyof typeof secretIcons] ?? KeyRound;

const tones = {
  clay: "#b4695c",
  moss: "#7d9678",
  oak: "#a98565",
  slate: "#7b8794",
  plum: "#94738a",
  sand: "#c29a4a",
};

function sheetFor(item: Item): { tone: string; motif: "lines" | "table" | "wave" | "code" | "zip" | "slide" | "plain" } {
  const m = item.mime;
  if (m === "application/pdf") return { tone: tones.clay, motif: "lines" };
  if (m === "text/csv" || m.endsWith("x-spreadsheet")) return { tone: tones.moss, motif: "table" };
  if (m.startsWith("audio/")) return { tone: tones.plum, motif: "wave" };
  if (m.endsWith("x-archive")) return { tone: tones.sand, motif: "zip" };
  if (m.endsWith("x-presentation")) return { tone: tones.oak, motif: "slide" };
  if (m === "text/x-source" || m.endsWith("json") || m.endsWith("xml") || m === "text/html")
    return { tone: tones.slate, motif: "code" };
  if (m.startsWith("text/") || m.endsWith("x-document")) return { tone: tones.slate, motif: "lines" };
  return { tone: tones.oak, motif: "plain" };
}

const motifs = {
  lines: <path d="M15 33h34M15 41h34M15 49h22" />,
  table: <path d="M15 31h34v22H15zM15 38.300h34M15 45.600h34M27 31v22" />,
  wave: <path d="M16 40v4M22 34v16M28 38v8M34 30v24M40 36v12M46 40v4" />,
  code: <path d="m25 34-8 8 8 8M39 34l8 8-8 8" />,
  zip: <path d="M32 8v5M32 18v5M32 28v5M28 40h8v11h-8z" />,
  slide: <path d="M15 31h34v20H15zM24 58l8-7 8 7" />,
  plain: null,
};

/** A sheet of paper with a folded corner and its extension on a band. */
export function Paper({ item, size }: { item: Item; size: number }) {
  const { tone, motif } = sheetFor(item);
  const ext = extension(item.name).slice(0, 5).toUpperCase();
  return (
    <svg viewBox="0 0 64 80" width={size * 0.8} height={size} aria-hidden="true" className="drop-shadow-[0_1px_1.5px_#0000001f]">
      <path d="M9 1h33l17 17v57a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4V5a4 4 0 0 1 4-4Z" fill="var(--sheet)" stroke="var(--line-strong)" />
      <path d="M42 1v13a4 4 0 0 0 4 4h13Z" fill={tone} opacity=".3" />
      <g transform="translate(0 -7)" fill="none" stroke={tone} strokeWidth="2.400" strokeLinecap="round" strokeLinejoin="round" opacity=".7">
        {motifs[motif]}
      </g>
      {ext && (
        <>
          <path d="M5 58h54v17a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4Z" fill={tone} />
          <text x="32" y="72.500" textAnchor="middle" fontSize="10.500" fontWeight="700" letterSpacing=".6" fill="#fffdf9">
            {ext}
          </text>
        </>
      )}
    </svg>
  );
}

const cards: Record<string, string> = {
  login: "#47728a",
  "api-key": "#5c7a51",
  "ssh-key": "#4d5866",
  env: "#77654c",
  card: "#a3573f",
  bank: "#3f6a5b",
  wifi: "#56749c",
  codes: "#a17127",
  license: "#7f587a",
  identity: "#8a6343",
  other: "#726a5e",
};

/** A secret is a card in a wallet, in the colour of its kind. */
export function SecretArt({ template, size }: { template: string; size: number }) {
  const Icon = secretIcon(template);
  const color = cards[template] ?? cards.other;
  if (size < 60)
    return (
      <span className="grid shrink-0 place-items-center rounded-md text-[#fffdf9]" style={{ width: size, height: size, background: color, borderRadius: size * 0.28 }}>
        <Icon size={size * 0.56} strokeWidth={2} />
      </span>
    );
  return (
    <div className="relative overflow-hidden text-[#fffdf9] shadow-[0_1px_2px_#00000026]" style={{ width: size * 1.08, height: size * 0.7, borderRadius: size * 0.08, background: color }}>
      <svg viewBox="0 0 108 70" className="absolute inset-0 size-full" aria-hidden="true">
        <path d="M0 48c22-16 40-6 58-2s34-12 50-14v38H0Z" fill="#fff" opacity=".1" />
        <path d="M0 60c26-10 44 2 64 0s30-10 44-8v18H0Z" fill="#fff" opacity=".1" />
      </svg>
      <Icon size={size * 0.2} strokeWidth={2} className="absolute" style={{ left: size * 0.1, top: size * 0.09 }} />
      <div className="absolute flex opacity-80" style={{ left: size * 0.1, bottom: size * 0.1, gap: size * 0.035 }}>
        {[0, 1, 2, 3, 4, 5, 6].map((n) => (
          <span key={n} className="rounded-full bg-current" style={{ width: size * 0.045, height: size * 0.045 }} />
        ))}
      </div>
    </div>
  );
}

function Leaf({ text, size }: { text: string; size: number }) {
  if (size < 60)
    return (
      <svg viewBox="0 0 64 80" width={size * 0.8} height={size} aria-hidden="true">
        <rect x="4" y="1" width="56" height="78" rx="6" fill="var(--sheet)" stroke="var(--line-strong)" strokeWidth="3" />
        <path d="M17 24h30M17 40h30M17 56h18" stroke={tones.sand} strokeWidth="5" strokeLinecap="round" />
      </svg>
    );
  const unit = size * 0.074;
  return (
    <div
      className="overflow-hidden border border-line-strong bg-sheet text-left text-soft shadow-[0_1px_2px_#0000001a]"
      style={{ width: size * 0.84, height: size, fontSize: unit, lineHeight: 1.45, borderRadius: size * 0.05 }}
    >
      <div style={{ height: size * 0.055, background: tones.sand }} />
      <div className="h-full [mask-image:linear-gradient(#000_68%,transparent_90%)]" style={{ padding: `${size * 0.07}px ${size * 0.08}px` }}>
        {sketch(text).map((line, n) => (
          <p
            key={n}
            className={line.kind === "title" ? "font-semibold text-ink" : line.kind === "done" ? "flex text-faint" : "flex"}
            style={{ marginBottom: unit * 0.35, gap: unit * 0.5, fontSize: line.kind === "title" ? unit * 1.15 : undefined }}
          >
            {(line.kind === "done" || line.kind === "todo") && (
              <span
                className="shrink-0 border"
                style={{ width: unit, height: unit, marginTop: unit * 0.22, borderRadius: unit * 0.25, borderColor: tones.sand, background: line.kind === "done" ? tones.sand : undefined }}
              />
            )}
            {line.kind === "point" && <span>•</span>}
            <span className="min-w-0 break-words">{line.text}</span>
          </p>
        ))}
      </div>
    </div>
  );
}

/** The picture that stands for an item, drawn from what it actually is. */
export function ItemArt({ item, size, crop }: { item: Item; size: number; crop?: boolean }) {
  const [broken, setBroken] = useState(false);
  if (item.thumb && !broken) {
    return (
      <div className={crop ? "relative size-full" : "relative inline-flex"}>
        <img
          src={backend.asset("thumb", item)}
          alt=""
          draggable={false}
          onError={() => setBroken(true)}
          className={
            crop
              ? "size-full object-cover"
              : "rounded-[5px] object-contain shadow-[0_0_0_1px_#0000000f,0_1px_3px_#00000029]"
          }
          style={crop ? undefined : { maxWidth: size * 1.12, maxHeight: size }}
        />
        {isVideo(item) && size > 40 && (
          <span className="absolute bottom-1.5 left-1.5 grid size-5 place-items-center rounded-full bg-[#241e19b8] text-[#fffdf9]">
            <Play size={10} fill="currentColor" className="translate-x-[0.5px]" />
          </span>
        )}
      </div>
    );
  }
  if (item.kind === "note") return <Leaf text={item.excerpt} size={size} />;
  if (item.kind === "secret") return <SecretArt template={item.excerpt} size={size} />;
  return <Paper item={item} size={size} />;
}

export function CloudMark({ item }: { item: Item }) {
  if (item.conflict)
    return (
      <span title="Edited in two places" className="text-danger">
        <TriangleAlert size={12} />
      </span>
    );
  if (item.pinned)
    return (
      <span title="Kept on this computer" className="text-faint">
        <Pin size={12} />
      </span>
    );
  if (item.cloud === "cloud-only")
    return (
      <span title="In your Drive, not on this device" className="text-faint">
        <CloudDownload size={13} />
      </span>
    );
  if (item.cloud === "pending")
    return <span title="Waiting to sync" className="mx-[3px] size-[7px] rounded-full bg-sand" />;
  return null;
}
