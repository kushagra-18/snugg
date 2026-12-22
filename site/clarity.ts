import type { Plugin } from "vite";

const project = "zx6m1hw7mf";

// Microsoft's own snippet, then a request to set no cookies and share nothing with ads.
const script = `
    (function(c,l,a,r,i,t,y){
        c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
        t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
        y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
    })(window, document, "clarity", "script", "${project}");
    window.clarity("consentv2", { ad_Storage: "denied", analytics_Storage: "denied" });
`;

/**
 * Microsoft Clarity, on the public website only and never in the app. The demo
 * is left out, because people may type into it. site/privacy.html describes this.
 */
export const clarity = (): Plugin => ({
  name: "snugg-clarity",
  transformIndexHtml: (_, { path }) =>
    path.endsWith("/demo.html") ? [] : [{ tag: "script", children: script, injectTo: "head" }],
});
