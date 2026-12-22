import { ArrowUpRight, Cloud as CloudIcon, HardDrive, Info, Shield, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { Wordmark } from "../brand/Wordmark";
import { type Activity, api, backend, type Checkup, failure, type Google, type Progress, type Storage } from "../lib/api";
import { ago, bytes, count } from "../lib/format";
import { attempt, forget, freeUp, places, refresh, run, savePreferences, setLayout, show, start, toast, useStore } from "../lib/store";
import { Button, Choice, cx, Input, Labelled, PasswordInput, Sheet, Toggle } from "../ui/controls";
import { ConnectGoogle, GoogleClientForm, NewPassword, Problem, RecoveryKeyStep } from "./Setup";
import { describeSync } from "./Sidebar";

const Line = ({ title, text, children }: { title: string; text?: ReactNode; children?: ReactNode }) => (
  <div className="flex min-h-12 items-center gap-5 py-2.5">
    <div className="min-w-0 flex-1">
      <p>{title}</p>
      {text && <p className="mt-px text-sm text-soft">{text}</p>}
    </div>
    {children}
  </div>
);

const minutes: [string, string][] = [
  ["1", "1 minute"],
  ["5", "5 minutes"],
  ["15", "15 minutes"],
  ["60", "1 hour"],
  ["0", "Never"],
];
const seconds: [string, string][] = [
  ["15", "15 seconds"],
  ["30", "30 seconds"],
  ["90", "90 seconds"],
  ["0", "Never"],
];

const accents = [
  ["caramel", "Caramel", "#a5805c"],
  ["sage", "Sage", "#748f6d"],
  ["slate", "Slate", "#6f879b"],
  ["plum", "Plum", "#98728e"],
] as const;

function General() {
  const { preferences: p, overview, layout } = useStore();
  const [name, setName] = useState(overview?.name ?? "");
  const rename = () => {
    if (name.trim() && name !== overview?.name) void attempt(api.renameVault(name).then(refresh));
    else setName(overview?.name ?? "");
  };
  return (
    <>
      <Line title="Vault name">
        <Input
          value={name}
          aria-label="Vault name"
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className="h-7! w-44!"
        />
      </Line>
      <Line title="Appearance">
        <Choice
          label="Appearance"
          value={p.theme}
          onChange={(theme) => void savePreferences({ theme })}
          options={[["system", "Match system"], ["light", "Light"], ["dark", "Dark"]]}
        />
      </Line>
      <Line title="Accent">
        <div role="radiogroup" aria-label="Accent" className="flex gap-2">
          {accents.map(([id, label, color]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={p.accent === id}
              aria-label={label}
              title={label}
              onClick={() => void savePreferences({ accent: id })}
              className={cx("size-5 rounded-full", p.accent === id && "shadow-[0_0_0_2px_var(--bg),0_0_0_4px_var(--accent)]")}
              style={{ background: color }}
            />
          ))}
        </div>
      </Line>
      <Line title="After unlocking, show">
        <Choice
          label="After unlocking, show"
          value={p.start_place}
          onChange={(start_place) => void savePreferences({ start_place })}
          options={Object.entries(places).filter(([id]) => id !== "trash")}
        />
      </Line>
      <Line title="Show things as">
        <Choice
          label="Show things as"
          value={layout}
          onChange={setLayout}
          options={[["grid", "Grid"], ["list", "List"]]}
        />
      </Line>
    </>
  );
}

function StoragePanel() {
  const { sync, revision, preferences: p } = useStore();
  const [storage, setStorage] = useState<Storage | null>(null);
  const [backing, setBacking] = useState<Progress | null>(null);
  const [checking, setChecking] = useState<[number, number] | null>(null);
  const [result, setResult] = useState<Checkup | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => backend.on("backing-up", setBacking), []);
  useEffect(() => backend.on("checking", setChecking), []);
  useEffect(() => void attempt(api.storage()).then((s) => s && setStorage(s)), [revision]);
  const syncing = sync.state !== "off";
  if (!storage) return null;
  return (
    <>
      <Line
        title="On this computer"
        text={`${count(storage.files, "encrypted file")}, ${bytes(storage.bytes)}${storage.elsewhere ? `. ${count(storage.elsewhere, "more is", "more are")} only in your Drive` : ""}`}
      >
        <Button onClick={() => void attempt(api.showVaultFolder())}>Show folder</Button>
      </Line>
      {syncing && (
        <>
          <Line title="Keep every file on this computer" text="Turn off to download files only when you open them.">
            <Toggle
              aria-label="Keep every file on this computer"
              checked={p.keep_everything}
              onCheckedChange={(keep_everything) => void savePreferences({ keep_everything })}
            />
          </Line>
          {!p.keep_everything && (
            <Line title="Free up space" text="Removes downloads your Drive already has. Files you always keep here stay.">
              <Button onClick={() => void freeUp(null)}>Free up</Button>
            </Line>
          )}
        </>
      )}
      <Line
        title="Back up"
        text={
          busy && backing?.total
            ? `Copying ${backing.done + 1} of ${backing.total}`
            : "An encrypted copy of the whole vault. Syncing isn't a backup: deletions sync too."
        }
      >
        <Button
          busy={busy}
          onClick={async () => {
            setBusy(true);
            const absent = await attempt(api.backUp());
            setBusy(false);
            setBacking(null);
            if (absent === 0) toast("Backup finished");
            else if (absent)
              toast(`Backed up, except ${count(absent, "file")} that ${absent === 1 ? "is" : "are"} only in your Drive`, { bad: true });
          }}
        >
          Choose folder…
        </Button>
      </Line>
      <Line
        title="Check everything"
        text={
          checking && busy
            ? `Checking ${checking[0] + 1} of ${checking[1]}`
            : result
              ? result.damaged.length
                ? `Damaged: ${result.damaged.join(", ")}`
                : `${count(result.checked, "file")} checked, all intact.${result.elsewhere ? ` ${count(result.elsewhere, "file")} in your Drive ${result.elsewhere === 1 ? "wasn't" : "weren't"} checked.` : ""}`
              : "Opens each file to make sure it's undamaged."
        }
      >
        <Button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const found = await attempt(api.check());
            setBusy(false);
            setChecking(null);
            if (found) setResult(found);
          }}
        >
          Check
        </Button>
      </Line>
      <p className="py-3 text-sm text-soft">
        To restore a backup, choose “Add a vault” from the vault menu, then “Open an existing vault”.
      </p>
    </>
  );
}

