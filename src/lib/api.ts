import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type CloudState = "local" | "pending" | "synced" | "cloud-only";
export type Kind = "file" | "note" | "secret";

export interface Item {
  id: string;
  kind: Kind;
  name: string;
  mime: string;
  size: number;
  favorite: boolean;
  tags: string[];
  excerpt: string;
  created_at: number;
  modified_at: number;
  trashed_at: number | null;
  thumb: string | null;
  cloud: CloudState;
}
export interface SecretField {
  label: string;
  value: string;
  concealed: boolean;
}
export interface Secret {
  template: string;
  fields: SecretField[];
}
export interface ItemDetail extends Item {
  note: string;
  body: string | null;
  secret: Secret | null;
  collections: string[];
  versions: { id: string; at: number; size: number; current: boolean }[];
}
export interface Overview {
  name: string;
  counts: Record<string, number>;
  collections: { id: string; name: string; count: number }[];
  tags: string[];
}
export interface Query {
  view: string;
  collection?: string | null;
  tag?: string | null;
  search?: string;
  sort?: string;
  descending?: boolean;
}
export interface Preferences {
  theme: "system" | "light" | "dark";
  auto_lock_minutes: number;
  clear_clipboard_seconds: number;
  keep_everything: boolean;
}
export interface KnownVault {
  id: string;
  name: string;
  created_at: number;
}
export interface Launch {
  vaults: KnownVault[];
  last_vault: string | null;
  open: string | null;
  platform: string;
  version: string;
  preferences: Preferences;
}
export interface Progress {
  phase: "checking" | "receiving" | "sending";
  done: number;
  total: number;
}
export interface SyncStatus {
  state: "off" | "idle" | "syncing" | "offline" | "not-connected" | "error";
  message: string | null;
  progress: Progress | null;
  last_synced: number | null;
  damaged: number;
}
export interface FoundVault {
  id: string;
  created_at: number;
  on_this_device: boolean;
}
export interface Google {
  configured: boolean;
  connected: boolean;
  account: { email: string; used: number; limit: number | null } | null;
}
export interface ImportReport {
  added: string[];
  failed: [string, string][];
}
export type Credential = { password: string } | { recovery: string };

export interface Failure {
  code: string;
  message: string;
}

export interface Events {
  locked: null;
  changed: null;
  "first-sync": null;
  sync: SyncStatus;
  drag: boolean;
  dropped: number;
  importing: [number, number];
  opening: Progress;
  "backing-up": Progress;
}

export interface Backend {
  call<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  on<K extends keyof Events>(event: K, handler: (payload: Events[K]) => void): () => void;
  asset(kind: "thumb" | "file", item: Item): string;
  /**
   * Throws the page away. The webview caches decoded pictures in memory, and
   * clearing our own state can't reach those.
   */
  discard(): void;
}

const inTauri = "__TAURI_INTERNALS__" in window;

const tauri: Backend = {
  call: (command, args) => invoke(command, args),
  on(event, handler) {
    const stop = listen<never>(event, (e) => handler(e.payload));
    return () => void stop.then((off) => off());
  },
  asset(kind, item) {
    const base = navigator.userAgent.includes("Windows")
      ? "http://snugg.localhost"
      : "snugg://localhost";
    return `${base}/${kind}/${item.id}?v=${item.thumb ?? ""}`;
  },
  discard: () => location.reload(),
};

// A pretend backend for working on the interface in a browser. The condition
// is constant in production, so none of it is bundled.
export const backend: Backend =
  import.meta.env.DEV && !inTauri ? (await import("./mock")).mock : tauri;

export const failure = (error: unknown): Failure =>
  error && typeof error === "object" && "message" in error
    ? { code: "code" in error ? String(error.code) : "other", message: String(error.message) }
    : { code: "other", message: String(error) };

const c = backend.call.bind(backend);
type Ids = string[];

