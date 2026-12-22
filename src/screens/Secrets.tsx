import { Dices, Eye, EyeOff, Minus, Paperclip, Pencil, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { api, type Item, type Secret, type SecretField } from "../lib/api";
import { expiry, secretTypes } from "../lib/format";
import { attempt, refresh, show, toast, useStore } from "../lib/store";
import { Button, cx, field as fieldLook, IconButton, Input, Sheet } from "../ui/controls";
import { secretIcon } from "../ui/ItemArt";
import { ConflictNotice } from "./Conflict";
import { Generator } from "./Generator";
import { Attachments, SecretRow, useDetail } from "./Inspector";

const f = (label: string, concealed = false): SecretField => ({ label, value: "", concealed });

const templates: Record<string, { name: string; fields: SecretField[] }> = {
  login: { name: "Website or app", fields: [f("Username"), f("Password", true), f("Website")] },
  "api-key": { name: "Service", fields: [f("Key", true), f("Environment")] },
  "ssh-key": { name: "Server or purpose", fields: [f("Private key", true), f("Public key"), f("Passphrase", true)] },
  env: { name: "Project", fields: [f("Variables", true)] },
  card: { name: "Bank", fields: [f("Name on card"), f("Number", true), f("Security code", true), f("PIN", true)] },
  bank: { name: "Bank", fields: [f("Account holder"), f("Account number", true), f("Sort code or routing number"), f("IBAN", true)] },
  wifi: { name: "Network name", fields: [f("Password", true), f("Security")] },
  codes: { name: "Account", fields: [f("Recovery codes", true)] },
  license: { name: "Software", fields: [f("License key", true), f("Licensed to"), f("Version")] },
  identity: { name: "Document", fields: [f("Full name"), f("Number", true), f("Issued by")] },
  other: { name: "What it's for", fields: [f("Value", true)] },
};

/** Fields that hold more than a line, by nature. */
const tall = (template: string, label: string) =>
  template === "env" ||
  label === "Recovery codes" || (template === "ssh-key" && label !== "Passphrase");

/** Kinds where a made-up value is what you want. */
const inventable = (field: SecretField) => field.concealed && /password|passphrase/i.test(field.label);

/** Short enough to sit under an icon. */
const short: Record<string, string> = { env: "Env", card: "Card", bank: "Bank", codes: "Codes", license: "License", identity: "Identity", other: "Other" };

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
          <p className="text-soft">
            {secretTypes[detail.secret.template] ?? "Secret"}
            {detail.expires && (
              <span className={cx(expiry(detail.expires).soon && "text-danger")}> · {expiry(detail.expires).text}</span>
            )}
          </p>
        </div>
      </div>
      <ConflictNotice item={detail} className="mx-5 mb-3" />
      <div className="mx-5 divide-y divide-line overflow-y-auto border-y border-line">
        {filled.map(({ field, index }) => (
          <SecretRow key={index} id={id} index={index} field={field} />
        ))}
      </div>
      {detail.attachments.length > 0 && (
        <div className="px-5 pt-2"><Attachments items={detail.attachments} /></div>
      )}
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
  const [making, setMaking] = useState(false);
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
        {inventable(field) && (
          <button type="button" aria-expanded={making} onClick={() => setMaking(!making)} className="flex items-center gap-1 rounded-sm px-1 text-sm text-accent hover:bg-hover">
            <Dices size={13} /> Make one
          </button>
        )}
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
      {making && (
        <Generator
          onUse={(value) => {
            onChange({ ...field, value });
            setShown(true);
            setMaking(false);
          }}
        />
      )}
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
  const [attached, setAttached] = useState<Item[] | null>(id ? null : []);
  /** The version being edited. Noted once, when editing starts. */
  const base = useRef<string | null>(null);

  useEffect(() => {
    if (id) void attempt(api.secret(id)).then((s) => (s ? setSecret(s) : show(null)));
  }, [id]);
  useEffect(() => {
    if (!detail || base.current !== null) return;
    base.current = detail.version ?? "";
    setAttached(detail.attachments);
  }, [detail]);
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
    setSecret({ ...secret, template, fields: [...fields, ...typed.values()] });
  };
  const save = async () => {
    setBusy(true);
    const clean = {
      ...secret,
      expires: secret.expires || null,
      attachments: attached?.map((a) => a.id) ?? secret.attachments,
      fields: secret.fields
        .filter((x) => x.value.trim())
        .map((x) => ({ ...x, label: x.label.trim() || "Value" })),
    };
    const saved = id ? api.saveSecret(id, title, clean, base.current ?? "") : api.createSecret(title, clean, collection);
    const ok = await attempt(saved.then(() => true));
    setBusy(false);
    if (!ok) return;
    show(null);
    await refresh();
  };

  const attach = async () => {
    const report = await attempt(api.importFiles(collection));
    if (!report) return;
    const added = await Promise.all(report.added.map((file) => attempt(api.item(file))));
    setAttached([...(attached ?? []), ...added.filter((a) => a !== undefined)]);
    if (report.failed[0]) toast(`Couldn't add ${report.failed[0][0]}. ${report.failed[0][1]}`, { bad: true });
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
                    {short[template] ?? secretTypes[template]}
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
          <div className="flex items-center gap-3 border-t border-line pt-3">
            <label htmlFor="expires" className="flex-1">Expires</label>
            <input
              id="expires"
              type="date"
              value={secret.expires ?? ""}
              onChange={(e) => setSecret({ ...secret, expires: e.target.value || null })}
              className={cx(fieldLook, "h-7 w-36!")}
            />
          </div>
          <div className="pb-1">
            <div className="flex items-center gap-3">
              <span className="flex-1">Attached files</span>
              <Button onClick={() => void attach()}><Paperclip size={13} /> Attach…</Button>
            </div>
            {attached?.map((file) => (
              <div key={file.id} className="mt-1 flex h-7 items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-soft">{file.name}</span>
                <IconButton label={`Detach ${file.name}`} onClick={() => setAttached(attached.filter((a) => a !== file))}><X size={13} /></IconButton>
              </div>
            ))}
          </div>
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