type Task = "password" | "recovery" | "remove" | null;

function Security() {
  const { preferences: p, vaultId, platform } = useStore();
  const [device, setDevice] = useState({ available: false, enabled: false });
  const [task, setTask] = useState<Task>(null);
  useEffect(() => void (vaultId && api.deviceUnlock(vaultId).then(setDevice)), [vaultId]);
  return (
    <>
      <Line title="Lock when idle for">
        <Choice
          label="Lock when idle for"
          value={String(p.auto_lock_minutes)}
          onChange={(v) => void savePreferences({ auto_lock_minutes: Number(v) })}
          options={minutes}
        />
      </Line>
      <Line title="Clear copied secrets after" text="Clipboard managers may keep their own copy.">
        <Choice
          label="Clear copied secrets after"
          value={String(p.clear_clipboard_seconds)}
          onChange={(v) => void savePreferences({ clear_clipboard_seconds: Number(v) })}
          options={seconds}
        />
      </Line>
      <Line title="Lock when the computer sleeps">
        <Toggle aria-label="Lock when the computer sleeps" checked={p.lock_on_sleep} onCheckedChange={(lock_on_sleep) => void savePreferences({ lock_on_sleep })} />
      </Line>
      {platform === "macos" && (
        <Line title="Lock with the screen">
          <Toggle aria-label="Lock with the screen" checked={p.lock_with_screen} onCheckedChange={(lock_with_screen) => void savePreferences({ lock_with_screen })} />
        </Line>
      )}
      <Line title="Lock when I switch to another app">
        <Toggle aria-label="Lock when I switch to another app" checked={p.lock_on_blur} onCheckedChange={(lock_on_blur) => void savePreferences({ lock_on_blur })} />
      </Line>
      {platform === "macos" && (
        <Line
          title="Unlock with Touch ID"
          text={device.available ? "Keeps this vault's key in your Mac's keychain." : "Touch ID isn't available right now."}
        >
          <Toggle
            aria-label="Unlock with Touch ID"
            checked={device.enabled}
            disabled={!device.available}
            onCheckedChange={async (enabled) => {
              if (await attempt(api.setDeviceUnlock(enabled).then(() => true)))
                setDevice({ ...device, enabled });
            }}
          />
        </Line>
      )}
      <Line title="Password">
        <Button onClick={() => setTask("password")}>Change…</Button>
      </Line>
      <Line title="Recovery key" text="Making a new one retires the old one.">
        <Button onClick={() => setTask("recovery")}>Replace…</Button>
      </Line>
      <Line title="Remove from this computer" text="Backups and copies in your Drive aren't touched.">
        <Button className="text-danger" onClick={() => setTask("remove")}>Remove…</Button>
      </Line>
      {task === "password" && <ChangePassword onClose={() => setTask(null)} />}
      {task === "recovery" && <ReplaceRecovery onClose={() => setTask(null)} />}
      {task === "remove" && <RemoveVault onClose={() => setTask(null)} />}
    </>
  );
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState("");
  return (
    <Sheet title="Change password" onClose={onClose} width={360}>
      <div className="space-y-4 px-5 pt-3 pb-5">
        <Labelled label="Current password">
          <PasswordInput autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Labelled>
        <NewPassword
          action="Change password"
          onSubmit={async (next) => {
            await api.changePassword(current, next);
            onClose();
            toast("Password changed");
          }}
        />
      </div>
    </Sheet>
  );
}

