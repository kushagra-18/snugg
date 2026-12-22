import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig(({ command }) => ({
  root: here("."),
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: { port: 7777, strictPort: true, host: "localhost", fs: { allow: [here("..")] } },
  preview: { port: 7777, strictPort: true, host: "localhost" },
  // The demo is the real interface on the pretend vault, which app builds drop.
  define: command === "build" ? { "import.meta.env.DEV": "true" } : {},
  build: {
    target: "es2022",
    outDir: here("../dist-site"),
    emptyOutDir: true,
    chunkSizeWarningLimit: 800,
    rolldownOptions: { input: [here("index.html"), here("demo.html")] },
  },
}));
