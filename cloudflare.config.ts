import { defineConfig } from "cf/config";

/** The landing page. `pnpm site:deploy` builds it and puts it online. */
export default defineConfig({
  worker: {
    name: "snugg",
    compatibilityDate: "2026-12-01",
    domains: ["snugg.site", "www.snugg.site"],
    workersDev: false,
    assets: { notFoundHandling: "404-page" },
  },
});
