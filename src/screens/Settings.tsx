import { Info, RefreshCw, Shield, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { Mascot } from "../brand/Mascot";
import { Wordmark } from "../brand/Wordmark";
import { api, backend, failure, type Google, type Progress } from "../lib/api";
import { bytes, count } from "../lib/format";
import { attempt, forget, refresh, savePreferences, show, toast, useStore } from "../lib/store";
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

function General() {
  const { preferences: p, overview } = useStore();
  const [name, setName] = useState(overview?.name ?? "");
  const [backing, setBacking] = useState<Progress | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => backend.on("backing-up", setBacking), []);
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
      <Line
        title="Back up"
        text={
          busy && backing?.total
            ? `Copying ${backing.done + 1} of ${backing.total}`
            : "An encrypted copy of the whole vault, in any folder you like."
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
      <Line title="Clear copied secrets after">
        <Choice
          label="Clear copied secrets after"
          value={String(p.clear_clipboard_seconds)}
          onChange={(v) => void savePreferences({ clear_clipboard_seconds: Number(v) })}
          options={seconds}
        />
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
          const { vaults } = await api.launch();
          forget();
          useStore.setState({ vaults, vaultId: vaults[0]?.id ?? null, phase: vaults.length ? "locked" : "welcome" });
        }}
      />
    </Sheet>
  );
}

function Sync() {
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
      <Line title="Keep every file on this computer" text="Turn off to download files only when you open them.">
        <Toggle
          aria-label="Keep every file on this computer"
          checked={p.keep_everything}
          onCheckedChange={(keep_everything) => void savePreferences({ keep_everything })}
        />
      </Line>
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

const About = () => (
  <div className="grid h-full place-items-center pb-6 text-center">
    <div>
      <Mascot size={120} className="mx-auto" />
      <Wordmark height={26} className="mx-auto mt-4" />
      <p className="mt-2 text-soft">Your little safe. Everywhere.</p>
      <p className="mt-4 text-sm text-soft">Version {useStore.getState().version}</p>
      <p className="mt-1 max-w-64 text-sm text-soft">
        Free software under the GPL. No account, no tracking, and no server of ours to trust.
      </p>
    </div>
  </div>
);

const tabs = [
  ["general", "General", SlidersHorizontal, General],
  ["security", "Security", Shield, Security],
  ["sync", "Sync", RefreshCw, Sync],
  ["about", "About", Info, About],
] as const;

export function Settings({ tab }: { tab: string }) {
  const Panel = tabs.find(([id]) => id === tab)?.[3] ?? General;
  return (
    <Sheet title="Settings" onClose={() => show(null)} width={620} bare>
      <div className="flex h-[430px]">
        <div role="tablist" aria-orientation="vertical" className="w-40 shrink-0 space-y-px bg-side p-2.5">
          <p className="px-2 pt-1 pb-2 text-lg font-semibold">Settings</p>
          {tabs.map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === tab}
              onClick={() => show({ type: "settings", tab: id })}
              className={cx(
                "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left",
                id === tab ? "bg-ink/10 font-medium" : "hover:bg-hover",
              )}
            >
              <Icon size={15} className={id === tab ? "text-accent" : "text-soft"} />
              {label}
            </button>
          ))}
        </div>
        <div role="tabpanel" className="flex min-w-0 flex-1 flex-col">
          <div className={cx("min-h-0 flex-1 overflow-y-auto px-6 pt-3", tab !== "about" && "divide-y divide-line")}>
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
