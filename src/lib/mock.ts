/** A pretend vault for working on the interface in a browser. Dev only. */
import { version } from "../../package.json";
import type { Backend, Events, Item, ItemDetail, Launch, Query, Secret, SyncStatus } from "./api";
import { isPicture, isVideo } from "./format";
import { match } from "./match";

type Row = ItemDetail & { hue?: number };

const HOUR = 3_600_000;
const now = Date.now();
let serial = 100;
const parameters = new URLSearchParams(location.search);

const row = (patch: Partial<Row> & Pick<Row, "name">, hours: number): Row => ({
  id: `item-${serial++}`,
  kind: "file",
  mime: "application/octet-stream",
  size: 240_000,
  favorite: false,
  tags: [],
  excerpt: "",
  created_at: now - hours * HOUR,
  modified_at: now - hours * HOUR,
  trashed_at: null,
  thumb: null,
  cloud: "synced",
  note: "",
  body: null,
  secret: null,
  collections: [],
  conflict: false,
  expires: null,
  pinned: false,
  version: "v2",
  conflicts: [],
  attachments: [],
  versions: [
    { id: "v2", at: now - hours * HOUR, size: 1200, current: true },
    { id: "v1", at: now - (hours + 30) * HOUR, size: 1100, current: false },
  ],
  ...patch,
});

const photo = (name: string, hue: number, hours: number, more: Partial<Row> = {}) =>
  row({ name, mime: "image/jpeg", size: 3_400_000 + hue * 9000, thumb: "t", hue, ...more }, hours);
const note = (name: string, body: string, hours: number, more: Partial<Row> = {}) =>
  row({ name, kind: "note", mime: "text/markdown", body, excerpt: body, size: body.length, ...more }, hours);
const secret = (name: string, value: Secret, hours: number, more: Partial<Row> = {}) =>
  row({ name, kind: "secret", mime: "application/x-secret", secret: value, excerpt: value.template, expires: value.expires ?? null, size: 90, ...more }, hours);

const rows: Row[] = [
  photo("Lake house, morning.jpg", 200, 3, { favorite: true, tags: ["family", "summer"], collections: ["trips"], note: "The first morning. Everyone else was still asleep." }),
  note("Spare key instructions", "The spare key is with Ines at number 14. She's home most evenings.\n\nIf she's away, ask at the bakery. They know the family.", 5, {
    conflict: true,
    conflicts: [{ version: "v3", at: now - 4 * HOUR, differs: [], body: "The spare key is with Ines at number 14.\n\nShe's away in January. Ask Tomas instead." }],
  }),
  note("Packing list", "## Before we go\n\n- [x] Book the ferry\n- [ ] Water the plants\n- [ ] Leave the key with **Ines**\n\n> Boat leaves at *7:40*. Don't be late.\n\nTimetable: [island ferries](https://example.com)\n\n| Day | Weather |\n| --- | --- |\n| Fri | Rain |\n| Sat | Sun |\n\n`gate 4`", 6),
  row({ name: "Passport scan.pdf", mime: "application/pdf", size: 1_840_000, tags: ["identity"], favorite: true, collections: ["papers"] }, 8),
  secret("Home Wi-Fi", { template: "login", fields: [{ label: "Network", value: "Burrow", concealed: false }, { label: "Password", value: "acorn-thistle-29", concealed: true }] }, 20),
  photo("Dunes at dusk.jpg", 28, 27, { collections: ["trips"] }),
  row({ name: "Birthday song.mp4", mime: "video/mp4", size: 48_200_000, thumb: "t", hue: 330, cloud: "cloud-only" }, 30),
  row({ name: "Household budget.xlsx", mime: "application/x-spreadsheet", size: 88_000, collections: ["papers"] }, 49),
  secret("Deploy key", { template: "api-key", fields: [{ label: "Service", value: "Weather station", concealed: false }, { label: "Key", value: "wx_live_7c1f09ab22", concealed: true }] }, 52),
  photo("Forest walk.jpg", 110, 75, { collections: ["trips"] }),
  row({ name: "Rental agreement 2026 signed final copy.pdf", mime: "application/pdf", size: 640_000, cloud: "pending", collections: ["papers"] }, 98),
  note("Gift ideas", "Mum: the blue teapot from the market\nTomas: a decent torch\nRobin: more socks, always more socks", 120),
  photo("Harbour lights.jpg", 235, 160, { collections: ["trips"] }),
  row({ name: "Voice memo.m4a", mime: "audio/mp4", size: 2_100_000 }, 200),
  row({ name: "server.toml", mime: "text/x-source", size: 1_900 }, 260),
  photo("Blossom.png", 345, 800, { mime: "image/png" }),
  row({ name: "Old laptop backup.zip", mime: "application/x-archive", size: 3_210_000_000, cloud: "cloud-only" }, 1000),
  secret("Travel card", { template: "card", expires: new Date(now + 12 * 24 * HOUR).toISOString().slice(0, 10), fields: [{ label: "Name on card", value: "R. Alder", concealed: false }, { label: "Number", value: "0000 0000 0000 0000", concealed: true }] }, 1100),
  photo("Garden, first frost.jpg", 170, 1300),
  row({ name: "Letter to the council.docx", mime: "application/x-document", size: 31_000 }, 1500),
  photo("Blurry thumb.jpg", 60, 90, { trashed_at: now - 9 * HOUR }),
];
if (parameters.has("many")) {
  for (let n = 0; n < 5000; n++) rows.push(photo(`IMG_${1000 + n}.jpg`, (n * 37) % 360, 1600 + n));
}
if (parameters.has("empty")) rows.length = 0;

