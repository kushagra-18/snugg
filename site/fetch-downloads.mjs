// Copies the newest release's installers here, so the page can offer them
// without sending people to GitHub. Needs the `gh` command, signed in.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

/** What each installer is for, by the end of its name. */
const kinds = [
  [/aarch64\.dmg$/, "mac-arm"],
  [/x64\.dmg$/, "mac-intel"],
  [/setup\.exe$/, "windows"],
  [/\.msi$/, "windows-msi"],
  [/\.AppImage$/, "linux"],
  [/\.deb$/, "linux-deb"],
  [/\.rpm$/, "linux-rpm"],
];

const tag = process.argv[2] ?? JSON.parse(gh("release", "list", "--limit", "1", "--json", "tagName"))[0]?.tagName;
if (!tag) throw new Error("There is no release yet.");

const fresh = here("./public/downloads.new");
rmSync(fresh, { recursive: true, force: true });
mkdirSync(fresh, { recursive: true });
const patterns = ["*.dmg", "*.exe", "*.msi", "*.AppImage", "*.deb", "*.rpm", "SHA256SUMS.txt"];
gh("release", "download", tag, "--dir", fresh, ...patterns.flatMap((p) => ["--pattern", p]));

const sums = new Map(
  readFileSync(`${fresh}/SHA256SUMS.txt`, "utf8").trim().split("\n").map((l) => [l.slice(66).trim(), l.slice(0, 64)]),
);
const names = readdirSync(fresh);
const files = kinds.map(([ending, kind]) => {
  const name = names.find((n) => ending.test(n));
  if (!name) throw new Error(`${tag} has no installer for ${kind}.`);
  const data = readFileSync(`${fresh}/${name}`);
  if (createHash("sha256").update(data).digest("hex") !== sums.get(name)) throw new Error(`${name} doesn't match its checksum.`);
  return { kind, name, size: data.length };
});

const place = here("./public/downloads");
rmSync(place, { recursive: true, force: true });
renameSync(fresh, place);
writeFileSync(here("./downloads.json"), `${JSON.stringify({ version: tag.replace(/^v/, ""), files }, null, 2)}\n`);
console.log(files.map((f) => `${f.kind.padEnd(12)} ${f.name}`).join("\n"));
