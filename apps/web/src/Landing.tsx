import { useEffect } from "react";
import { toast } from "sonner";
import { api, type DealerStatus, type SessionReport } from "./api";
import { NAMES } from "./names";
import { Logo } from "./brand";
import { useLive, useNow } from "./useLive";
import { linkProps } from "./route";

const pct = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(2)}%`;
const usd = (n: number, d = 2) => `$${n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const pad = (n: number) => String(n).padStart(2, "0");

/** "2d 08:14:32" style countdown: the hero's clock. */
function countdown(ms: number) {
  if (ms <= 0) return { days: 0, clock: "00:00:00" };
  const s = Math.floor(ms / 1000);
  const days = Math.floor(s / 86400);
  return { days, clock: `${pad(Math.floor((s % 86400) / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` };
}

function change(r: SessionReport) {
  const prev = r.reference.previousClose;
  return prev ? ((r.reference.price - prev) / prev) * 100 : null;
}

function Board({ reports, dealer }: { reports: SessionReport[]; dealer: DealerStatus | null }) {
  const rows = reports.map((r) => ({ r, d: dealer?.symbols.find((s) => s.symbol === r.symbol) }));
  return (
    <table className="board">
      <caption className="sr-only">Live desk quotes</caption>
      <thead>
        <tr>
          <th scope="col">Token</th>
          <th scope="col" className="r">Last print</th>
          <th scope="col" className="r">Desk bid</th>
          <th scope="col" className="r">Desk ask</th>
          <th scope="col" className="r board-spread">Spread</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0
          ? Array.from({ length: 8 }, (_, i) => (
              <tr key={i} className="board-skeleton"><td colSpan={5}><span className="sk sk-line" /></td></tr>
            ))
          : rows.map(({ r, d }) => {
              const ch = change(r);
              return (
                <tr key={r.symbol}>
                  <td>
                    <a className="board-sym" {...linkProps(`/trade/${r.symbol}`)}>
                      <b>m{r.symbol}</b> <span>{NAMES[r.symbol]}</span>
                    </a>
                  </td>
                  <td className="r num">
                    {usd(r.reference.price)}
                    {ch != null && <span className={`board-ch ${ch >= 0 ? "up" : "down"}`}>{pct(ch)}</span>}
                  </td>
                  <td className="r num">{d?.bid != null ? usd(d.bid) : "—"}</td>
                  <td className="r num">{d?.ask != null ? usd(d.ask) : "—"}</td>
                  <td className="r num board-spread">{d?.halfSpreadBps != null ? `±${(d.halfSpreadBps / 100).toFixed(2)}%` : d?.riskMode === "paused" ? "paused" : "—"}</td>
                </tr>
              );
            })}
      </tbody>
    </table>
  );
}

/** Diagram, not data: a price line up to the close, then the quote band opening with the square root of time. */
function Cone() {
  const W = 520, H = 220, x0 = 230;
  const line = "M10,120 L40,112 L62,118 L88,104 L110,110 L134,96 L158,102 L182,92 L206,98 L230,94";
  const up: string[] = [], down: string[] = [];
  for (let i = 0; i <= 40; i++) {
    const x = x0 + (i / 40) * (W - x0 - 20);
    const w = 6 + 62 * Math.sqrt(i / 40);
    up.push(`${x.toFixed(1)},${(94 - w).toFixed(1)}`);
    down.push(`${x.toFixed(1)},${(94 + w).toFixed(1)}`);
  }
  return (
    <figure className="cone">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Diagram: while the exchange is open the desk quotes tight around the live price; after the close its bid and ask open out with the square root of the time since the last real print.">
        <rect x={x0} y="8" width={W - x0 - 20} height={H - 40} className="cone-closed" />
        <polygon points={`${up.join(" ")} ${down.reverse().join(" ")}`} className="cone-band" />
        <polyline points={up.join(" ")} className="cone-edge" />
        <path d={line} className="cone-price" />
        <line x1={x0} x2={W - 20} y1="94" y2="94" className="cone-held" />
        <circle cx={x0} cy="94" r="4" className="cone-dot" />
        <text x="10" y={H - 10} className="cone-label">Exchange open: live price, tight quote</text>
        <text x={x0 + 8} y={H - 10} className="cone-label">Closed: band grows with √time</text>
      </svg>
    </figure>
  );
}

