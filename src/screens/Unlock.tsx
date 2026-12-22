import { ChevronDown, Fingerprint } from "lucide-react";
import { useEffect, useState } from "react";

import { Mascot } from "../brand/Mascot";
import { api, failure } from "../lib/api";
import { enter, useStore } from "../lib/store";
import { Button, Menu } from "../ui/controls";
import { CredentialForm, NewPassword, Page, Problem, Welcome } from "./Setup";

export function Unlock() {
  const { vaults, vaultId } = useStore();
  const [startled, setStartled] = useState(0);
  const [awake, setAwake] = useState(false);
  const [touch, setTouch] = useState(false);
  const [problem, setProblem] = useState("");
  const [recovery, setRecovery] = useState("");
  const [adding, setAdding] = useState(false);
  const vault = vaults.find((v) => v.id === vaultId) ?? vaults[0];

  useEffect(() => {
    if (!vault) return;
    let current = true;
    setTouch(false);
    setProblem("");
    void api.deviceUnlock(vault.id).then((d) => current && setTouch(d.enabled));
    return () => void (current = false);
  }, [vault?.id]);

  if (adding) return <Welcome onCancel={() => setAdding(false)} />;
  if (!vault) return null;

  /** Nib opens both eyes for a moment before the door does. */
  const welcomeIn = async () => {
    setAwake(true);
    await new Promise((done) => setTimeout(done, 320));
    await enter(vault.id);
  };

  if (recovery) {
    return (
      <Page>
        <h1 className="text-xl font-semibold">Choose a new password</h1>
        <p className="mt-1.5 mb-6 text-soft">
          Your recovery key worked, and it still will. The old password won't.
        </p>
        <NewPassword
          action="Save and open"
          onSubmit={async (password) => {
            await api.resetPassword(recovery, password);
            setRecovery("");
            await enter(vault.id);
          }}
        />
      </Page>
    );
  }

  return (
    <Page
      width={264}
      top={
        <div key={startled} className={startled ? "mascot-startled" : undefined}>
          <Mascot size={170} awake={awake} />
        </div>
      }
    >
      <div className="mb-5 text-center">
        <Menu
          width={200}
          entries={[
            ...vaults.map((v) => ({
              label: v.name,
              checked: v.id === vault.id,
              run: () => useStore.setState({ vaultId: v.id }),
            })),
            "divider",
            { label: "Add a vault…", checked: false, run: () => setAdding(true) },
          ]}
        >
          <button
            type="button"
            className="inline-flex max-w-full items-center gap-1 rounded-md py-0.5 pr-1.5 pl-3 font-display text-xl font-semibold hover:bg-hover"
          >
            <span className="truncate">{vault.name}</span>
            <ChevronDown size={14} className="mt-0.5 shrink-0 text-faint" />
          </button>
        </Menu>
      </div>
      <CredentialForm
        key={vault.id}
        action="Unlock"
        onWrong={() => setStartled((n) => n + 1)}
        onSubmit={async (credential) => {
          await api.unlock(vault.id, credential);
          if ("recovery" in credential) setRecovery(credential.recovery);
          else await welcomeIn();
        }}
      />
      {touch && (
        <div className="mt-1 text-center">
          <Button
            look="quiet"
            onClick={() =>
              api.unlockWithDevice(vault.id).then(welcomeIn, (error) => {
                const { code, message } = failure(error);
                if (code !== "cancelled") setProblem(message);
              })
            }
          >
            <Fingerprint size={15} /> Use Touch ID
          </Button>
          <Problem>{problem}</Problem>
        </div>
      )}
    </Page>
  );
}
