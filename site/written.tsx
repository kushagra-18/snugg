import { renderToStaticMarkup } from "react-dom/server";
import type { Plugin } from "vite";

import { Wordmark } from "../src/brand/Wordmark";
import { Footer } from "./Footer";

const Top = () => (
  <header className="nav stuck">
    <a href="/" aria-label="Snugg, home"><Wordmark height={27} /></a>
    <nav aria-label="Pages">
      <a href="/privacy">Privacy</a>
      <a href="/terms">Terms</a>
      <a href="/security">Security</a>
      <a href="/help">Help</a>
    </nav>
    <a className="press small" href="/#get">Get Snugg</a>
  </header>
);

const pick = (html: string, pattern: RegExp) => html.match(pattern)?.[1] ?? "";

/**
 * Privacy, terms and the like are plain HTML, so they can be read without
 * scripts. This adds what they share: the top, the footer, a contents list made
 * from the headings, and the tags for search engines.
 */
export const written = (): Plugin => ({
  name: "snugg-written-pages",
  transformIndexHtml: {
    order: "pre",
    handler(html, { path }) {
      if (!html.includes("<!-- top -->")) return;
      const title = pick(html, /<title>(.*?)<\/title>/);
      const description = pick(html, /name="description" content="(.*?)"/);
      const address = `https://snugg.site${path.replace(/\.html$/, "")}`;
      const contents = [...html.matchAll(/<h2 id="(.*?)">(.*?)<\/h2>/g)];
      const meta = (property: string, content: string) => ({ tag: "meta", attrs: { property, content }, injectTo: "head" as const });
      return {
        html: html
          .replace("<!-- top -->", renderToStaticMarkup(<Top />))
          .replace("<!-- footer -->", `<div class="earth">${renderToStaticMarkup(<Footer />)}</div>`)
          .replace(
            "<!-- contents -->",
            `<nav class="toc" aria-label="On this page"><ol>${contents.map(([, id, text]) => `<li><a href="#${id}">${text}</a></li>`).join("")}</ol></nav>`,
          ),
        tags: html.includes('content="noindex"') ? [] : [
          { tag: "link", attrs: { rel: "canonical", href: address }, injectTo: "head" },
          meta("og:type", "website"),
          meta("og:site_name", "Snugg"),
          meta("og:url", address),
          meta("og:title", title),
          meta("og:description", description),
          meta("og:image", "https://snugg.site/share.png"),
          { tag: "meta", attrs: { name: "twitter:card", content: "summary_large_image" }, injectTo: "head" },
        ],
      };
    },
  },
});
