import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { toast } from "sonner";
import { api, type DealerStatus, type PricePoint, type SessionReport } from "./api";
import { Logo } from "./brand";
import { linkProps } from "./route";
import { useLive, useNow } from "./useLive";

const usd = (n: number, d = 2) => `$${n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const pct = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(2)}%`;
const pad = (n: number) => String(n).padStart(2, "0");
const change = (r: SessionReport) => (r.reference.previousClose ? ((r.reference.price - r.reference.previousClose) / r.reference.previousClose) * 100 : null);

function countdown(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return { d: Math.floor(s / 86400), clock: `${pad(Math.floor((s % 86400) / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` };
}

/** True once the element has scrolled into view, so each animation starts when someone can see it. */
function useInView<T extends Element>() {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || inView) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setInView(true), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, [inView]);
  return [ref, inView] as const;
}

/** Counts up to a live number once visible. */
function CountUp({ value, format, run }: { value: number | null; format: (n: number) => string; run: boolean }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!run || value == null) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setShown(value);
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / 1400);
      setShown(value * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, run]);
  return <>{value == null ? "—" : format(shown)}</>;
}

/* ---------- Hero: the closing bell, drawn in 3D ---------- */

const W = 640, H = 400, X0 = 24, XB = 372, XE = 612, YT = 70, YB = 320;

function heroPath(points: PricePoint[]) {
  // The last stretch of real prints, by index so overnight gaps don't stretch the line.
  const pts = points.slice(-160).map((p) => p.p);
  if (pts.length < 12) return null;
  const lo = Math.min(...pts), hi = Math.max(...pts);
  const span = hi - lo || hi * 0.01;
  const xy = pts.map((p, i) => [X0 + (i / (pts.length - 1)) * (XB - X0), YB - 20 - ((p - lo) / span) * (YB - YT - 70)] as const);
  return { d: xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" "), y: xy[xy.length - 1][1] };
}

// Decorative stand-in while the desk's history loads; no prices are shown with it.
const FALLBACK = (() => {
  const xy: [number, number][] = [];
  for (let i = 0; i <= 60; i++) xy.push([X0 + (i / 60) * (XB - X0), 210 - 46 * Math.sin(i / 7) - 16 * Math.sin(i / 2.3) + i * 0.5]);
  return { d: xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" "), y: xy[xy.length - 1][1] };
})();