function PasswordGate({ action, danger, onSubmit }: { action: string; danger?: boolean; onSubmit: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="px-5 pt-3 pb-5"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setProblem("");
        onSubmit(password).catch((error) => {
          setProblem(failure(error).message);
          setBusy(false);
        });
      }}
    >
      <Labelled label="Password">
        <PasswordInput autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
      </Labelled>
      <Problem>{problem}</Problem>
      <Button type="submit" look={danger ? "danger" : "primary"} large busy={busy} disabled={!password} className="mt-4 w-full">
        {action}
      </Button>
    </form>
  );
}

function ReplaceRecovery({ onClose }: { onClose: () => void }) {
  const [key, setKey] = useState("");
  if (key)
    return (
      <Sheet title="Your new recovery key" onClose={onClose} width={460} bare>
        <div className="p-6">
          <RecoveryKeyStep value={key} onDone={() => (onClose(), toast("Recovery key replaced"))} />
        </div>
      </Sheet>
    );
  return (
    <Sheet title="Replace recovery key" description="The key you have now stops working straight away." onClose={onClose} width={360}>
      <PasswordGate action="Make a new key" onSubmit={async (password) => setKey(await api.newRecoveryKey(password))} />
    </Sheet>
  );
}

function RemoveVault({ onClose }: { onClose: () => void }) {
  const { sync, vaultId } = useStore();
  return (
    <Sheet
      title="Remove this vault?"
      description={
        sync.state === "off"
          ? "This is the only copy unless you've made a backup. Without one, everything in it is gone for good."
          : "The copy in your Drive stays, along with anything that has finished syncing."
      }
      onClose={onClose}
      width={360}
    >
      <PasswordGate
        danger
        action="Remove from this computer"
        onSubmit={async (password) => {
          await api.removeVault(vaultId!, password);
          forget();
          await start();
        }}
      />
    </Sheet>
  );
}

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

function Cloud() {
  const { sync, preferences: p } = useStore();
  const [google, setGoogle] = useState<Google | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const load = () => void attempt(api.google()).then((g) => g && setGoogle(g));
  useEffect(load, [sync.state]);
  if (!google) return null;
  if (!google.connected)
    return (
      <div className="py-3">
        <p className="mb-1 font-medium">Keep this vault in your Google Drive</p>
        <ConnectGoogle
          onConnected={() => void attempt(api.setSync(true)).then(load)}
        />
      </div>
    );
  const account = google.account;
  const on = sync.state !== "off";
  return (
    <>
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
          <Line title="Check for changes" text="While Snugg is open and unlocked.">
            <Choice
              label="Check for changes"
              value={String(p.sync_minutes)}
              onChange={(v) => void savePreferences({ sync_minutes: Number(v) })}
              options={intervals}
            />
          </Line>
          <Line title={sync.last_synced ? `Last synced ${ago(sync.last_synced)}` : "Not synced yet"}>
            <Button onClick={() => void savePreferences({ sync_paused: !p.sync_paused })}>{p.sync_paused ? "Resume" : "Pause"}</Button>
            <Button className="-ml-3" disabled={p.sync_paused || sync.state === "syncing"} onClick={() => void api.syncNow()}>
              {sync.state === "error" || sync.state === "offline" || sync.state === "full" ? "Try again" : "Sync now"}
            </Button>
          </Line>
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
      <div className="py-2.5">
        <Button look="quiet" className="-ml-3" onClick={() => setAdvanced(!advanced)}>
          Use my own Google client
        </Button>
        {advanced && (
          <div className="pt-2">
            <GoogleClientForm onSaved={() => (setAdvanced(false), load())} />
          </div>
        )}
      </div>
    </>
  );
}

