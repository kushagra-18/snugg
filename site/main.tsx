import "../src/styles.css";
import "@fontsource-variable/gabarito";
import "@fontsource-variable/hanken-grotesk";
import "./site.css";

import { ArrowRight, Pause, Play } from "lucide-react";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { Wordmark } from "../src/brand/Wordmark";
import { chapters, Film, LENGTH } from "../src/screens/Film";
import { Burrow } from "./Burrow";
import { Downloads, HeroDownload } from "./Downloads";
import { Footer } from "./Footer";
import { GitHub, github } from "./GitHub";
import { still, useScroll, useSeen } from "./hooks";
import { Nib } from "./Nib";
import { Ground, Hazel, Meadow, Nest, Thicket, Wall } from "./scenery";
import { Sealed } from "./Sealed";
import { Sync } from "./Sync";

/** Set VITE_REPOSITORY when the code has a public home. */
const repository: string | undefined = import.meta.env.VITE_REPOSITORY;

function Nav() {
  const [stuck, setStuck] = useState(false);
  useScroll(() => setStuck(scrollY > 40));
  return (
    <header className={`nav ${stuck ? "stuck" : ""}`}>
      <a href="#top" aria-label="Snugg, back to the top"><Wordmark height={27} /></a>
      <nav aria-label="Page">
        <a href="#sync">Sync</a>
        <a href="#google">What Google sees</a>
        <a href="#tour">How it works</a>
        <a href="#limits">Limits</a>
        <a className="github" href={github}><GitHub size={18} /> GitHub</a>
      </nav>
      <a className="github only-narrow" href={github} aria-label="Snugg on GitHub"><GitHub /></a>
      <a className="press small" href="#get">Get Snugg</a>
    </header>
  );
}


// Online, the demo comes from the site's other address. Browsers keep the two
// apart, so the page's Clarity script can't see what anyone types in the demo.
const demo = import.meta.env.VITE_REPOSITORY
  ? `https://${location.hostname.startsWith("www.") ? "" : "www."}snugg.site/demo?theme=light`
  : "./demo.html?theme=light";

/** The real interface on a pretend vault, drawn at full size and scaled. */
function Demo() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1160);
  // A phone gets the app's narrow layout, so there's something to read.
  const [wide, tall] = width < 700 ? [760, 640] : [1160, 710];
  const scale = width / wide;
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="window" id="demo">
      <Nib size={210} className="on-top" />
      <div ref={box} className="screen" style={{ height: tall * scale }}>
        <iframe data-clarity-mask="true" src={demo} title="Snugg with a pretend vault. Try it." width={wide} height={tall} style={{ transform: `scale(${scale})` }} />
        <span className="lights" aria-hidden="true" style={{ transform: `scale(${scale})` }}><i /><i /><i /></span>
      </div>
    </div>
  );
}

function Hero() {
  const branch = useRef<HTMLDivElement>(null);
  const meadow = useRef<HTMLDivElement>(null);
  useScroll(() => {
    if (still() || scrollY > 1400) return;
    branch.current!.style.transform = `translate3d(0, ${scrollY * -0.12}px, 0)`;
    meadow.current!.style.transform = `translate3d(0, ${scrollY * 0.16}px, 0)`;
  });
  return (
    <section className="hero" id="top">
      <div className="view" ref={meadow}><Meadow /></div>
      <div className="wide">
        <div className="opening">
          <h1>Your private things, kept safe</h1>
          <p>
            Snugg locks up your files, photos, notes and passwords, then keeps them in step on all your
            computers through your own Google Drive. Google can't read any of it.
          </p>
          <div className="actions">
            <HeroDownload />
            <a className="text" href="#tour">Watch the tour <ArrowRight size={17} /></a>
          </div>
          <p className="soon">For macOS, Windows and Linux. iPhone and Android are coming soon.</p>
          <a className="github" href={github}><GitHub /> Free and open source on GitHub</a>
        </div>
        <Demo />
        <p className="aside">This is the real interface with a pretend vault. Click around.</p>
      </div>
      <Thicket side="left" />
      <Thicket side="right" />
      <div className="branch" ref={branch}><Hazel /></div>
    </section>
  );
}