const collections = [
  { id: "papers", name: "Paperwork" },
  { id: "trips", name: "Trips" },
];
let open = !parameters.has("locked") && !parameters.has("welcome");
let google = !parameters.has("offline");
let syncing = google;
const preferences: Launch["preferences"] = {
  theme: (parameters.get("theme") as "light" | "dark" | null) ?? "system",
  auto_lock_minutes: 15,
  clear_clipboard_seconds: 30,
  keep_everything: !parameters.has("ondemand"),
  lock_on_sleep: true,
  lock_with_screen: true,
  lock_on_blur: false,
  accent: parameters.get("accent") ?? "caramel",
  start_place: "all",
  sync_paused: false,
  sync_minutes: 5,
  seen_tour: !parameters.has("tour"),
};

const handlers = new Map<string, Set<(payload: never) => void>>();
const emit = <K extends keyof Events>(event: K, payload: Events[K]) =>
  handlers.get(event)?.forEach((handler) => handler(payload as never));
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const fail = (code: string, message: string) => Promise.reject({ code, message });

const inView = (r: Row, view: string) => {
  if (view === "trash") return r.trashed_at !== null;
  if (r.trashed_at !== null) return false;
  if (view === "conflicts") return r.conflict;
  if (view === "expiring") return !!r.expires;
  const visual = isPicture(r) || isVideo(r);
  if (view === "media") return visual;
  if (view === "documents") return r.kind === "file" && !visual;
  if (view === "notes") return r.kind === "note";
  if (view === "secrets") return r.kind === "secret";
  if (view === "favorites") return r.favorite;
  if (view === "recent") return r.created_at > now - 720 * HOUR;
  return true;
};

const status = (): SyncStatus => ({
  state: !syncing ? "off" : !google ? "not-connected" : preferences.sync_paused ? "paused" : "idle",
  message: null,
  progress: null,
  last_synced: syncing ? now - 2 * 60_000 : null,
  damaged: 0,
  waiting: 0,
});

const find = (id: unknown) => rows.find((r) => r.id === id)!;
const each = (ids: unknown, change: (r: Row) => void) =>
  (ids as string[]).forEach((id) => change(find(id)));
const RECOVERY = "4QK7M-X2B9T-HW3FE-8RNCJ-V5D0P-6ZGYA-S1K4T-M9XQ7-B3HWE-2FRN8-CJV5";