function Hero3D({ symbol, history, report, row }: { symbol?: string; history: PricePoint[]; report?: SessionReport; row?: DealerStatus["symbols"][number] }) {
  const stage = useRef<HTMLDivElement>(null);
  const real = useMemo(() => heroPath(history), [history]);
  const path = real ?? FALLBACK;
  const y = path.y;
  const cone = useMemo(() => {
    const up: string[] = [], dn: string[] = [];
    for (let i = 0; i <= 32; i++) {
      const x = XB + (i / 32) * (XE - XB), w = 4 + 74 * Math.sqrt(i / 32);
      up.push(`${x.toFixed(1)},${(y - w).toFixed(1)}`);
      dn.push(`${x.toFixed(1)},${(y + w).toFixed(1)}`);
    }
    return { poly: `${up.join(" ")} ${[...dn].reverse().join(" ")}`, up: up.join(" "), dn: dn.join(" ") };
  }, [y]);

  // Tilt toward the pointer: the card has depth (grid behind, labels in front).
  const onMove = (e: React.PointerEvent) => {
    const el = stage.current;
    if (!el || e.pointerType !== "mouse") return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--rx", `${(((e.clientY - r.top) / r.height) - 0.5) * -10 + 6}deg`);
    el.style.setProperty("--ry", `${(((e.clientX - r.left) / r.width) - 0.5) * 16 - 12}deg`);
  };
  const onLeave = () => {
    stage.current?.style.removeProperty("--rx");
    stage.current?.style.removeProperty("--ry");
  };

  return (
    <div className="h3d" ref={stage} onPointerMove={onMove} onPointerLeave={onLeave} aria-hidden="true">
      <div className="h3d-card" key={real ? "real" : "stand-in"}>
        <svg className="h3d-grid" viewBox={`0 0 ${W} ${H}`}>
          {[110, 170, 230, 290].map((gy) => <line key={gy} x1={X0} x2={XE} y1={gy} y2={gy} />)}
          <rect x={XB} y={YT - 40} width={XE - XB} height={YB - YT + 60} rx="10" className="h3d-night" />
        </svg>
        <svg className="h3d-main" viewBox={`0 0 ${W} ${H}`}>
          <polygon points={cone.poly} className="h3d-band" />
          <polyline points={cone.up} className="h3d-edge" pathLength={1} />
          <polyline points={cone.dn} className="h3d-edge" pathLength={1} />
          <path d={path.d} className="h3d-price" pathLength={1} />
          <line x1={XB} x2={XE} y1={y} y2={y} className="h3d-held" pathLength={1} />
          <line x1={XB} x2={XB} y1={YT - 40} y2={YB + 20} className="h3d-bellline" />
          <circle cx={XB} cy={y} r="5" className="h3d-dot" />
        </svg>
        <div className="h3d-bell" style={{ left: `${(XB / W) * 100}%`, top: `${((YT - 40) / H) * 100}%` }}>
          <svg viewBox="0 0 32 32" width="28" height="28"><path d="M16 4.5c-4.6 0-7.5 3.6-7.5 8.1v5.3l-2.7 3.6h20.4l-2.7-3.6v-5.3c0-4.5-2.9-8.1-7.5-8.1z" /><circle cx="16" cy="26" r="2.6" /></svg>
        </div>
        <span className="h3d-tag h3d-open" style={{ left: `${(X0 / W) * 100}%`, top: `${((YB + 34) / H) * 100}%` }}>{real && symbol ? `m${symbol}, exchange open` : "Exchange open"}</span>
        <span className="h3d-tag h3d-closed" style={{ left: `${((XB + 12) / W) * 100}%`, top: `${((YB + 34) / H) * 100}%` }}>Closed: the desk keeps quoting</span>
        {real && report && <span className="h3d-tag h3d-last num" style={{ left: `${(XB / W) * 100}%`, top: `${(y / H) * 100}%` }}>{usd(report.reference.price)}</span>}
        {real && row?.ask != null && <span className="h3d-tag h3d-quote num" style={{ right: "1%", top: `${((y - 80) / H) * 100}%` }}>ask {usd(row.ask)}</span>}
        {real && row?.bid != null && <span className="h3d-tag h3d-quote num" style={{ right: "1%", top: `${((y + 80) / H) * 100}%` }}>bid {usd(row.bid)}</span>}
      </div>
    </div>
  );
}

/* ---------- How it works: three small looping scenes ---------- */

const SceneHold = () => (
  <svg viewBox="0 0 200 120" className="scene scene-hold" aria-hidden="true">
    <path d="M10,82 L30,72 L48,78 L66,58 L84,66 L100,52" pathLength={1} className="s-line" />
    <line x1="100" x2="190" y1="52" y2="52" pathLength={1} className="s-held" />
    <line x1="100" x2="100" y1="14" y2="106" className="s-bell" />
    <circle cx="100" cy="52" r="4.5" className="s-dot" />
  </svg>
);
const SceneWiden = () => (
  <svg viewBox="0 0 200 120" className="scene scene-widen" aria-hidden="true">
    <g className="s-cone">
      <path d="M30,60 C80,40 130,22 190,14 L190,106 C130,98 80,80 30,60 Z" className="s-band" />
      <path d="M30,60 C80,40 130,22 190,14" className="s-edge" />
      <path d="M30,60 C80,80 130,98 190,106" className="s-edge" />
    </g>
    <line x1="30" x2="190" y1="60" y2="60" className="s-mid" />
    <circle cx="30" cy="60" r="4.5" className="s-dot" />
  </svg>
);
const SceneSettle = () => (
  <svg viewBox="0 0 200 120" className="scene scene-settle" aria-hidden="true">
    <rect x="8" y="36" width="48" height="48" rx="14" className="s-party" />
    <rect x="144" y="36" width="48" height="48" rx="14" className="s-party" />
    <circle cx="32" cy="60" r="10" className="s-coin s-usd" />
    <circle cx="168" cy="60" r="10" className="s-coin s-stock" />
    <path d="M86,62 l10,10 l20,-22" className="s-check" pathLength={1} />
  </svg>
);

