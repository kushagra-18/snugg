import { ArrowLeft, Check, Copy, Download, HardDrive, KeyRound } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { DriveLogo } from "../brand/DriveLogo";
import { Nib } from "../brand/Nib";
import { Scene } from "../brand/Scene";
import { Wordmark } from "../brand/Wordmark";
import { api, backend, type Credential, failure, type FoundVault, type Progress } from "../lib/api";
import { day } from "../lib/format";
import { enter, useStore, run } from "../lib/store";
import { Button, cx, IconButton, Input, Labelled, PasswordInput } from "../ui/controls";

/** A calm page with one column, used before a vault is open. */
export function Page({
  children,
  onBack,
  width = 340,
  top,
}: {
  /** Sits on the card's upper edge. */
  top?: ReactNode;
  children: ReactNode;
  onBack?: () => void;
  width?: number;
}) {
  return (
    <main className="relative h-full overflow-y-auto">
      <Scene />
      <div data-tauri-drag-region className="absolute inset-x-0 top-0 h-12" />
      {onBack && (
        <IconButton label="Back" onClick={onBack} className="absolute! top-14 left-5 z-10 bg-bg/70 hover:bg-bg!">
          <ArrowLeft size={16} />
        </IconButton>
      )}
      <div className="relative grid min-h-full place-items-center px-6 py-14">
        <div className="appear w-full" style={{ maxWidth: width + 64 }}>
          {top && <div className="relative z-10 -mb-[13px] flex justify-center">{top}</div>}
          <div className="rounded-xl bg-bg px-8 py-7 shadow-lift">{children}</div>
        </div>
      </div>
    </main>
  );
}

const Heading = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="mb-6">
    <h1 className="text-xl font-semibold tracking-[-0.01em]">{title}</h1>
    {children && <p className="mt-1.5 text-soft">{children}</p>}
  </div>
);

export const Problem = ({ children }: { children: ReactNode }) =>
  children ? (
    <p role="alert" className="mt-3 text-danger">
      {children}
    </p>
  ) : null;

// ---------------------------------------------------------------- password

export function NewPassword({
  action,
  onSubmit,
}: {
  action: string;
  onSubmit: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [strength, setStrength] = useState({ score: 0, hint: "" });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    void api.passwordStrength(password).then((s) => current && setStrength(s));
    return () => void (current = false);
  }, [password]);

  const strong = strength.score >= 3;
  const submit = async () => {
    if (!strong) return setProblem("That one's a little easy to guess. Make it longer.");
    if (password !== again) return setProblem("The two passwords don't match.");
    setProblem("");
    setBusy(true);
    try {
      await onSubmit(password);
    } catch (error) {
      setProblem(failure(error).message);
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Labelled label="Password">
        <PasswordInput autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        <span className="mt-2 flex gap-1" aria-hidden="true">
          {[1, 2, 3, 4].map((n) => (
            <span
              key={n}
              className={cx(
                "h-[3px] flex-1 rounded-full transition-colors duration-200",
                password && strength.score >= n ? (strong ? "bg-sage" : "bg-accent") : "bg-line",
              )}
            />
          ))}
        </span>
        <span className="mt-1.5 block min-h-4 text-sm text-soft">
          {password && (strong ? "Good and strong." : strength.hint)}
        </span>
      </Labelled>
      <Labelled label="Once more">
        <PasswordInput value={again} onChange={(e) => setAgain(e.target.value)} />
      </Labelled>
      <Problem>{problem}</Problem>
      <Button type="submit" look="primary" large busy={busy} disabled={!password || !again} className="w-full">
        {action}
      </Button>
    </form>
  );
}

// ------------------------------------------------------------ recovery key

