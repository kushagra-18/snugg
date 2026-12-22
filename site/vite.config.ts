import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { clarity } from "./clarity";
import downloads from "./downloads.json" with { type: "json" };
import { written } from "./written";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const pages = ["index", "demo", "privacy", "terms", "security", "help", "404"];

const repository = "https://github.com/kushagra-18/snugg";
// The public page hands out GitHub's copies of the installers instead of its own.
const online = {
  "import.meta.env.VITE_REPOSITORY": JSON.stringify(repository),
  "import.meta.env.VITE_DOWNLOADS": JSON.stringify(`${repository}/releases/download/v${downloads.version}`),
};

export default defineConfig(({ command, mode }) => ({
  root: here("."),
  // Online: the share image and the files search engines read. Here: the installers.
  publicDir: here(mode === "online" ? "static" : "public"),
  plugins: [react(), tailwindcss(), written(), mode === "online" && clarity()],
  clearScreen: false,
  server: { port: 7777, strictPort: true, host: "localhost", fs: { allow: [here("..")] } },
  preview: { port: 7777, strictPort: true, host: "localhost" },
  // The demo is the real interface on the pretend vault, which app builds drop.
  define: {
    ...(command === "build" && { "import.meta.env.DEV": "true" }),
    ...(mode === "online" && online),
  },
  build: {
    target: "es2022",
    outDir: here("../dist-site"),
    emptyOutDir: true,
    chunkSizeWarningLimit: 800,
    rolldownOptions: { input: pages.map((page) => here(`${page}.html`)) },
  },
}));
