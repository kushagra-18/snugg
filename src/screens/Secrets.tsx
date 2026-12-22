import { Eye, EyeOff, Minus, Pencil, Plus } from "lucide-react";
import { useEffect, useState } from "react";

import { api, type Secret, type SecretField } from "../lib/api";
import { secretTypes } from "../lib/format";
import { attempt, refresh, show, useStore } from "../lib/store";
import { Button, cx, field as fieldLook, IconButton, Input, Sheet } from "../ui/controls";
import { secretIcon } from "../ui/ItemArt";
import { SecretRow, useDetail } from "./Inspector";

const f = (label: string, concealed = false): SecretField => ({ label, value: "", concealed });

const templates: Record<string, { name: string; fields: SecretField[] }> = {
  login: { name: "Website or app", fields: [f("Username"), f("Password", true), f("Website")] },
  "api-key": { name: "Service", fields: [f("Key", true), f("Environment")] },
  "ssh-key": { name: "Server or purpose", fields: [f("Private key", true), f("Public key"), f("Passphrase", true)] },
  env: { name: "Project", fields: [f("Variables", true)] },
  card: { name: "Bank", fields: [f("Name on card"), f("Number", true), f("Expires"), f("Security code", true)] },
  other: { name: "What it's for", fields: [f("Value", true)] },
};

/** Fields that hold more than a line, by nature. */
const tall = (template: string, label: string) =>
  template === "env" || (template === "ssh-key" && label !== "Passphrase");

export function SecretCard({ id }: { id: string }) {
  const detail = useDetail(id);
  if (!detail?.secret) return null;
  const Icon = secretIcon(detail.secret.template);
  const filled = detail.secret.fields.map((field, index) => ({ field, index }));
  return (
    <Sheet title={detail.name} onClose={() => show(null)} width={380} bare>
      <div className="flex items-center gap-3 px-5 pt-5 pb-3">
        <span className="grid size-9 place-items-center rounded-md bg-tint text-accent">
          <Icon size={18} strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg leading-5 font-semibold">{detail.name}</p>
          <p className="text-soft">{secretTypes[detail.secret.template] ?? "Secret"}</p>
        </div>
      </div>
      <div className="mx-5 divide-y divide-line overflow-y-auto border-y border-line">
        {filled.map(({ field, index }) => (
          <SecretRow key={index} id={id} index={index} field={field} />
        ))}
      </div>
      {detail.note && <p className="selectable px-5 pt-3 whitespace-pre-wrap text-soft">{detail.note}</p>}
      <footer className="flex justify-between px-5 py-4">
        <Button onClick={() => show({ type: "secret-editor", id })}>
          <Pencil size={13} /> Edit
        </Button>
        <Button look="primary" onClick={() => show(null)}>Done</Button>
      </footer>
    </Sheet>
  );
}

function FieldEditor({
  field,
  multiline,
  onChange,
  onRemove,
}: {
  field: SecretField;
  multiline: boolean;
  onChange: (field: SecretField) => void;
  onRemove: () => void;
}) {
  const [shown, setShown] = useState(!field.value);
  const hidden = field.concealed && !shown;
  const props = {
    value: field.value,
    "aria-label": field.label,
    spellCheck: false,
    autoComplete: "off",
    onChange: (e: { target: { value: string } }) => onChange({ ...field, value: e.target.value }),
  };
  return (
    <div className="group">
      <div className="mb-1 flex items-center">
        <input
          value={field.label}
          aria-label="Field name"
          placeholder="Field name"
          onChange={(e) => onChange({ ...field, label: e.target.value })}
          className="min-w-0 flex-1 bg-transparent text-sm font-medium text-soft outline-none focus:text-ink"
        />
        <button
          type="button"
          onClick={() => onChange({ ...field, concealed: !field.concealed })}
          className="rounded-sm px-1 text-sm text-faint opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:text-ink"
        >
          {field.concealed ? "Don't hide" : "Hide by default"}
        </button>
        <IconButton label={`Remove ${field.label}`} onClick={onRemove} className="size-5! opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
          <Minus size={12} />
        </IconButton>
      </div>
      <div className="relative">
        {multiline ? (
          <textarea
            {...props}
            rows={3}
            className={cx(
              fieldLook,
              "field-sizing-content block max-h-44 min-h-[70px] resize-none py-1.5 pr-9 font-mono text-sm",
              hidden && "[-webkit-text-security:disc]",
            )}
          />
        ) : (
          <Input {...props} type={hidden ? "password" : "text"} className={cx(field.concealed && "pr-9 font-mono")} />
        )}
        {field.concealed && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={shown ? "Hide" : "Show"}
            onClick={() => setShown(!shown)}
            className="absolute top-0 right-0 grid h-8 w-9 place-items-center text-faint hover:text-ink"
          >
            {shown ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        )}
      </div>
    </div>
  );
}