/** Shows the key, then asks for one group back to be sure it was kept. */
export function RecoveryKeyStep({ value, onDone }: { value: string; onDone: () => void }) {
  const groups = value.split("-");
  const [asked] = useState(() => 1 + (crypto.getRandomValues(new Uint8Array(1))[0]! % 9));
  const [checking, setChecking] = useState(false);
  const [typed, setTyped] = useState("");
  const [wrong, setWrong] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState("");

  const save = async () => {
    setProblem("");
    try {
      await api.saveRecoveryKey(value);
      setSaved(true);
    } catch (error) {
      const { code, message } = failure(error);
      if (code !== "cancelled") setProblem(message);
    }
  };

  if (checking) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (typed.trim().toUpperCase() === groups[asked]) onDone();
          else setWrong(true);
        }}
      >
        <Heading title="Just checking">
          Find your saved key and type group {asked + 1} of {groups.length}.
        </Heading>
        <Input
          autoFocus
          value={typed}
          maxLength={5}
          aria-label={`Group ${asked + 1}`}
          onChange={(e) => {
            setTyped(e.target.value);
            setWrong(false);
          }}
          className="h-11! text-center font-mono text-lg tracking-[0.25em] uppercase"
        />
        <Problem>{wrong && "That isn't it. Count the groups from the top left."}</Problem>
        <div className="mt-5 flex gap-2">
          <Button large onClick={() => setChecking(false)}>
            Show it again
          </Button>
          <Button type="submit" look="primary" large disabled={typed.trim().length < 4} className="flex-1">
            Finish
          </Button>
        </div>
      </form>
    );
  }
  return (
    <>
      <Heading title="Keep this somewhere safe">
        This recovery key opens your vault if you forget the password. Write it down, or store it
        away from this computer.
      </Heading>
      <ol className="selectable grid grid-cols-4 gap-x-3 gap-y-3 rounded-lg border border-line-strong bg-raised px-5 py-4 font-mono text-[14px]">
        {groups.map((group, n) => (
          <li key={n} className="flex items-baseline gap-1.5">
            <span className="w-3 text-right text-[9px] text-faint select-none">{n + 1}</span>
            {group}
          </li>
        ))}
      </ol>
      <p className="mt-4 text-soft">
        {saved
          ? "Saved as a plain text file that anyone can read. Print it or move it to a USB stick, then delete it from this computer."
          : "If you lose both the password and this key, nobody can open the vault again. Not even us."}
      </p>
      <Problem>{problem}</Problem>
      <div className="mt-5 flex gap-2">
        <Button
          large
          onClick={() => void api.copyText(value).then(() => setCopied(true))}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button large onClick={() => void save()}>
          {saved ? <Check size={14} /> : <Download size={14} />}
          {saved ? "Downloaded" : "Download"}
        </Button>
        <Button look="primary" large className="flex-1" onClick={() => setChecking(true)}>
          I've saved it
        </Button>
      </div>
    </>
  );
}

// -------------------------------------------------------------- connecting

export function ConnectGoogle({ onConnected }: { onConnected: () => void }) {
  const [state, setState] = useState<"checking" | "ready" | "waiting" | "unconfigured">("checking");
  const [problem, setProblem] = useState("");
  const done = useRef(onConnected);
  done.current = onConnected;

  const check = () =>
    api.google().then((google) => {
      if (google.connected) done.current();
      else setState(google.configured ? "ready" : "unconfigured");
    });
  useEffect(() => {
    void check();
    return () => void api.cancelGoogle();
  }, []);

  if (state === "checking") return null;
  if (state === "unconfigured") return <GoogleClientForm onSaved={check} />;
  return (
    <>
      <p className="mb-4 text-soft">
        Your browser will open so you can sign in. Snugg can only see files it creates, and
        everything is encrypted before it leaves this computer.{" "}
        <button type="button" className="font-medium text-accent hover:text-ink" onClick={() => void api.openLink("https://snugg.site/privacy#google")}>
          Privacy policy
        </button>
      </p>
      <div className="flex gap-2">
        <Button
          look="primary"
          large
          busy={state === "waiting"}
          className="flex-1"
          onClick={async () => {
            setProblem("");
            setState("waiting");
            try {
              await api.connectGoogle();
              done.current();
            } catch (error) {
              setProblem(failure(error).message);
              setState("ready");
            }
          }}
        >
          Connect Google Drive
        </Button>
        {state === "waiting" && (
          <Button large onClick={() => void api.cancelGoogle()}>
            Cancel
          </Button>
        )}
      </div>
      <Problem>{problem}</Problem>
    </>
  );
}

export function GoogleClientForm({ onSaved, optional = false }: { onSaved: () => void; optional?: boolean }) {
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [problem, setProblem] = useState("");
  useEffect(() => void api.googleClientId().then(setId), []);
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        api.setGoogleClient(id, secret).then(onSaved, (error) => setProblem(failure(error).message));
      }}
    >
      <p className="text-soft">
        {optional ? "Snugg already has one, so most people can skip this." : "This build doesn't include a Google client, so it needs yours."}{" "}
        The guide in docs/GOOGLE_DRIVE_SETUP.md takes about ten minutes.
      </p>
      <Labelled label="Client ID">
        <Input value={id} onChange={(e) => setId(e.target.value)} className="font-mono text-sm" />
      </Labelled>
      <Labelled label="Client secret, if Google gave you one">
        <PasswordInput value={secret} onChange={(e) => setSecret(e.target.value)} />
      </Labelled>
      <Problem>{problem}</Problem>
      <Button type="submit" disabled={!id.trim()}>
        Save
      </Button>
    </form>
  );
}

// ------------------------------------------------------------------ create