export const api = {
  launch: () => c<Launch>("launch"),
  passwordStrength: (password: string) =>
    c<{ score: number; hint: string }>("password_strength", { password }),
  createVault: (name: string, password: string, drive: boolean) =>
    c<string>("create_vault", { name, password, drive }),
  unlock: (id: string, credential: Credential) => c<void>("unlock", { id, credential }),
  unlockWithDevice: (id: string) => c<void>("unlock_with_device", { id }),
  deviceUnlock: (id: string) =>
    c<{ available: boolean; enabled: boolean }>("device_unlock", { id }),
  setDeviceUnlock: (enabled: boolean) => c<void>("set_device_unlock", { enabled }),
  lock: () => c<void>("lock_vault"),
  active: () => c<void>("active"),
  findInDrive: () => c<FoundVault[]>("find_in_drive"),
  findInFolder: () => c<FoundVault[]>("find_in_folder"),
  openFound: (id: string, credential: Credential) => c<void>("open_found", { id, credential }),
  removeVault: (id: string, password: string) => c<void>("remove_vault", { id, password }),

  overview: () => c<Overview>("overview"),
  list: (query: Query) => c<Item[]>("list_items", { query }),
  item: (id: string) => c<ItemDetail>("item", { id }),
  textPreview: (id: string) => c<string>("text_preview", { id }),
  secret: (id: string) => c<Secret>("secret", { id }),
  reveal: (id: string, field: number) => c<string>("reveal", { id, field }),
  copyField: (id: string, field: number) => c<void>("copy_field", { id, field }),
  copyText: (text: string) => c<void>("copy_text", { text }),

  update: (id: string, patch: Partial<Pick<ItemDetail, "name" | "favorite" | "tags" | "note">>) =>
    c<void>("update_item", { id, patch }),
  setFavorite: (ids: Ids, favorite: boolean) => c<void>("set_favorite", { ids, favorite }),
  trash: (ids: Ids) => c<void>("trash_items", { ids }),
  restore: (ids: Ids) => c<void>("restore_items", { ids }),
  purge: (ids: Ids) => c<void>("purge_items", { ids }),
  emptyTrash: () => c<void>("empty_trash"),
  createNote: (name: string, body: string, collection: string | null) =>
    c<string>("create_note", { name, body, collection }),
  saveNote: (id: string, name: string, body: string) => c<void>("save_note", { id, name, body }),
  createSecret: (name: string, secret: Secret, collection: string | null) =>
    c<string>("create_secret", { name, secret, collection }),
  saveSecret: (id: string, name: string, secret: Secret) =>
    c<void>("save_secret", { id, name, secret }),
  restoreVersion: (id: string, version: string) => c<void>("restore_version", { id, version }),
  createCollection: (name: string) => c<string>("create_collection", { name }),
  renameCollection: (id: string, name: string) => c<void>("rename_collection", { id, name }),
  deleteCollection: (id: string) => c<void>("delete_collection", { id }),
  setMembership: (ids: Ids, collection: string, member: boolean) =>
    c<void>("set_membership", { ids, collection, member }),
  setThumbnail: (id: string, image: number[]) => c<void>("set_thumbnail", { id, image }),

  importFiles: (collection: string | null) => c<ImportReport>("import_files", { collection }),
  importDropped: (collection: string | null) => c<ImportReport>("import_dropped", { collection }),
  exportItems: (ids: Ids) => c<number>("export_items", { ids }),
  backUp: () => c<number>("back_up"),

  google: () => c<Google>("google"),
  connectGoogle: () => c<void>("connect_google"),
  cancelGoogle: () => c<void>("cancel_google"),
  disconnectGoogle: () => c<void>("disconnect_google"),
  googleClientId: () => c<string>("google_client_id"),
  setGoogleClient: (id: string, secret: string) => c<void>("set_google_client", { id, secret }),
  syncStatus: () => c<SyncStatus>("sync_status"),
  syncNow: () => c<void>("sync_now"),
  setSync: (enabled: boolean) => c<void>("set_sync", { enabled }),

  savePreferences: (preferences: Preferences) =>
    c<void>("save_preferences", { preferences }),
  renameVault: (name: string) => c<void>("rename_vault", { name }),
  changePassword: (current: string, next: string) =>
    c<void>("change_password", { current, next }),
  resetPassword: (recovery: string, next: string) =>
    c<void>("reset_password", { recovery, next }),
  newRecoveryKey: (password: string) => c<string>("new_recovery_key", { password }),
};