export function Landing() {
  const now = useNow(1000);
  const market = useLive(api.market, 15_000);
  const dealer = useLive(api.dealer, 15_000);
  const pnl = useLive(api.pnl, 60_000);
  const net = useLive(api.network, 300_000);
  const nav = useLive(api.vault, 60_000);
  const x402 = useLive(api.x402, 300_000);
  const id = useLive(api.identity, 300_000);

  useEffect(() => {
    document.title = "ClosedBell: a dealer for tokenized stocks when the exchange is closed";
  }, []);

  const reports = (market.data ?? []).filter((r) => !r.error);
  const open = reports.some((r) => r.cashOpen);
  const next = reports.find((r) => r.nextCashChange)?.nextCashChange;
  const t = next ? countdown(Date.parse(next.at) - now.getTime()) : null;
  const mover = [...reports].sort((a, b) => Math.abs(change(b) ?? 0) - Math.abs(change(a) ?? 0))[0];
  const moverCh = mover ? change(mover) : null;
  const network = net.data?.network ?? "testnet";
  const origin = typeof location !== "undefined" ? location.origin : "";
  const signalHbar = x402.data ? Number(x402.data.signal.priceTinybars) / 1e8 : null;
  const p = pnl.data;
  const avgSpread = dealer.data?.symbols.filter((s) => s.halfSpreadBps != null).reduce((a, s, _, all) => a + (s.halfSpreadBps ?? 0) / all.length, 0);

  const curl = `curl -X POST ${origin}/api/quote \\
  -H 'content-type: application/json' \\
  -d '{"symbol":"NVDA","side":"buy","sizeUsd":100}'`;

  return (
    <div className="landing">
      <header className="l-top">
        <a className="brand" {...linkProps("/")}><Logo /><span>ClosedBell</span></a>
        <nav className="l-nav" aria-label="Sections">
          <a href="#how">How it works</a>
          <a href="#vault">Vault</a>
          <a href="#agents">For agents</a>
          <a href="#record">On the record</a>
        </nav>
        <a className="btn-primary l-cta" {...linkProps("/trade")}>Open the desk</a>
      </header>

      <main>
        <section className="l-hero">
          <div className="l-hero-copy">
            <h1>A dealer for tokenized stocks, for the hours the exchange is closed.</h1>
            <p className="l-lede">
              ClosedBell quotes a firm bid and ask on eight US stock tokens around the clock. When the exchange shuts, it widens the
              quote by the risk of the gap and tells you why. Every trade settles in one Hedera transaction.
            </p>
            <div className="l-actions">
              <a className="btn-primary" {...linkProps(mover ? `/trade/${mover.symbol}` : "/trade")}>
                {mover ? `Trade m${mover.symbol}` : "Start trading"}
              </a>
              <a className="btn-secondary" href="#how">How a quote is made</a>
            </div>
            {mover && moverCh != null && (
              <p className="l-note">
                {NAMES[mover.symbol]} moved {pct(moverCh)} last session, the biggest move on the desk. On testnet you can trade without a wallet.
              </p>
            )}
          </div>

          <div className="l-hero-board">
            <div className="l-clock" aria-live="off">
              <span className="l-clock-label">{open ? "New York exchange open, closes in" : "New York exchange closed, opens in"}</span>
              <span className="l-clock-time num">
                {t ? <>{t.days > 0 && <><b>{t.days}</b><i>d</i> </>}{t.clock}</> : "—"}
              </span>
            </div>
            <Board reports={reports} dealer={dealer.data} />
            <p className="l-board-foot">
              {open ? "Quoting tight around the live price." : avgSpread ? `Quoting about ±${(avgSpread / 100).toFixed(2)}% while closed.` : "Loading the desk."}{" "}
              Updates every 15 seconds.
            </p>
          </div>
        </section>

        <section className="l-section" id="how">
          <h2>How a quote is made</h2>
          <div className="l-how">
            <ol className="l-steps">
              <li>
                <h3>Fair value</h3>
                <p>The last real print from the exchange, from Pyth or Yahoo. While the market is open it is live; when it closes, that print is held.</p>
              </li>
              <li>
                <h3>Width</h3>
                <p>
                  The half-spread is a small base plus gap risk: the stock's volatility times the square root of the time since that print,
                  with weekends weighted up. Fitted to two years of real overnight gaps, the open beats the quoted half-spread at most 9.8% of
                  the time.
                </p>
              </li>
              <li>
                <h3>Event risk</h3>
                <p>An AI analyst reads tonight's earnings calendar and headlines. It can widen a quote or pause a stock. It can never tighten one, and its views expire.</p>
              </li>
              <li>
                <h3>Settlement</h3>
                <p>You sign one Hedera transaction that carries both legs: your cbUSD to the vault and the stock token to you. It settles in seconds, or not at all.</p>
              </li>
            </ol>
            <Cone />
          </div>
          <p className="l-rails">
            Hard limits sit in code, not in the prompt: a 2% daily loss stop, inventory limits per stock, a pause five minutes before the open
            and on split-sized moves.
          </p>
        </section>

        <section className="l-section l-three">
          <div id="trade">
            <h2>Trade</h2>
            <p>Pick a stock, size it in dollars or tokens, and see what the spread costs you before you sign. Connect HashPack to trade from your own account.</p>
            <a className="l-link" {...linkProps("/trade")}>Open the desk</a>
          </div>
          <div id="vault">
            <h2>Provide liquidity</h2>
            <p>
              Deposit cbUSD for cbLP shares. The vault is the dealer's book: you earn the spread and carry the inventory.
              {nav.data && <> Value per share now <b className="num">{usd(nav.data.navPerShare, 4)}</b> on a <b className="num">{usd(nav.data.bookValueUsd, 0)}</b> book.</>}
            </p>
            <a className="l-link" {...linkProps("/vault")}>Go to the vault</a>
          </div>
          <div id="agents">
            <h2>Plug in an agent</h2>
            <p>
              Agents quote and trade through the same API, an MCP server or the TypeScript SDK.
              {signalHbar != null && <> The desk's after-hours risk signal sells for {signalHbar} HBAR a call over x402.</>}
            </p>
            <div className="l-code">
              <pre><code>{curl}</code></pre>
              <button className="copy" onClick={() => { void navigator.clipboard?.writeText(curl); toast("Copied"); }}>Copy</button>
            </div>
            <p className="l-links">
              <a href="/llms.txt" target="_blank" rel="noreferrer">llms.txt</a>
              <a href="/.well-known/agent.json" target="_blank" rel="noreferrer">Agent card</a>
            </p>
          </div>
        </section>

        <section className="l-section" id="record">
          <h2>On the record</h2>
          <p className="l-sub">You don't have to trust this page. The books, the decisions and the desk's identity are on Hedera, where anyone can read them.</p>
          <dl className="l-stats">
            <div><dt>Trades settled</dt><dd className="num">{p ? p.fills.length : "—"}</dd></div>
            <div><dt>Spread earned</dt><dd className="num">{p ? usd(p.spreadEarnedUsd) : "—"}</dd></div>
            <div><dt>Signals sold over x402</dt><dd className="num">{p ? p.serviceSales : "—"}</dd></div>
            <div><dt>Book value</dt><dd className="num">{p ? usd(p.bookValueUsd, 0) : "—"}</dd></div>
          </dl>
          <ul className="l-proof">
            {net.data?.vault && <li><span>Vault account</span><a className="num" href={`https://hashscan.io/${network}/account/${net.data.vault}`} target="_blank" rel="noreferrer">{net.data.vault}</a></li>}
            {net.data?.hcsTopic && <li><span>Decision log</span><a className="num" href={`https://hashscan.io/${network}/topic/${net.data.hcsTopic}`} target="_blank" rel="noreferrer">HCS {net.data.hcsTopic}</a></li>}
            {net.data?.ledgerTopic && <li><span>Hourly books</span><a className="num" href={`https://hashscan.io/${network}/topic/${net.data.ledgerTopic}`} target="_blank" rel="noreferrer">HCS {net.data.ledgerTopic}</a></li>}
            {id.data && (
              <li>
                <span>Agent identity (HCS-14)</span>
                <button className="link num" onClick={() => { void navigator.clipboard?.writeText(id.data!.uaid); toast("Copied", { description: id.data!.uaid }); }}>
                  {id.data.uaid.split(";")[0].slice(0, 26)}…
                </button>
              </li>
            )}
          </ul>
        </section>

        <section className="l-final">
          <h2>{open ? "The exchange is open. So is the desk." : "The exchange is closed. The desk isn't."}</h2>
          <a className="btn-primary" {...linkProps(mover ? `/trade/${mover.symbol}` : "/trade")}>{mover ? `Trade m${mover.symbol}` : "Start trading"}</a>
        </section>
      </main>

      <footer className="l-foot">
        <span>Hedera {network}. Test stock tokens, priced from live markets. Nothing here is investment advice.</span>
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
