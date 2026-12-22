import { Wordmark } from "../src/brand/Wordmark";

const repository = "https://github.com/kushagra-18/snugg";

const columns: [string, [string, string][]][] = [
  ["Snugg", [["Download", "/#get"], ["What Google sees", "/#google"], ["How it works", "/#tour"], ["Limits", "/#limits"]]],
  ["Help", [["Questions", "/help"], ["Contact", "/help#contact"], ["Report a problem", `${repository}/issues`], ["Releases", `${repository}/releases`]]],
  ["Trust", [["Privacy", "/privacy"], ["Terms", "/terms"], ["Security", "/security"], ["Source code", repository]]],
];

/** On every page. The written pages get it as plain HTML when they're built. */
export const Footer = () => (
  <footer className="foot wide">
    <div className="foot-about">
      <a href="/" aria-label="Snugg, home"><Wordmark height={27} /></a>
      <p>Your private things, kept safe. The app has no account, no tracking and no server of ours.</p>
    </div>
    {columns.map(([title, links]) => (
      <nav key={title} aria-label={title}>
        <h2>{title}</h2>
        <ul>{links.map(([label, to]) => <li key={label}><a href={to}>{label}</a></li>)}</ul>
      </nav>
    ))}
    <p className="foot-end">
      Free software under the <a href={`${repository}/blob/main/LICENSE`}>GPL-3.0</a>. Google Drive is a trademark of
      Google LLC. Snugg isn't made or endorsed by Google.
    </p>
  </footer>
);