const STEPS = [
  { Scene: SceneHold, title: "Holds the last real price", body: "The exchange closes. The price freezes." },
  { Scene: SceneWiden, title: "Widens with the gap", body: "The quote opens with the square root of time." },
  { Scene: SceneSettle, title: "Settles in one transaction", body: "Both legs on Hedera, or neither." },
];

/* ---------- Page ---------- */

export function Landing() {
  const now = useNow(1000);
  const market = useLive(api.market, 15_000);
  const dealer = useLive(api.dealer, 15_000);
  const pnl = useLive(api.pnl, 60_000);
  const net = useLive(api.network, 300_000);
  const x402 = useLive(api.x402, 300_000);
  const [history, setHistory] = useState<PricePoint[]>([]);
  const [stepsRef, stepsIn] = useInView<HTMLOListElement>();
  const [statsRef, statsIn] = useInView<HTMLDListElement>();

  useEffect(() => {
    document.title = "ClosedBell: tokenized stocks, traded when the exchange is closed";
  }, []);

  const reports = (market.data ?? []).filter((r) => !r.error);
  const open = reports.some((r) => r.cashOpen);
  const next = reports.find((r) => r.nextCashChange)?.nextCashChange;
  const t = next ? countdown(Date.parse(next.at) - now.getTime()) : null;
  const mover = [...reports].sort((a, b) => Math.abs(change(b) ?? 0) - Math.abs(change(a) ?? 0))[0];
  const moverSym = mover?.symbol;
  const row = dealer.data?.symbols.find((s) => s.symbol === moverSym);

  useEffect(() => {
    if (!moverSym) return;
    let live = true;
    api.history(moverSym).then((pts) => live && setHistory(pts)).catch(() => {});
    return () => void (live = false);
  }, [moverSym]);

  const network = net.data?.network ?? "testnet";
  const tradeHref = moverSym ? `/trade/${moverSym}` : "/trade";
  const p = pnl.data;
  const signalHbar = x402.data ? Number(x402.data.signal.priceTinybars) / 1e8 : null;
  const origin = typeof location !== "undefined" ? location.origin : "";
  const curl = `curl ${origin}/api/quote \\\n  -H 'content-type: application/json' \\\n  -d '{"symbol":"NVDA","side":"buy","sizeUsd":100}'`;
  const tape = reports.map((r) => ({ r, d: dealer.data?.symbols.find((s) => s.symbol === r.symbol) }));
  const clock = t ? (t.d > 0 ? `${t.d}d ${t.clock}` : t.clock) : null;
  const deskDown = !!market.error && !market.data;

  return (
    <div className="landing lx">
      <header className="l-top">
        <a className="brand" {...linkProps("/")}><Logo /><span>ClosedBell</span></a>
        <nav className="l-nav" aria-label="Sections">
          <a href="#how">How it works</a>
          <a href="#agents">For agents</a>
          <a {...linkProps("/books")}>Books</a>
        </nav>
        <a className="btn-primary l-cta" {...linkProps("/trade")}>Open the desk</a>
      </header>

      <main>
        <section className="lx-hero">
          <div className="lx-copy">
            <p className="lx-clock">
              <i className={`live-dot${open ? " is-live" : ""}`} />
              {deskDown ? "Desk reconnecting" : <>{open ? "Exchange open, closes in " : "Exchange closed, opens in "}<b className="num">{clock ?? "—"}</b></>}
            </p>
            <h1>The market closes.<br />The desk doesn't.</h1>
            <p className="lx-sub">Firm quotes on tokenized US stocks, nights and weekends. Settled on Hedera.</p>
            <div className="l-actions">
              <a className="btn-primary" {...linkProps(tradeHref)}>{moverSym ? `Trade m${moverSym}` : "Start trading"}</a>
              <a className="btn-secondary" href="#how">How it works</a>
            </div>
          </div>
          <Hero3D symbol={moverSym} history={history} report={mover} row={row} />
        </section>

        {tape.length > 0 && (
        <div className="lx-tape" aria-label="Live desk quotes">
          {(
            <div className="lx-tape-track">
              {[0, 1].map((copy) => (
                <ul key={copy} aria-hidden={copy === 1 || undefined}>
                  {tape.map(({ r, d }) => {
                    const ch = change(r);
                    return (
                      <li key={r.symbol}>
                        <a {...linkProps(`/trade/${r.symbol}`)} tabIndex={copy ? -1 : undefined}>
                          <b>m{r.symbol}</b>
                          <span className="num">{usd(r.reference.price)}</span>
                          {ch != null && <span className={`num ${ch >= 0 ? "up" : "down"}`}>{pct(ch)}</span>}
                          {d?.halfSpreadBps != null && <span className="num lx-spread">±{(d.halfSpreadBps / 100).toFixed(2)}%</span>}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              ))}
            </div>
          )}
        </div>
        )}

        <section className="lx-section" id="how">
          <h2>How it works</h2>
          <ol className={`lx-steps${stepsIn ? " in" : ""}`} ref={stepsRef}>
            {STEPS.map(({ Scene, title, body }, i) => (
              <li key={title} style={{ "--i": i } as CSSProperties}>
                <Scene />
                <h3>{title}</h3>
                <p>{body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="lx-section" hidden={!p}>
          <dl className="lx-stats" ref={statsRef}>
            <div><dt>Trades settled</dt><dd className="num"><CountUp run={statsIn} value={p ? p.fills.length : null} format={(n) => Math.round(n).toString()} /></dd></div>
            <div><dt>Spread earned</dt><dd className="num"><CountUp run={statsIn} value={p ? p.spreadEarnedUsd : null} format={(n) => usd(n)} /></dd></div>
            <div><dt>Book value</dt><dd className="num"><CountUp run={statsIn} value={p ? p.bookValueUsd : null} format={(n) => usd(n, 0)} /></dd></div>
            <div><dt>Signals sold to agents</dt><dd className="num"><CountUp run={statsIn} value={p ? p.serviceSales : null} format={(n) => Math.round(n).toString()} /></dd></div>
          </dl>
          {net.data && (
            <p className="lx-proof">
              All of it is on Hedera:{" "}
              <a href={`https://hashscan.io/${network}/account/${net.data.vault}`} target="_blank" rel="noreferrer">vault</a>
              {net.data.hcsTopic && <>, <a href={`https://hashscan.io/${network}/topic/${net.data.hcsTopic}`} target="_blank" rel="noreferrer">decisions</a></>}
              {net.data.ledgerTopic && <>, <a href={`https://hashscan.io/${network}/topic/${net.data.ledgerTopic}`} target="_blank" rel="noreferrer">hourly books</a></>}.
            </p>
          )}
        </section>

        <section className="lx-section lx-agents" id="agents">
          <div>
            <h2>Built for agents too</h2>
            <p className="lx-sub">Same quotes over HTTP and MCP.{signalHbar != null && ` The risk signal costs ${signalHbar} HBAR a call over x402.`}</p>
            <p className="l-links">
              <a href="/llms.txt" target="_blank" rel="noreferrer">llms.txt</a>
              <a href="/.well-known/agent.json" target="_blank" rel="noreferrer">Agent card</a>
            </p>
          </div>
          <div className="l-code">
            <pre><code>{curl}</code></pre>
            <button className="copy" onClick={() => { void navigator.clipboard?.writeText(curl); toast("Copied"); }}>Copy</button>
          </div>
        </section>

        <section className="lx-final">
          {clock ? (
            <>
              <p className="lx-final-clock num">{clock}</p>
              <h2>{open ? "until the close. Then the desk keeps quoting." : "until the open. The desk is quoting now."}</h2>
            </>
          ) : <h2 className="lx-final-solo">Nights, weekends, holidays. The desk quotes through all of them.</h2>}
          <a className="btn-primary" {...linkProps(tradeHref)}>{moverSym ? `Trade m${moverSym}` : "Start trading"}</a>
        </section>
      </main>

      <footer className="l-foot">
        <span>Hedera {network}. Test stock tokens priced from live markets. Not investment advice.</span>
        <span className="l-foot-links">
          <a {...linkProps("/trade")}>Trade</a>
          <a {...linkProps("/vault")}>Vault</a>
          <a {...linkProps("/books")}>Books</a>
          <a {...linkProps("/activity")}>Activity</a>
        </span>
      </footer>
    </div>
  );
}
