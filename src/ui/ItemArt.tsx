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
  sand: "#b79a5e",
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

/** A sheet of paper with a folded corner and its extension on the tab. */
export function Paper({ item, size }: { item: Item; size: number }) {
  const { tone, motif } = sheetFor(item);
  const ext = extension(item.name).slice(0, 4).toUpperCase();
  return (
    <svg viewBox="0 0 64 80" width={size * 0.8} height={size} aria-hidden="true">
      <path
        d="M6 1h36l17 17v57a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4V5a4 4 0 0 1 4-4Z"
        fill="var(--sheet)"
        stroke="var(--line-strong)"
      />
      <path d="M42 1v13a4 4 0 0 0 4 4h13Z" fill="var(--side)" stroke="var(--line-strong)" strokeLinejoin="round" />
      <g fill="none" stroke={tone} strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round" opacity=".6">
        {motifs[motif]}
      </g>
      {ext && (
        <text x="14" y="70" fontSize="9.500" fontWeight="700" letterSpacing=".4" fill={tone}>
          {ext}
        </text>
      )}
    </svg>
  );
}

function Tag({ template, size }: { template: string; size: number }) {
  const Icon = secretIcon(template);
  return (
    <div
      className="relative flex flex-col justify-between rounded-md border border-line-strong bg-tint text-accent"
      style={{ width: size * 0.92, height: size * 0.6, padding: size * 0.09 }}
    >
      <div className="flex items-start justify-between">
        <Icon size={size * 0.17} strokeWidth={1.8} />
        <span
          className="rounded-full border border-line-strong bg-bg"
          style={{ width: size * 0.085, height: size * 0.085 }}
        />
      </div>
      <div className="flex gap-[3px] opacity-55">
        {[0, 1, 2, 3, 4, 5, 6].map((n) => (
          <span key={n} className="rounded-full bg-current" style={{ width: size * 0.04, height: size * 0.04 }} />
        ))}
      </div>
    </div>
  );
}

function Leaf({ text, size }: { text: string; size: number }) {
  return (
    <div
      className="overflow-hidden rounded-sm border border-line-strong bg-sheet text-left text-soft"
      style={{ width: size * 0.8, height: size, padding: size * 0.09 }}
    >
      <p
        className="break-words whitespace-pre-line"
        style={{ fontSize: size * 0.068, lineHeight: 1.5 }}
      >
        {text || " "}
      </p>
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
              : "rounded-[3px] object-contain shadow-[0_0_0_1px_var(--line),0_1px_3px_#0000001f]"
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
  if (item.kind === "secret") return <Tag template={item.excerpt} size={size} />;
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
    return <span title="Waiting to sync" className="mx-[3px] size-[7px] rounded-full bg-accent/60" />;
  return null;
}
