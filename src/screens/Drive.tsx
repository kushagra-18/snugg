import { useEffect, useState } from "react";

import { type Activity, api, type Google } from "../lib/api";
import { ago, bytes } from "../lib/format";
import { attempt, savePreferences, show, useStore } from "../lib/store";
import { Button, Choice, cx, Sheet, Toggle } from "../ui/controls";
import { ConnectGoogle, GoogleClientForm } from "./Setup";
import { Line } from "./Settings";
import { describeSync } from "./Sidebar";

const intervals: [string, string][] = [
  ["1", "Every minute"],
  ["5", "Every 5 minutes"],
  ["15", "Every 15 minutes"],
  ["60", "Every hour"],
];

function SyncHistory() {
  const sync = useStore((s) => s.sync);
  const [lines, setLines] = useState<Activity[]>([]);
  useEffect(() => void attempt(api.syncActivity()).then((l) => l && setLines(l)), [sync.state, sync.last_synced]);
  return (
    <div className="py-3">
      <h3 className="mb-1 text-sm font-semibold text-soft">Activity</h3>
      {lines.length ? (
        <ul>
          {lines.slice(0, 20).map((line, n) => (
            <li key={n} className="flex gap-3 py-1 text-sm">
              <span className={cx("min-w-0 flex-1", line.problem && "text-danger")}>{line.text}</span>
              <span className="shrink-0 text-soft">{ago(line.at)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-soft">Nothing since you unlocked.</p>
      )}
    </div>
  );
}

/** Two computers and what passes between them. */
const Between = () => (
  <svg viewBox="0 0 400 132" aria-hidden="true" className="block w-full bg-tint/60">
    <path d="M96 78C110 34 140 26 164 32M304 78c-14-44-44-52-68-46" fill="none" stroke="var(--sky)" strokeWidth="2.500" strokeLinecap="round" strokeDasharray="1 8" className="trail" />
    <path d="M168 58a17 17 0 0 1-2-34 25 25 0 0 1 47-7 20 20 0 0 1 21 41Z" fill="var(--raised)" stroke="var(--sky)" strokeWidth="2" />
    <path d="M194 40v-4a6 6 0 0 1 12 0v4" fill="none" stroke="var(--sky)" strokeWidth="2.500" />
    <rect x="190.500" y="39" width="19" height="13" rx="3" fill="var(--sky)" />
    <g>
      <rect x="52" y="66" width="84" height="54" rx="6" fill="var(--bezel)" />
      <rect x="56" y="70" width="76" height="46" rx="3" fill="var(--bg)" />
      <path d="M42 120h104v2a4 4 0 0 1-4 4H46a4 4 0 0 1-4-4Z" fill="var(--line-strong)" />
    </g>
    <g>
      <rect x="260" y="60" width="96" height="58" rx="6" fill="var(--bezel)" />
      <rect x="264" y="64" width="88" height="50" rx="3" fill="var(--bg)" />
      <path d="M300 118h16v6h12v2h-40v-2h12Z" fill="var(--line-strong)" />
    </g>
    {[64, 276].map((x) => (
      <g key={x} transform={`translate(${x} ${x === 64 ? 80 : 76})`}>
        <rect width="18" height="22" rx="2.500" fill="var(--sand)" />
        <rect x="22" y="3" width="24" height="16" rx="2.500" fill="var(--sky)" />
        <rect x="50" width="16" height="22" rx="2.500" fill="var(--clay)" />
      </g>
    ))}
  </svg>
);

/** For people who'd rather sign in with a client of their own. */
function OwnClient({ onSaved }: { onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="py-2.5">
      <Button look="quiet" className="-ml-3" aria-expanded={open} onClick={() => setOpen(!open)}>
        Use my own Google client
      </Button>
      {open && <div className="pt-2"><GoogleClientForm optional onSaved={() => (setOpen(false), onSaved())} /></div>}
    </div>
  );
}

/** Everything about syncing. Opens from the top of the sidebar. */
export function Drive() {
  const { sync, preferences: p } = useStore();
  const [google, setGoogle] = useState<Google | null>(null);
  const load = () => void attempt(api.google()).then((g) => g && setGoogle(g));
  useEffect(load, [sync.state]);
  const close = () => show(null);
  if (!google) return null;

  if (!google.connected)
    return (
      <Sheet title="Google Drive" onClose={close} width={420} bare>
        <div className="min-h-0 overflow-y-auto">
          <Between />
          <div className="px-6 pt-5 pb-3">
            <h2 className="text-xl font-semibold">One vault, all your computers</h2>
            <p className="mt-1 mb-3 text-soft">
              Connect your Drive, then open this vault on any other computer with the same password.
            </p>
            <ConnectGoogle onConnected={() => void attempt(api.setSync(true)).then(load)} />
            {google.configured && <OwnClient onSaved={load} />}
          </div>
        </div>
      </Sheet>
    );

  const account = google.account;
  const on = sync.state !== "off";
  return (
    <Sheet title="Google Drive" onClose={close} width={460}>
      <div className="min-h-0 divide-y divide-line overflow-y-auto px-5 pb-2">
        <Line
          title="Sync this vault"
          text={sync.message ?? (on ? describeSync(sync).text : "Encrypted here, then stored in your Drive.")}
        >
          <Toggle
            aria-label="Sync this vault"
            checked={on}
            onCheckedChange={(enabled) => void attempt(api.setSync(enabled))}
          />
        </Line>
        {on && (
          <>
            <Line title={sync.last_synced ? `Last synced ${ago(sync.last_synced)}` : "Not synced yet"}>
              <Button onClick={() => void savePreferences({ sync_paused: !p.sync_paused })}>{p.sync_paused ? "Resume" : "Pause"}</Button>
              <Button className="-ml-3" disabled={p.sync_paused || sync.state === "syncing"} onClick={() => void api.syncNow()}>
                {sync.state === "error" || sync.state === "offline" || sync.state === "full" ? "Try again" : "Sync now"}
              </Button>
            </Line>
            <Line title="Check for changes" text="While Snugg is open and unlocked.">
              <Choice
                label="Check for changes"
                value={String(p.sync_minutes)}
                onChange={(v) => void savePreferences({ sync_minutes: Number(v) })}
                options={intervals}
              />
            </Line>
            <Line
              title="Add another computer"
              text="Install Snugg there, choose Open an existing vault, then In my Google Drive. Use the same password."
            />
          </>
        )}
        <Line
          title="Google account"
          text={
            account
              ? `${account.email}, ${bytes(account.used)}${account.limit ? ` of ${bytes(account.limit)}` : ""} used`
              : "Connected"
          }
        >
          <Button onClick={() => void attempt(api.disconnectGoogle()).then(load)}>Disconnect</Button>
        </Line>
        {on && <SyncHistory />}
        <OwnClient onSaved={load} />
      </div>
    </Sheet>
  );
}