function Option({
  icon,
  title,
  text,
  checked,
  onChoose,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  checked: boolean;
  onChoose: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onChoose}
      className={cx(
        "flex w-full items-start gap-3 rounded-lg border px-3.5 py-3 text-left transition-colors duration-100",
        checked ? "border-accent bg-tint/60" : "border-line-strong bg-raised hover:bg-hover",
      )}
    >
      <span className={cx("mt-px", checked ? "text-accent" : "text-faint")}>{icon}</span>
      <span className="flex-1">
        <span className="block font-medium">{title}</span>
        <span className="block text-soft">{text}</span>
      </span>
    </button>
  );
}

function Create({ onBack }: { onBack: () => void }) {
  const [step, setStep] = useState<"name" | "connect" | "password" | "recovery" | "device">("name");
  const [name, setName] = useState("Home");
  const [drive, setDrive] = useState(true);
  const [recovery, setRecovery] = useState("");
  const vaultId = useRef("");

  const finish = () => enter(vaultId.current);
  const offerDevice = async () => {
    const { available } = await api.deviceUnlock(vaultId.current);
    if (available) setStep("device");
    else await finish();
  };

  if (step === "name")
    return (
      <Page onBack={onBack}>
        <Heading title="Create a vault" />
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            setStep(drive ? "connect" : "password");
          }}
        >
          <Labelled label="Name">
            <Input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </Labelled>
          <div role="radiogroup" aria-label="Where to keep it" className="space-y-2">
            <span className="mb-1 block text-sm font-medium text-soft">Where to keep it</span>
            <Option
              icon={<DriveLogo size={17} />}
              title="Here and in my Google Drive"
              text="Open it on your other computers too."
              checked={drive}
              onChoose={() => setDrive(true)}
            />
            <Option
              icon={<HardDrive size={17} />}
              title="Only on this computer"
              text="Works entirely offline. You can add syncing later."
              checked={!drive}
              onChoose={() => setDrive(false)}
            />
          </div>
          <Button type="submit" look="primary" large disabled={!name.trim()} className="w-full">
            Continue
          </Button>
        </form>
      </Page>
    );
  if (step === "connect")
    return (
      <Page onBack={() => setStep("name")}>
        <Heading title="Connect your Drive" />
        <ConnectGoogle onConnected={() => setStep("password")} />
      </Page>
    );
  if (step === "password")
    return (
      <Page onBack={() => setStep("name")}>
        <Heading title="Choose a password">
          You'll type this to open {name.trim()}. A handful of unrelated words works well.
        </Heading>
        <NewPassword
          action="Create vault"
          onSubmit={async (password) => {
            const key = await api.createVault(name, password, drive);
            vaultId.current = (await api.launch()).open ?? "";
            setRecovery(key);
            setStep("recovery");
          }}
        />
      </Page>
    );
  if (step === "recovery")
    return (
      <Page width={420}>
        <RecoveryKeyStep value={recovery} onDone={() => (setRecovery(""), void offerDevice())} />
      </Page>
    );
  return (
    <Page>
      <Heading title="Unlock with Touch ID?">
        A fingerprint instead of the password, on this Mac only. You can change this in Settings.
      </Heading>
      <DeviceChoice onDone={() => void finish()} />
    </Page>
  );
}

function DeviceChoice({ onDone }: { onDone: () => void }) {
  const [problem, setProblem] = useState("");
  return (
    <>
      <div className="flex gap-2">
        <Button large onClick={onDone}>
          Not now
        </Button>
        <Button
          look="primary"
          large
          className="flex-1"
          onClick={() =>
            api.setDeviceUnlock(true).then(onDone, (error) => {
              const { code, message } = failure(error);
              setProblem(code === "cancelled" ? "" : message);
            })
          }
        >
          Use Touch ID
        </Button>
      </div>
      <Problem>{problem}</Problem>
    </>
  );
}

// ------------------------------------------------------------ open existing

