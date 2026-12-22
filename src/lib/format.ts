import type { Item } from "./api";

export function bytes(size: number): string {
  if (size < 1000) return `${size} ${size === 1 ? "byte" : "bytes"}`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = size;
  let unit = "";
  for (unit of units) {
    value /= 1000;
    // Round before comparing, so 999,950 bytes is 1 MB and not 1000 KB.
    if (Number(value.toFixed(1)) < 1000) break;
  }
  return `${value >= 10 ? Math.round(value) : Number(value.toFixed(1))} ${unit}`;
}

const sameYear = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const otherYear = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const month = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });

const dayOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);

export function day(at: number, now = Date.now()): string {
  const days = Math.round((dayOf(now) - dayOf(at)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const same = new Date(at).getFullYear() === new Date(now).getFullYear();
  return (same ? sameYear : otherYear).format(at);
}

export const moment = (at: number, now?: number) => `${day(at, now)}, ${clock.format(at)}`;
export const monthOf = (at: number) => month.format(at);

export function ago(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} hr ago`;
  return day(at, now);
}

export const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** What an expiry date means today. Dates are calendar days, not moments. */
export function expiry(date: string, now = Date.now()): { text: string; soon: boolean } {
  const at = new Date(`${date}T00:00:00`).getTime();
  const days = Math.round((at - dayOf(now)) / 86_400_000);
  if (Number.isNaN(days)) return { text: date, soon: false };
  if (days < 0) return { text: `Expired ${day(at, now).replace("Yesterday", "yesterday")}`, soon: true };
  if (days === 0) return { text: "Expires today", soon: true };
  if (days <= 30) return { text: `Expires in ${count(days, "day")}`, soon: true };
  return { text: `Expires ${day(at, now)}`, soon: false };
}

export const extension = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

export const secretTypes: Record<string, string> = {
  login: "Login",
  "api-key": "API key",
  "ssh-key": "SSH key",
  env: "Environment",
  card: "Bank card",
  bank: "Bank account",
  wifi: "Wi-Fi",
  codes: "Recovery codes",
  license: "Software license",
  identity: "Identity document",
  other: "Secret",
};

export function kindOf(item: Pick<Item, "kind" | "mime" | "name" | "excerpt">): string {
  if (item.kind === "note") return "Note";
  if (item.kind === "secret") return secretTypes[item.excerpt] ?? "Secret";
  const ext = extension(item.name).toUpperCase();
  const [group] = item.mime.split("/");
  if (group === "image") return `${ext} image`.trim();
  if (group === "video") return `${ext} video`.trim();
  if (group === "audio") return `${ext} audio`.trim();
  if (ext && ext.length <= 5) return `${ext} file`;
  return "File";
}

export const isPicture = (item: Item) => item.mime.startsWith("image/");
export const isVideo = (item: Item) => item.mime.startsWith("video/");
export const isText = (item: Item) =>
  item.mime.startsWith("text/") || ["application/json", "application/xml"].includes(item.mime);

const pretend = import.meta.env.DEV ? new URLSearchParams(location.search).get("platform") : null;
export const mac = pretend ? pretend === "macos" : navigator.userAgent.includes("Mac");
export const shortcut = (key: string) => (mac ? `⌘${key}` : `Ctrl+${key}`);