export function SecretEditor({ id }: { id: string | null }) {
  const detail = useDetail(id);
  const collection = useStore((s) => s.place.collection);
  const [name, setName] = useState<string | null>(null);
  const [secret, setSecret] = useState<Secret | null>(
    id ? null : { template: "login", fields: templates.login!.fields },
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (id) void attempt(api.secret(id)).then((s) => (s ? setSecret(s) : show(null)));
  }, [id]);
  if (!secret || (id && !detail)) return null;

  const title = name ?? detail?.name ?? "";
  const change = (index: number, next: SecretField | null) =>
    setSecret({
      ...secret,
      fields: secret.fields.flatMap((old, n) => (n === index ? (next ? [next] : []) : [old])),
    });
  const pick = (template: string) => {
    // Keep what's been typed wherever the new kind has the same field.
    const typed = new Map(secret.fields.filter((x) => x.value).map((x) => [x.label, x]));
    const fields = templates[template]!.fields.map((x) => {
      const kept = typed.get(x.label);
      typed.delete(x.label);
      return kept ?? x;
    });
    setSecret({ template, fields: [...fields, ...typed.values()] });
  };
  const save = async () => {
    setBusy(true);
    const clean = {
      ...secret,
      fields: secret.fields
        .filter((x) => x.value.trim())
        .map((x) => ({ ...x, label: x.label.trim() || "Value" })),
    };
    const saved = id ? api.saveSecret(id, title, clean) : api.createSecret(title, clean, collection);
    const ok = await attempt(saved.then(() => true));
    setBusy(false);
    if (!ok) return;
    show(null);
    await refresh();
  };

  return (
    <Sheet title={id ? "Edit secret" : "New secret"} onClose={() => show(null)} width={420}>
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="min-h-0 space-y-3.5 overflow-y-auto px-5 pt-3 pb-1">
          {!id && (
            <div role="radiogroup" aria-label="Kind" className="grid grid-cols-6 gap-1">
              {Object.keys(templates).map((template) => {
                const Icon = secretIcon(template);
                const on = template === secret.template;
                return (
                  <button
                    key={template}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => pick(template)}
                    className={cx(
                      "flex flex-col items-center gap-1 rounded-md py-2 text-xs transition-colors duration-100",
                      on ? "bg-tint font-medium" : "text-soft hover:bg-hover",
                    )}
                  >
                    <Icon size={17} strokeWidth={1.8} className={on ? "text-accent" : undefined} />
                    {template === "env" ? "Env" : secretTypes[template]}
                  </button>
                );
              })}
            </div>
          )}
          <Input
            autoFocus
            value={title}
            aria-label="Name"
            placeholder={templates[secret.template]?.name ?? "Name"}
            onChange={(e) => setName(e.target.value)}
            className="h-9! text-lg font-medium"
          />
          {secret.fields.map((field, n) => (
            <FieldEditor
              key={`${secret.template}${n}`}
              field={field}
              multiline={tall(secret.template, field.label)}
              onChange={(next) => change(n, next)}
              onRemove={() => change(n, null)}
            />
          ))}
          <Button
            look="quiet"
            className="-ml-2"
            onClick={() => setSecret({ ...secret, fields: [...secret.fields, f("New field")] })}
          >
            <Plus size={14} /> Add a field
          </Button>
        </div>
        <footer className="flex justify-end gap-2 px-5 py-4">
          <Button onClick={() => show(null)}>Cancel</Button>
          <Button type="submit" look="primary" busy={busy} disabled={!title.trim() || !secret.fields.some((x) => x.value.trim())}>
            Save
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