function OpenExisting({ onBack }: { onBack: () => void }) {
  const [step, setStep] = useState<"where" | "connect" | "searching" | "choose" | "unlock">("where");
  const [found, setFound] = useState<FoundVault[]>([]);
  const [chosen, setChosen] = useState<FoundVault | null>(null);
  const [problem, setProblem] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  useEffect(() => backend.on("opening", setProgress), []);

  const search = async (look: () => Promise<FoundVault[]>, back: typeof step) => {
    setProblem("");
    setStep("searching");
    try {
      setFound(await look());
      setStep("choose");
    } catch (error) {
      const { code, message } = failure(error);
      if (code !== "cancelled") setProblem(message);
      setStep(back);
    }
  };

  if (step === "where")
    return (
      <Page onBack={onBack}>
        <Heading title="Open an existing vault">Where is it now?</Heading>
        <div className="space-y-2">
          <Option
            icon={<DriveLogo size={17} />}
            title="In my Google Drive"
            text="Sign in and pick from the vaults you have there."
            checked={false}
            onChoose={() => setStep("connect")}
          />
          <Option
            icon={<HardDrive size={17} />}
            title="In a backup folder"
            text="On a disk, a memory stick or anywhere else."
            checked={false}
            onChoose={() => void search(api.findInFolder, "where")}
          />
        </div>
        <Problem>{problem}</Problem>
      </Page>
    );
  if (step === "connect")
    return (
      <Page onBack={() => setStep("where")}>
        <Heading title="Connect your Drive" />
        <ConnectGoogle onConnected={() => void search(api.findInDrive, "where")} />
      </Page>
    );
  if (step === "searching")
    return (
      <Page>
        <p className="text-center text-soft">Looking for your vaults…</p>
      </Page>
    );
  if (step === "choose")
    return (
      <Page onBack={() => setStep("where")}>
        <Heading title={found.length ? "Which one?" : "No vaults here yet"}>
          {found.length
            ? "Names are encrypted, so until it's open you'll only see when each was made."
            : "Nothing in this Drive was made by Snugg. If you use several Google accounts, try another."}
        </Heading>
        <div className="space-y-2">
          {found.map((vault) => (
            <Option
              key={vault.id}
              icon={<KeyRound size={17} />}
              title={`Made ${day(vault.created_at)}`}
              text={vault.on_this_device ? "Already on this computer" : `Ends in ${vault.id.slice(-4)}`}
              checked={false}
              onChoose={() => {
                if (vault.on_this_device) {
                  useStore.setState({ phase: "locked", vaultId: vault.id });
                } else {
                  setChosen(vault);
                  setStep("unlock");
                }
              }}
            />
          ))}
        </div>
      </Page>
    );
  return (
    <Page onBack={() => setStep("choose")}>
      <Heading title="Unlock it" />
      <CredentialForm
        action="Open vault"
        onSubmit={async (credential) => {
          await api.openFound(chosen!.id, credential);
          await enter(chosen!.id);
        }}
      />
      {progress && progress.total > 0 && (
        <p className="mt-3 text-center text-soft">
          Fetching {progress.done + 1} of {progress.total}
        </p>
      )}
    </Page>
  );
}

/** A password, or the recovery key when the password is gone. */
export function CredentialForm({
  action,
  onSubmit,
  onWrong,
}: {
  action: string;
  onSubmit: (credential: Credential) => Promise<void>;
  onWrong?: () => void;
}) {
  const [recovering, setRecovering] = useState(false);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLFormElement>(null);

  return (
    <form
      ref={input}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setProblem("");
        try {
          await onSubmit(recovering ? { recovery: text } : { password: text });
        } catch (error) {
          setProblem(failure(error).message);
          setBusy(false);
          onWrong?.();
          requestAnimationFrame(() => input.current?.querySelector<HTMLElement>("input, textarea")?.focus());
        }
      }}
    >
      {recovering ? (
        <textarea
          autoFocus
          rows={3}
          value={text}
          aria-label="Recovery key"
          placeholder="Recovery key"
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          className="block w-full resize-none rounded-md border border-line-strong bg-raised px-3 py-2 font-mono uppercase outline-none placeholder:normal-case focus:border-accent"
        />
      ) : (
        <PasswordInput
          large
          autoFocus
          value={text}
          aria-label="Password"
          placeholder="Password"
          onChange={(e) => setText(e.target.value)}
        />
      )}
      <Button type="submit" look="primary" large busy={busy} disabled={!text} className="mt-2.5 w-full">
        {action}
      </Button>
      <Problem>{problem}</Problem>
      <div className="mt-3 text-center">
        <Button
          look="quiet"
          onClick={() => {
            setRecovering(!recovering);
            setText("");
            setProblem("");
          }}
        >
          {recovering ? "Use the password" : "Forgot the password?"}
        </Button>
      </div>
    </form>
  );
}

// ----------------------------------------------------------------- welcome

export function Welcome({ onCancel }: { onCancel?: () => void }) {
  const [path, setPath] = useState<"start" | "create" | "open">("start");
  if (path === "create") return <Create onBack={() => setPath("start")} />;
  if (path === "open") return <OpenExisting onBack={() => setPath("start")} />;
  return (
    <Page width={300} onBack={onCancel} top={<Nib size={190} />}>
      <div className="text-center">
        <Wordmark height={20} className="mx-auto mt-1 text-accent" />
        <h1 className="mt-5 text-xl font-semibold tracking-[-0.01em]">Your private things, kept safe</h1>
        <p className="mt-1.5 text-balance text-soft">Files, photos, notes and passwords that only you can open.</p>
        <div className="mt-7 space-y-2">
          <Button look="primary" large className="w-full" onClick={() => setPath("create")}>
            Create a new vault
          </Button>
          <Button large className="w-full" onClick={() => setPath("open")}>
            Open an existing vault
          </Button>
        </div>
        <Button look="quiet" className="mt-3" onClick={() => run("tour")}>
          See how it works
        </Button>
      </div>
    </Page>
  );
}
