import { Wordmark } from "../src/brand/Wordmark";
import { GitHub, github as repository } from "./GitHub";

const columns: [string, [string, string][]][] = [
  ["Snugg", [["Download", "/#get"], ["Sync", "/#sync"], ["What Google sees", "/#google"], ["How it works", "/#tour"], ["Limits", "/#limits"]]],
  ["Help", [["Questions", "/help"], ["Contact", "/help#contact"], ["Report a problem", `${repository}/issues`], ["Releases", `${repository}/releases`]]],
  ["Trust", [["Privacy", "/privacy"], ["Terms", "/terms"], ["Security", "/security"], ["Source code", repository]]],
];

/** On every page. The written pages get it as plain HTML when they're built. */
export const Footer = () => (
  <footer className="foot wide">
    <div className="foot-about">
      <a href="/" aria-label="Snugg, home"><Wordmark height={27} /></a>
      <p>Your private things, kept safe. The app has no account, no tracking and no server of ours.</p>
      <a className="github" href={repository}><GitHub /> Snugg on GitHub</a>
    </div>
    {columns.map(([title, links]) => (
      <nav key={title} aria-label={title}>
        <h2>{title}</h2>
        <ul>{links.map(([label, to]) => <li key={label}><a href={to}>{label}</a></li>)}</ul>
      </nav>
    ))}
    <p className="foot-end">
      Open source under the <a href={`${repository}#license`}>GPL-3.0</a>. Google Drive is a trademark of
      Google LLC. Snugg isn't made or endorsed by Google.
    </p>
  </footer>
);