function Tour() {
  const box = useRef<HTMLDivElement>(null);
  const seen = useSeen(box, 0.5);
  const [t, setT] = useState(() => (still() ? 4 : 0));
  const [paused, setPaused] = useState(still);
  const running = seen && !paused;
  useEffect(() => {
    if (!running) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const passed = Math.min(0.1, (now - last) / 1000);
      last = now;
      // Rests a moment at the end, then starts over.
      setT((t) => (t > LENGTH + 2.5 ? 0 : t + passed));
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [running]);
  const current = chapters.findLastIndex((c) => c.at <= t);
  return (
    <section className="tour wide" id="tour">
      <h2>The whole idea in half&nbsp;a&nbsp;minute</h2>
      <div className="stage" ref={box}>
        <Film t={Math.min(t, LENGTH)} />
        <button type="button" aria-label={paused ? "Play" : "Pause"} onClick={() => setPaused(!paused)}>
          {paused ? <Play size={17} fill="currentColor" /> : <Pause size={17} fill="currentColor" />}
        </button>
      </div>
      <ol>
        {chapters.map((c, n) => {
          const end = chapters[n + 1]?.at ?? LENGTH;
          const done = Math.min(1, Math.max(0, (t - c.at) / (end - c.at)));
          return (
            <li key={c.at}>
              <button type="button" aria-current={n === current ? "step" : undefined} onClick={() => setT(still() ? end - 0.7 : c.at)}>
                <i><b style={{ width: `${done * 100}%` }} /></i>
                {c.title}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const limits: [string, string][] = [
  ["Bring back a lost password", "You get a recovery key when you make a vault. Lose both and nobody can open it, including us."],
  ["Protect a computer that's already infected", "Malware running as you can see what you see while the vault is open."],
  ["Promise it's flawless", "It's version 0.3, and nobody independent has audited it. Keep another copy of anything you can't lose."],
  ["Replace a backup", "Deleting something on one computer deletes it on the others. Snugg makes encrypted backups to any folder."],
];

function Get() {
  return (
    <section className="get" id="get">
      <Wall at="50%" />
      <h2>Move in</h2>
      <p>Free, and there's no account to make. Pick your computer.</p>
      <Downloads />
      {repository && <a className="text source" href={repository}>Source code <ArrowRight size={17} /></a>}
      <Nest><Nib size={300} /></Nest>
    </section>
  );
}

function Page() {
  // Links from the other pages arrive before there's anything to scroll to.
  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: "instant" });
  }, []);
  return (
    <>
      <Nav />
      <main>
        <Hero />
        <Sync />
        <section className="google wide" id="google">
          <div className="heading">
            <h2>Google Drive holds it.<br /><span>It can't read it.</span></h2>
            <p>
              Names, contents and thumbnails are encrypted before anything leaves your computer. Even
              sizes are rounded up. Drag the seam to compare.
            </p>
          </div>
          <Sealed />
        </section>
        <Tour />
        <div className="under">
          <Ground />
          <div className="wide">
            <h2 className="below">Down here, it works without&nbsp;the internet</h2>
            <Burrow>
              <section className="limits" id="limits" data-stop>
                <Wall at="82%" />
                <h2>What Snugg can't do</h2>
                <dl>
                  {limits.map(([what, why]) => (
                    <div key={what}><dt>{what}</dt><dd>{why}</dd></div>
                  ))}
                </dl>
              </section>
              <Get />
            </Burrow>
          </div>
          <Footer />
        </div>
      </main>
    </>
  );
}

createRoot(document.getElementById("page")!).render(<StrictMode><Page /></StrictMode>);