const commands: Record<string, (a: any) => unknown> = {
  launch: () => ({
    vaults: parameters.has("welcome") ? [] : [
      { id: "v", name: "Home", created_at: now - 9e9 },
      { id: "w", name: "Studio", created_at: now - 4e9 },
    ],
    last_vault: "v",
    open: open ? "v" : null,
    platform: parameters.get("platform") ?? "macos",
    version,
    repository: "https://github.com/example/snugg",
    updates: false,
    preferences,
  }),
  password_strength: ({ password }) => {
    const score = Math.min(4, Math.floor(password.length / 5));
    return { score, hint: score < 3 && password ? "Try four or five unrelated words." : "" };
  },
  create_vault: async () => (await wait(700), (open = true), RECOVERY),
  unlock: async ({ credential }) => {
    await wait(500);
    if (credential.password === "wrong") return fail("wrong-password", "That password doesn't match this vault.");
    open = true;
  },
  unlock_with_device: async () => void (await wait(500), (open = true)),
  device_unlock: () => ({ available: true, enabled: true }),
  lock_vault: () => ((open = false), emit("locked", null)),
  find_in_drive: async () => (await wait(600), [
    { id: "a1f0", created_at: now - 9e9, on_this_device: false },
    { id: "b2c4", created_at: now - 2e10, on_this_device: true },
  ]),
  find_in_folder: () => [{ id: "a1f0", created_at: now - 9e9, on_this_device: false }],
  open_found: async () => void (await wait(900), (open = true)),
  overview: () => ({
    name: "Home",
    counts: Object.fromEntries(
      ["all", "media", "documents", "notes", "secrets", "favorites", "recent", "trash", "conflicts", "expiring"].map(
        (view) => [view, rows.filter((r) => inView(r, view)).length],
      ),
    ),
    collections: collections.map((c) => ({
      ...c,
      pinned: c.id === "papers",
      count: rows.filter((r) => !r.trashed_at && r.collections.includes(c.id)).length,
    })),
    tags: [...new Set(rows.flatMap((r) => r.tags))].sort(),
  }),
  list_items: ({ query }: { query: Query }) => {
    const search = (query.search ?? "").trim();
    const names = (r: Row) => collections.filter((c) => r.collections.includes(c.id)).map((c) => c.name).join(" ");
    const visible = (r: Row) => r.secret?.fields.filter((f) => !f.concealed).map((f) => `${f.label} ${f.value}`).join(" ");
    const found = rows
      .filter(
        (r) =>
          inView(r, query.view) &&
          (!query.collection || r.collections.includes(query.collection)) &&
          (!query.kind || (query.kind === "pdf" ? r.mime.endsWith("pdf") : r.mime.startsWith(`${query.kind}/`) || r.kind === query.kind)) &&
          (!query.days || r.created_at > now - query.days * 24 * HOUR) &&
          (!query.tag || r.tags.includes(query.tag)),
      )
      .map((r) => ({ ...r, found: match(search, r.name, [r.body, r.note, r.tags.join(" "), names(r), visible(r)].filter(Boolean).join(" ")) ?? undefined }))
      .filter((r) => r.found);
    const key = (r: Row) =>
      ({ name: r.name.toLowerCase(), size: r.size, kind: r.mime, modified: r.modified_at })[
        query.sort as string
      ] ?? r.created_at;
    found.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
    if (query.descending) found.reverse();
    if (!search) return found.map(({ found: _, ...r }) => r);
    const exact = found.some((r) => !r.found!.close);
    return found
      .filter((r) => !exact || r.found!.edits < 2)
      .sort((a, b) => b.found!.rank - a.found!.rank || a.found!.edits - b.found!.edits);
  },
  item: ({ id }) => {
    const r = structuredClone(find(id));
    r.secret?.fields.forEach((f) => f.concealed && (f.value = ""));
    return r;
  },
  text_preview: () => "[station]\nname = \"Garden\"\ninterval = 300\n\n[sensors]\ntemperature = true\nhumidity = true\n",
  secret: ({ id }) => structuredClone(find(id).secret),
  reveal: ({ id, field }) => find(id).secret!.fields[field]!.value,
  update_item: ({ id, patch }) => void Object.assign(find(id), patch),
  set_favorite: ({ ids, favorite }) => each(ids, (r) => (r.favorite = favorite)),
  trash_items: ({ ids }) => each(ids, (r) => (r.trashed_at = Date.now())),
  restore_items: ({ ids }) => each(ids, (r) => (r.trashed_at = null)),
  purge_items: ({ ids }) => each(ids, (r) => rows.splice(rows.indexOf(r), 1)),
  empty_trash: () => {
    for (const r of rows.filter((r) => r.trashed_at)) rows.splice(rows.indexOf(r), 1);
  },
  create_note: ({ name, body }) => (rows.unshift(note(name, body, 0)), rows[0]!.id),
  save_note: ({ id, name, body }) => (Object.assign(find(id), { name, body, excerpt: body }), "v2"),
  settle: ({ id, version, how }) => {
    const r = find(id);
    const other = r.conflicts.find((c) => c.version === version)!;
    if (how === "both") rows.unshift(note(`${r.name} copy`, other.body ?? "", 0));
    if (how === "theirs") Object.assign(r, { body: other.body, excerpt: other.body });
    r.conflicts = r.conflicts.filter((c) => c !== other);
    r.conflict = r.conflicts.length > 0;
  },
  duplicate_items: ({ ids }) => (ids as string[]).map((id) => {
    const copy = { ...structuredClone(find(id)), id: `item-${serial++}`, name: `${find(id).name} copy`, created_at: Date.now() };
    rows.unshift(copy);
    return copy.id;
  }),
  generate_password: ({ length, symbols }) => {
    const letters = `abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789${symbols ? "!#%&*+-=?@_~" : ""}`;
    return [...crypto.getRandomValues(new Uint8Array(length))].map((n) => letters[n % letters.length]).join("");
  },
  full_screen: () => {},
  open_link: () => {},
  show_vault_folder: () => {},
  cancel_import: () => {},
  import_folder: () => ({ added: [], failed: [], cancelled: true }),
  storage: () => ({ files: 41, bytes: 214_000_000, elsewhere: 2 }),
  check_vault: async () => {
    for (let n = 0; n < 6; n++) (emit("checking", [n, 6]), await wait(200));
    return { checked: 41, damaged: [], elsewhere: 2 };
  },
  set_pinned: ({ ids, pinned }) => each(ids, (r) => (r.pinned = pinned)),
  free_up: () => 48_200_000,
  sync_activity: () => [
    { at: now - 2 * 60_000, problem: false, text: "Sent 2 files, received 1 file" },
    { at: now - 3 * HOUR, problem: true, text: "Can't reach the internet right now." },
    { at: now - 26 * HOUR, problem: false, text: "Received changes from another device" },
  ],
  create_secret: ({ name, secret: s }) => (rows.unshift(secret(name, s, 0)), rows[0]!.id),
  save_secret: ({ id, name, secret: s }) => (Object.assign(find(id), { name, secret: s, excerpt: s.template, expires: s.expires ?? null }), "v2"),
  create_collection: ({ name }) => (collections.push({ id: name, name }), name),
  rename_collection: ({ id, name }) => void (collections.find((c) => c.id === id)!.name = name),
  delete_collection: ({ id }) => void collections.splice(collections.findIndex((c) => c.id === id), 1),
  set_membership: ({ ids, collection, member }) =>
    each(ids, (r) => {
      r.collections = r.collections.filter((c) => c !== collection);
      if (member) r.collections.push(collection);
    }),
  import_files: async () => {
    for (let n = 0; n < 4; n++) (emit("importing", [n, 4]), await wait(250));
    rows.unshift(photo("New arrival.jpg", 90, 0));
    return { added: [rows[0]!.id], failed: [], cancelled: false };
  },
  import_dropped: () => ({ added: [], failed: [["Photos Library", "Permission denied"]], cancelled: false }),
  export_items: ({ ids }) => ids.length,
  back_up: async () => (await wait(800), 0),
  google: () => ({
    configured: true,
    connected: google,
    account: google ? { email: "robin@example.com", used: 6.2e9, limit: 15e9 } : null,
  }),
  connect_google: async () => void (await wait(1500), (google = true)),
  disconnect_google: () => ((google = false), emit("sync", status())),
  google_client_id: () => "",
  sync_status: status,
  sync_now: async () => {
    for (let done = 0; done < 5; done++) {
      emit("sync", { ...status(), state: "syncing", progress: { phase: "sending", done, total: 5 } });
      await wait(300);
    }
    emit("sync", { ...status(), last_synced: Date.now() });
  },
  set_sync: ({ enabled }) => ((syncing = enabled), emit("sync", status())),
  save_preferences: ({ preferences: next }) => void Object.assign(preferences, next),
  save_recovery_key: async () => void (await wait(300)),
  new_recovery_key: async () => (await wait(500), RECOVERY),
};

/** A little landscape in the photo's own colour. */
const picture = (hue: number) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="${hue % 3 ? 340 : 600}" viewBox="0 0 48 34" preserveAspectRatio="xMidYMid slice"><rect width="48" height="34" fill="hsl(${hue} 38% 80%)"/><circle cx="${12 + (hue % 24)}" cy="11" r="4" fill="hsl(${hue + 40} 70% 92%)"/><path d="M-9 26l14-12 9 8 12-14 16 16 15-6v30H-9z" fill="hsl(${hue} 24% 56%)"/><path d="M-9 30c16-6 26 3 38-1s18-3 30-1v20H-9z" fill="hsl(${hue + 16} 26% 38%)"/></svg>`,
  )}`;

export const mock: Backend = {
  async call(command, args) {
    const handler = commands[command];
    return (await handler?.(args)) as never;
  },
  on(event, handler) {
    const set = handlers.get(event) ?? new Set();
    handlers.set(event, set.add(handler as never));
    return () => void set.delete(handler as never);
  },
  discard: () => {},
  asset: (_kind, item: Item) => picture((item as Row).hue ?? 40),
};

Object.assign(window, { mockEmit: emit });
