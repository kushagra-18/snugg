import { TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";

import { api, type ItemDetail } from "../lib/api";
import { moment } from "../lib/format";
import { attempt, refresh } from "../lib/store";
import { Button, cx, Sheet } from "../ui/controls";

/** A version's text, with the lines the other side doesn't have marked. */
function Text({ body, other }: { body: string; other: string }) {
  const theirs = new Set(other.split("\n"));
  return (
    <div className="selectable h-64 overflow-y-auto rounded-md border border-line bg-sheet py-2 leading-[1.6] break-words whitespace-pre-wrap">
      {body.split("\n").map((line, n) => (
        <div key={n} className={cx("min-h-[1.6em] px-3", !theirs.has(line) && line.trim() && "bg-tint")}>
          {line}
        </div>
      ))}
    </div>
  );
}

const Side = ({ title, at, children, onKeep, busy }: { title: string; at: number; children: ReactNode; onKeep: () => void; busy: boolean }) => (
  <div className="flex min-w-0 flex-1 flex-col">
    <p className="font-medium">{title}</p>
    <p className="mb-2 text-sm text-soft">{moment(at)}</p>
    {children}
    <Button className="mt-3" disabled={busy} onClick={onKeep}>Keep this one</Button>
  </div>
);

function Chooser({ item, onClose }: { item: ItemDetail; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const other = item.conflicts[0];
  if (!other) return null;
  const settle = async (how: "mine" | "theirs" | "both") => {
    setBusy(true);
    const done = await attempt(api.settle(item.id, other.version, how).then(() => true));
    setBusy(false);
    if (!done) return;
    if (item.conflicts.length === 1) onClose();
    await refresh();
  };
  const now = item.versions.find((v) => v.current)?.at ?? item.modified_at;
  const note = item.kind === "note";
  const fields = (
    <div className="flex-1 rounded-md border border-line bg-sheet px-3 py-2 text-soft">
      {other.differs.length ? `Different: ${other.differs.join(", ")}` : "The fields are the same, but other details differ."}
    </div>
  );
  return (
    <Sheet
      title={`“${item.name}” was edited in two places`}
      description="Both are safe. The one you don't pick stays under Earlier versions."
      onClose={onClose}
      width={note ? 720 : 480}
    >
      <div className="flex gap-4 px-5 pt-3">
        <Side title="Shown now" at={now} busy={busy} onKeep={() => void settle("mine")}>
          {note ? <Text body={item.body ?? ""} other={other.body ?? ""} /> : fields}
        </Side>
        <Side title="The other one" at={other.at} busy={busy} onKeep={() => void settle("theirs")}>
          {note ? <Text body={other.body ?? ""} other={item.body ?? ""} /> : fields}
        </Side>
      </div>
      <footer className="flex justify-end px-5 py-4">
        <Button look="primary" disabled={busy} onClick={() => void settle("both")}>Keep both as separate items</Button>
      </footer>
    </Sheet>
  );
}

export function ConflictNotice({ item, className }: { item: ItemDetail; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!item.conflicts.length) return null;
  return (
    <div role="alert" className={cx("flex items-center gap-2 rounded-md bg-danger/10 py-1.5 pr-1.5 pl-3", className)}>
      <TriangleAlert size={14} className="shrink-0 text-danger" />
      <span className="flex-1">Edited in two places</span>
      <Button onClick={() => setOpen(true)}>Compare</Button>
      {open && <Chooser item={item} onClose={() => setOpen(false)} />}
    </div>
  );
}