const Out = ({ to, children }: { to: string; children: ReactNode }) => (
  <button type="button" onClick={() => void attempt(api.openLink(to))} className="flex h-7 items-center gap-1.5 rounded-md px-2 text-soft hover:bg-hover hover:text-ink">
    {children} <ArrowUpRight size={12} className="text-faint" />
  </button>
);

function About() {
  const { version, repository, updates } = useStore();
  const [looking, setLooking] = useState(false);
  return (
    <div className="grid h-full place-items-center pb-2 text-center">
      <div>
        <Wordmark height={26} className="mx-auto" />
        <p className="mt-3 text-sm text-soft">Version {version}</p>
        <p className="mx-auto mt-1 max-w-72 text-sm text-soft">
          Free software under the GPL. No account, no tracking, and no server of ours to trust. Nobody
          independent has audited it yet.
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <Button onClick={() => (show(null), run("tour"))}>Show the tour</Button>
          {updates && (
            <Button
              busy={looking}
              onClick={async () => {
                setLooking(true);
                const found = await attempt(api.update());
                setLooking(false);
                if (found === false) toast("You have the newest version");
              }}
            >
              Check for updates
            </Button>
          )}
        </div>
        <div className="mx-auto mt-4 flex max-w-80 flex-wrap justify-center">
          <Out to="https://snugg.site/help">Help</Out>
          <Out to="https://snugg.site/privacy">Privacy</Out>
          <Out to="https://snugg.site/terms">Terms</Out>
          {repository && (
            <>
              <Out to={repository}>Source code</Out>
              <Out to={`${repository}/graphs/contributors`}>Contributors</Out>
              <Out to={`${repository}/blob/main/LICENSE`}>License</Out>
              <Out to={`${repository}/blob/main/docs/THREAT_MODEL.md`}>Security design</Out>
              <Out to="https://snugg.site/security#report">Report a vulnerability</Out>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const tabs = [
  ["general", "General", SlidersHorizontal, General, "text-accent"],
  ["security", "Security", Shield, Security, "text-moss"],
  ["storage", "Storage", HardDrive, StoragePanel, "text-sand"],
  ["cloud", "Cloud", CloudIcon, Cloud, "text-sky"],
  ["about", "About", Info, About, "text-plum"],
] as const;

export function Settings({ tab }: { tab: string }) {
  const Panel = tabs.find(([id]) => id === tab)?.[3] ?? General;
  return (
    <Sheet title="Settings" onClose={() => show(null)} width={680} bare>
      <div className="flex h-[min(520px,calc(100vh-32px))]">
        <div role="tablist" aria-orientation="vertical" className="w-44 shrink-0 space-y-0.5 bg-side p-2.5 max-sm:w-[54px]">
          <p className="px-2 pt-1.5 pb-2.5 font-display text-lg font-semibold max-sm:invisible">Settings</p>
          {tabs.map(([id, label, Icon, , tone]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === tab}
              onClick={() => show({ type: "settings", tab: id })}
              className={cx(
                "flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left",
                id === tab ? "bg-raised font-medium shadow-[0_1px_2px_#00000014,0_0_0_1px_var(--line)]" : "hover:bg-hover",
              )}
            >
              <Icon size={16} className={cx("shrink-0", tone)} />
              <span className="max-sm:sr-only">{label}</span>
            </button>
          ))}
        </div>
        <div role="tabpanel" className="flex min-w-0 flex-1 flex-col">
          <h2 className="px-6 pt-4 pb-1 text-xl font-semibold max-sm:px-4">{tabs.find(([id]) => id === tab)?.[1]}</h2>
          <div className={cx("min-h-0 flex-1 overflow-y-auto px-6 max-sm:px-4", tab !== "about" && "divide-y divide-line")}>
            <Panel />
          </div>
          <footer className="flex justify-end px-5 py-3">
            <Button onClick={() => show(null)}>Done</Button>
          </footer>
        </div>
      </div>
    </Sheet>
  );
}
