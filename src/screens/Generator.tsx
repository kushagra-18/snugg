import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../lib/api";
import { attempt } from "../lib/store";
import { Button, IconButton, Toggle } from "../ui/controls";

/** Makes a password in the core, from the system's random source. */
export function Generator({ onUse }: { onUse: (password: string) => void }) {
  const [length, setLength] = useState(20);
  const [symbols, setSymbols] = useState(true);
  const [made, setMade] = useState("");
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    void attempt(api.generatePassword(length, symbols)).then((p) => current && p && setMade(p));
    return () => void (current = false);
  }, [length, symbols, round]);
  return (
    <div className="fade mt-1.5 rounded-md border border-line bg-side px-3 py-2.5">
      <div className="flex items-center gap-1">
        <output aria-label="New password" className="selectable min-w-0 flex-1 font-mono break-all">{made}</output>
        <IconButton label="Another one" onClick={() => setRound(round + 1)}><RefreshCw size={13} /></IconButton>
      </div>
      <div className="mt-2 flex items-center gap-3 text-sm text-soft">
        <label className="flex min-w-0 flex-1 items-center gap-2">
          <span className="w-[78px] shrink-0 tabular-nums">{length} characters</span>
          <input type="range" min={8} max={64} value={length} aria-label="Length" onChange={(e) => setLength(Number(e.target.value))} className="w-0 min-w-0 flex-1 accent-[var(--accent)]" />
        </label>
        <label className="flex items-center gap-1.5">
          Symbols <Toggle aria-label="Symbols" checked={symbols} onCheckedChange={setSymbols} />
        </label>
        <Button disabled={!made} onClick={() => onUse(made)}>Use</Button>
      </div>
    </div>
  );
}
