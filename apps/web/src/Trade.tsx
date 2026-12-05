import { Command } from "cmdk";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api, type AccountView, type DealerQuote, type DealerStatus, type FillResult, type PnlSummary, type PricePoint, type SessionReport } from "./api";
import { TimeChart } from "./charts";
import { age, etTime, localDateTime } from "./format";
import { Num, press, Segmented, Shimmer, SPRING, USD } from "./motion";
import { signPrepared, WC_PROJECT_ID } from "./wallet";

export type Fill = PnlSummary["fills"][number];

export const NAMES: Record<string, string> = {
  AAPL: "Apple", NVDA: "Nvidia", TSLA: "Tesla", SPY: "S&P 500 ETF", QQQ: "Nasdaq-100 ETF", MSFT: "Microsoft", GOOGL: "Alphabet", AMZN: "Amazon",
};

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function useHistory(symbol: string) {
  const [points, setPoints] = useState<PricePoint[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => api.history(symbol).then((p) => live && setPoints(p)).catch(() => {});
    void load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [symbol]);
  return points;
}

/** catalog: token-command */
function TokenCommand({ open, onOpenChange, reports, onPick, network }: { open: boolean; onOpenChange: (o: boolean) => void; reports: SessionReport[]; onPick: (s: string) => void; network: string }) {
  const [active, setActive] = useState("");
  return (
    <Command.Dialog open={open} onOpenChange={onOpenChange} label="Select a stock token" value={active} onValueChange={setActive} className="cmdk">
      <div className="cmdk-head">
        <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="9" cy="9" r="5.5" stroke="currentColor" strokeWidth="1.7" fill="none" /><path d="M13.2 13.2L17 17" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
        <Command.Input placeholder="Search stock tokens" autoFocus />
        <kbd>esc</kbd>
      </div>
      <Command.List>
        <Command.Empty>No stock token matches that.</Command.Empty>
        <Command.Group heading={`Stock tokens on Hedera ${network}`}>
          {reports.map((r) => {
            const prev = r.reference.previousClose;
            const ch = prev ? ((r.reference.price - prev) / prev) * 100 : null;
            const value = `${r.symbol} m${r.symbol} ${NAMES[r.symbol] ?? ""}`;
            return (
              <Command.Item key={r.symbol} value={value} onSelect={() => { onPick(r.symbol); onOpenChange(false); }}>
                {active.toLowerCase() === value.toLowerCase() && <motion.span layoutId="cmdk-active" className="cmdk-active" transition={SPRING.snappy} />}
                <span className="cmdk-name">
                  <b>m{r.symbol}</b>
                  <small>{NAMES[r.symbol]}</small>
                </span>
                <span className="cmdk-px">
                  <b className="num">${r.reference.price.toFixed(2)}</b>
                  {ch != null && <small className={ch >= 0 ? "up" : "down"}>{ch >= 0 ? "+" : ""}{ch.toFixed(2)}%</small>}
                </span>
              </Command.Item>
            );
          })}
        </Command.Group>
      </Command.List>
    </Command.Dialog>
  );
}

/** Ring that drains until the quote expires. */
function ExpiryRing({ expiresAt, ttlSec }: { expiresAt: string; ttlSec: number }) {
  const [left, setLeft] = useState(() => Math.max(0, Date.parse(expiresAt) - Date.now()));
  useEffect(() => {
    const t = setInterval(() => setLeft(Math.max(0, Date.parse(expiresAt) - Date.now())), 250);
    return () => clearInterval(t);
  }, [expiresAt]);
  const frac = Math.min(1, left / (ttlSec * 1000));
  const c = 2 * Math.PI * 7;
  return (
    <span className="expiry" title="The quote is firm until the ring empties">
      <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
        <circle cx="9" cy="9" r="7" className="expiry-track" />
        <circle cx="9" cy="9" r="7" className="expiry-fill" strokeDasharray={c} strokeDashoffset={c * (1 - frac)} />
      </svg>
      <span className="num">firm {Math.ceil(left / 1000)}s</span>
    </span>
  );
}

const COMPONENTS: { key: "baseBps" | "stalenessBps" | "eventBps" | "sizeBps"; label: string; hint: string }[] = [
  { key: "baseBps", label: "Desk edge", hint: "the minimum the desk charges" },
  { key: "stalenessBps", label: "Price could have moved", hint: "time since the last real stock price, scaled by how volatile the stock is" },
  { key: "eventBps", label: "Events ahead", hint: "extra width before the open, plus anything the AI analyst flagged (earnings, halts, headlines)" },
  { key: "sizeBps", label: "Order size", hint: "bigger orders use more of the desk's inventory" },
];

const PRESETS = [50, 100, 500, 1000];

/** Chart ranges in trading sessions (the history covers the last five). */
const RANGES = [
  { value: "1d", label: "1D", sessions: 1 },
  { value: "3d", label: "3D", sessions: 3 },
  { value: "1w", label: "1W", sessions: 5 },
] as const;
type Range = (typeof RANGES)[number]["value"];
const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const TokenChip = ({ symbol, onClick }: { symbol: string; onClick: () => void }) => (
  <motion.button className="token-chip" onClick={onClick} {...press} aria-label={`m${symbol}, change stock`}>
    m{symbol}
    <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M5 8l5 5 5-5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" /></svg>
  </motion.button>
);
const UsdChip = () => <span className="token-chip static">cbUSD</span>;

function MarketContext({ symbol, report, quote, dealer, fills, onOpenFill }: {
  symbol: string;
  report?: SessionReport;
  quote: DealerQuote | null;
  dealer: DealerStatus | null;
  fills: Fill[];
  onOpenFill: (f: Fill) => void;
}) {
  const points = useHistory(symbol);
  const [scrub, setScrub] = useState<PricePoint | null>(null);
  const [range, setRange] = useState<Range>(() => (RANGES.some((r) => r.value === localStorage.getItem("cb-range")) ? localStorage.getItem("cb-range") as Range : "3d"));
  const pickRange = (r: Range) => {
    setRange(r);
    localStorage.setItem("cb-range", r);
  };
  const sessions = RANGES.find((r) => r.value === range)!.sessions;
  const row = dealer?.symbols.find((s) => s.symbol === symbol);
  const price = quote?.ok && quote.fairValue ? quote.fairValue : report?.reference.price ?? null;
  const prev = report?.reference.previousClose ?? null;
  const shown = scrub?.p ?? price;
  const ch = shown != null && prev ? ((shown - prev) / prev) * 100 : null;
  const next = report?.nextCashChange;
  // Match the ticket: prefer the live quote for this stock, fall back to the desk's posted bid/ask.
  const band = quote?.ok && quote.symbol === symbol && quote.bid != null && quote.ask != null ? { lo: quote.bid, hi: quote.ask } : row?.bid != null && row?.ask != null ? { lo: row.bid, hi: row.ask } : undefined;
  const mine = fills.filter((f) => f.symbol === symbol).slice(0, 4);
  const spreadBps = quote?.ok && quote.symbol === symbol && quote.components ? quote.components.halfSpreadBps : row?.halfSpreadBps ?? null;

  return (
    <section className="context" aria-label={`m${symbol} market`}>
      <header className="context-head">
        <div>
          <h1>m{symbol} <span className="context-name">{NAMES[symbol]}</span></h1>
          <p className="context-session">
            <i className={`live-dot${report?.cashOpen ? " is-live" : ""}`} />
            {/* The top bar already counts down to the open; this line says how old the price is. */}
            {report ? (report.cashOpen
              ? `Exchange open${next ? `, closes ${etTime(next.at)}` : ""}`
              : `Last real price ${etTime(new Date(Date.now() - report.reference.ageSec * 1000).toISOString())}, ${age(report.reference.ageSec)} ago`) : "Loading session"}
          </p>
        </div>
        <div className="context-price">
          <span className="num">{shown != null ? <Num value={shown} format={USD} /> : "—"}</span>
          {ch != null && <small className={`num ${ch >= 0 ? "up" : "down"}`}>{ch >= 0 ? "+" : ""}{ch.toFixed(2)}% {scrub ? `vs prev close, ${etTime(new Date(scrub.t).toISOString())}` : report?.cashOpen ? "today" : "last session"}</small>}
        </div>
      </header>

      <div className="chart-tools">
        <Segmented size="sm" label="Chart range" value={range} onChange={pickRange} options={RANGES.map((r) => ({ value: r.value, label: r.label }))} />
        <button className="copy" onClick={() => { void navigator.clipboard?.writeText(`${location.origin}/trade/${symbol}`); toast("Link copied", { description: `${location.host}/trade/${symbol}` }); }}>Copy link</button>
      </div>
      <TimeChart
        points={points}
        maxSessions={sessions}
        height={240}
        gapMs={2 * 3_600_000}
        now={Date.now()}
        band={band}
        reference={prev ? { value: prev, label: "prev close" } : undefined}
        onHover={setScrub}
        format={(n) => `$${n.toFixed(2)}`}
        timeLabel={(t) => etTime(new Date(t).toISOString())}
        tickLabel={(t) => new Date(t).toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric" })}
        label={`m${symbol} price over the last ${sessions === 1 ? "session" : `${sessions} sessions`}, with closed periods shaded and the desk's current bid and ask`}
      />

      <dl className="facts">
        <div><dt>Desk spread</dt><dd className="num">{spreadBps != null ? `±${(spreadBps / 100).toFixed(2)}%` : row ? "not quoting" : "—"}</dd></div>
        <div><dt>Desk holds</dt><dd className="num">{row ? <>{row.inventoryTokens.toFixed(4)} m{symbol} <span className="muted">${row.inventoryValueUsd.toFixed(0)}</span></> : "—"}</dd></div>
        <div><dt>Trades settled</dt><dd className="num">{fills.filter((f) => f.symbol === symbol).length}</dd></div>
        <div><dt>Previous close</dt><dd className="num">{prev ? `$${prev.toFixed(2)}` : "—"}</dd></div>
      </dl>

      <div className="section-head"><h2>Recent m{symbol} trades</h2></div>
      {mine.length ? (
        <ul className="mini-fills">
          {mine.map((f) => (
            <li key={f.txId}>
              <button onClick={() => onOpenFill(f)}>
                <span>{f.side === "buy" ? "Desk sold" : "Desk bought"}</span>
                <span className="num">{f.tokens.toFixed(4)} at ${f.price.toFixed(2)}</span>
                <span className="muted num">{localDateTime(f.at ?? f.consensusAt ?? "")}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No m{symbol} trades yet. The first one settles on Hedera and shows up here.</p>
      )}
    </section>
  );
}

export function Trade({ symbol, onSymbol, reports, dealer, fills, network, account, testAccount, onConnect, onFilled, onOpenFill }: {
  symbol: string;
  onSymbol: (s: string) => void;
  reports: SessionReport[];
  dealer: DealerStatus | null;
  fills: Fill[];
  network: string;
  account: string | null;
  /** Testnet only: an account the desk signs for, so the app trades without a browser wallet. */
  testAccount: string | null;
  onConnect: () => void;
  onFilled: (f: FillResult) => void;
  onOpenFill: (f: Fill) => void;
}) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("100");
  /** Orders are entered in dollars or in stock tokens; the desk always quotes in dollars. */
  const [unit, setUnit] = useState<"usd" | "tokens">("usd");
  const [balance, setBalance] = useState<AccountView | null>(null);
  const [picking, setPicking] = useState(false);
  // The last fill stays in the ticket until the order changes, so the next trade is one click away.
  const [receipt, setReceipt] = useState<{ res: FillResult; side: "buy" | "sell"; who: string } | null>(null);
  useEffect(() => setReceipt(null), [symbol, side, amount, unit]);
  const [flips, setFlips] = useState(0);
  const [quote, setQuote] = useState<DealerQuote | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<null | "signing" | "settling" | "test">(null);
  const [showWhy, setShowWhy] = useState(false);
  const reqId = useRef(0);
  // Phones: the ticket sits below the chart, so a bar at thumb reach brings it up while it's off screen.
  const ticketRef = useRef<HTMLElement>(null);
  const [ticketInView, setTicketInView] = useState(true);
  useEffect(() => {
    const el = ticketRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setTicketInView(e.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const toTicket = (s: "buy" | "sell") => {
    if (s !== side) flip();
    ticketRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(() => document.getElementById("order-size")?.focus({ preventScroll: true }), 400);
  };

  const report = reports.find((r) => r.symbol === symbol);
  const deskRow = dealer?.symbols.find((s) => s.symbol === symbol);
  // Token entry converts at the desk's standing $100 price for this side (stable between quotes, so it never re-quotes in a loop).
  const unitPrice = (side === "buy" ? deskRow?.ask : deskRow?.bid) ?? deskRow?.fairValue ?? null;
  const entered = Number(amount);
  const size = unit === "usd" ? entered : unitPrice ? Math.round(entered * unitPrice * 100) / 100 : NaN;
  const valid = Number.isFinite(size) && size >= 1 && size <= 2_000;
  const maxTokens = unitPrice ? 2_000 / unitPrice : null;
  const tokensOut = side === "buy" && unit === "usd";
  const switchUnit = (u: "usd" | "tokens") => {
    if (u === unit || !unitPrice) return;
    if (entered > 0) setAmount(u === "tokens" ? String(+(entered / unitPrice).toFixed(6)) : String(+(entered * unitPrice).toFixed(2)));
    setUnit(u);
  };

  // What the trading account holds, so the ticket can say what's available and fill "Max".
  const holder = account ?? testAccount;
  useEffect(() => {
    if (!holder) return setBalance(null);
    let live = true;
    api.account(holder).then((b) => live && setBalance(b)).catch(() => {});
    return () => { live = false; };
  }, [holder, fills.length]);
  const heldTokens = balance?.stocks[symbol] ?? 0;
  const setMax = () => {
    if (!balance || !unitPrice) return;
    const usd = Math.min(2_000, side === "buy" ? balance.usd : heldTokens * unitPrice);
    if (usd <= 0) return;
    setAmount(unit === "usd" ? String(Math.floor(usd * 100) / 100) : String(Math.floor((usd / unitPrice) * 1e6) / 1e6));
  };
  const input = useMemo(() => ({ symbol, side, size }), [symbol, side, size]);
  const debounced = useDebounced(input, 300);

  const refresh = useCallback(async () => {
    if (!(debounced.size >= 1 && debounced.size <= 2_000)) return;
    const id = ++reqId.current;
    setLoading(true);
    try {
      const q = await api.quote(debounced.symbol, debounced.side, debounced.size);
      if (id === reqId.current) setQuote(q);
    } catch (e) {
      if (id === reqId.current) setQuote({ ok: false, mode: "refused", symbol: debounced.symbol, reasons: [e instanceof Error ? e.message : String(e)] });
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [debounced]);

  useEffect(() => void refresh(), [refresh]);

  // Re-quote when the current quote expires: the desk never trades on a stale quote.
  useEffect(() => {
    if (!quote?.ok || !quote.expiresAt || busy) return;
    const t = setTimeout(() => void refresh(), Math.max(500, Date.parse(quote.expiresAt) - Date.now()));
    return () => clearTimeout(t);
  }, [quote, busy, refresh]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPicking((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const flip = () => {
    setSide((s) => (s === "buy" ? "sell" : "buy"));
    setFlips((f) => f + 1);
  };

  const done = (res: FillResult, who: string) => {
    setReceipt({ res, side, who });
    toast.success(`${who} ${side === "buy" ? "bought" : "sold"} m${symbol}`, {
      description: `${res.fill?.tokens.toFixed(6)} at $${res.fill?.price.toFixed(2)}. Settled on Hedera ${network}.`,
      action: res.hashscan ? { label: "HashScan", onClick: () => window.open(res.hashscan, "_blank", "noopener") } : undefined,
    });
    onFilled(res);
    void refresh();
  };

  async function tradeWithWallet() {
    if (!quote?.ok || !quote.quoteId || !account) return;
    try {
      setBusy("signing");
      const prep = await api.prepareFill(quote.quoteId, account);
      if (!prep.ok || !prep.txBase64) throw new Error(prep.reason ?? "The desk couldn't prepare this trade.");
      const signed = await signPrepared(prep.txBase64);
      setBusy("settling");
      const res = await api.submitFill(quote.quoteId, signed);
      if (!res.ok) throw new Error(res.reason ?? "The trade didn't settle.");
      done(res, "You");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.error(/TOKEN_NOT_ASSOCIATED/i.test(msg) ? "Your account can't hold this token yet" : "Trade not completed", {
        description: /TOKEN_NOT_ASSOCIATED/i.test(msg) ? "Associate it once from your wallet, then trade again." : msg,
      });
      void refresh();
    } finally {
      setBusy(null);
    }
  }

  async function tradeFromTestAccount() {
    try {
      setBusy("test");
      const res = await api.testAccountTrade(symbol, side, size);
      if (!res.ok) throw new Error(res.reason ?? "The trade didn't settle.");
      done(res, `Test account ${testAccount}`);
    } catch (e) {
      toast.error("Trade not completed", { description: e instanceof Error ? e.message : String(e) });
      void refresh();
    } finally {
      setBusy(null);
    }
  }

  const pending = valid && (debounced.size !== size || debounced.side !== side || debounced.symbol !== symbol);
  const quoting = loading || pending;
  const q = valid ? quote : null;
  const spreadPct = q?.ok && q.components ? q.components.halfSpreadBps / 100 : null;
  const totalBps = q?.ok && q.components ? q.components.halfSpreadBps : 0;
  const nextOpen = report?.nextCashChange?.opens ? report.nextCashChange.at : null;
  const ttl = q?.ok && q.mode === "open" ? 15 : 30;
  // What the spread costs this order in dollars: distance from fair value times the tokens traded.
  const spreadCost = q?.ok && q.tokens && q.fairValue && q.bid != null && q.ask != null ? Math.abs((side === "buy" ? q.ask : q.bid) - q.fairValue) * q.tokens : null;
  const skew = q?.ok && q.components ? q.components.skewBps : 0;

  let cta: { label: string; onClick?: () => void; disabled: boolean };
  if (!valid) cta = { label: unit === "usd" || !maxTokens ? "Enter $1 to $2,000" : `Enter up to ${maxTokens.toFixed(4)} m${symbol}`, disabled: true };
  else if (!q?.ok) cta = { label: q?.mode === "paused" ? "Desk paused" : "No quote", disabled: true };
  else if (busy === "signing") cta = { label: "Approve in your wallet", disabled: true };
  else if (busy === "settling") cta = { label: "Settling on Hedera", disabled: true };
  else if (busy === "test") cta = { label: "Settling on Hedera", disabled: true };
  else if (account) cta = { label: `${side === "buy" ? "Buy" : "Sell"} m${symbol}`, onClick: tradeWithWallet, disabled: false };
  else if (WC_PROJECT_ID) cta = { label: "Connect wallet to trade", onClick: onConnect, disabled: false };
  else if (testAccount) cta = { label: `${side === "buy" ? "Buy" : "Sell"} m${symbol}`, onClick: tradeFromTestAccount, disabled: false };
  else cta = { label: "Wallet connection unavailable", disabled: true };

  return (
    <div className="workspace">
      <MarketContext symbol={symbol} report={report} quote={q} dealer={dealer} fills={fills} onOpenFill={onOpenFill} />

      <aside className="ticket" aria-label="Order ticket" ref={ticketRef}>
        <header className="ticket-head">
          <Segmented label="Order side" value={side} onChange={(v) => { if (v !== side) flip(); }} options={[{ value: "buy", label: "Buy" }, { value: "sell", label: "Sell" }]} />
          {q?.ok && q.expiresAt && !busy ? <ExpiryRing key={q.quoteId} expiresAt={q.expiresAt} ttlSec={ttl} /> : <span className="expiry muted small">{quoting ? <Shimmer>Quoting</Shimmer> : null}</span>}
        </header>

        <div className="leg">
          <div className="leg-top">
            <label className="leg-label" htmlFor="order-size">{side === "sell" ? "You sell" : unit === "tokens" ? "You buy" : "You pay"}</label>
            <Segmented size="sm" label="Enter the order in" value={unit} onChange={switchUnit} options={[{ value: "usd", label: "Dollars" }, { value: "tokens", label: "Tokens" }]} />
          </div>
          <div className="leg-row">
            {unit === "usd" && <span className="amount-prefix" aria-hidden="true">$</span>}
            <input id="order-size" className="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} aria-label={unit === "usd" ? "Order size in US dollars" : `Order size in m${symbol} tokens`} />
            {side === "buy" && unit === "usd" ? <UsdChip /> : <TokenChip symbol={symbol} onClick={() => setPicking(true)} />}
          </div>
          <div className="presets" role="group" aria-label="Order size presets">
            {PRESETS.map((p) => (
              <button key={p} className={unit === "usd" && entered === p ? "is-on" : undefined} onClick={() => { setUnit("usd"); setAmount(String(p)); }}>${p.toLocaleString("en-US")}</button>
            ))}
            {unit === "usd" && side === "sell" && <span className="muted small num">about {q?.ok && q.tokens ? q.tokens.toFixed(6) : "…"} m{symbol}</span>}
          </div>
          {holder && (
            <p className="balance small">
              <span className="muted">Available</span>
              <span className="balance-val">
                <span className="num">{!balance ? "…" : side === "buy" ? `${balance.usd.toLocaleString("en-US", { maximumFractionDigits: 2 })} cbUSD` : `${heldTokens.toFixed(6)} m${symbol}`}</span>
                <button className="link" onClick={setMax} disabled={!balance || (side === "buy" ? balance.usd <= 0 : heldTokens <= 0)}>Max</button>
              </span>
            </p>
          )}
        </div>

        <div className="flip-wrap" />

        <div className="leg">
          <p className="leg-label">{side === "buy" && unit === "tokens" ? "You pay" : "You receive"}</p>
          <div className="leg-row">
            <span className={`amount out${quoting ? " is-stale" : ""}`}>
              {tokensOut
                ? <Num value={q?.ok ? q.tokens ?? 0 : 0} format={{ minimumFractionDigits: 6, maximumFractionDigits: 6 }} />
                : <Num value={q?.ok ? q.notionalUsd ?? 0 : 0} format={USD} />}
            </span>
            {tokensOut ? <TokenChip symbol={symbol} onClick={() => setPicking(true)} /> : <UsdChip />}
          </div>
          {side === "buy" && unit === "tokens" && <p className="leg-foot"><span className="num">For about {q?.ok && q.tokens ? q.tokens.toFixed(6) : "…"} m{symbol}</span></p>}
        </div>

        <div>
          {q && !q.ok ? (
            <div className={`status status-${q.mode === "paused" ? "hold" : "stop"}`} role="status">
              <p className="status-line"><b>{q.mode === "paused" ? "Desk paused" : "No quote"}</b></p>
              <p className="status-why">{q.reasons.map((r) => r.charAt(0).toUpperCase() + r.slice(1)).join(". ")}.</p>
            </div>
          ) : q?.ok ? (
            <div className={`status status-${q.mode === "open" ? "fill" : "hold"}`}>
              <p className="status-line">
                <b>{q.mode === "open" ? "Live price, tight quote" : "Exchange closed, wider quote"}</b>
                {q.mode !== "open" && <span className="num">±{spreadPct?.toFixed(2)}%</span>}
              </p>
              {q.mode !== "open" && (
                <p className="status-why">The extra width covers how far the price could move in the {age(q.referenceAgeSec ?? 0)} since the last real print{nextOpen ? `. Opens ${etTime(nextOpen)}` : ""}.</p>
              )}
            </div>
          ) : null}
        </div>

        {q?.ok && (
          <>
            <dl className="details">
              <div><dt>Fair value</dt><dd><Num value={q.fairValue ?? 0} format={USD} /></dd></div>
              <div>
                <dt>Bid / ask</dt>
                <dd className="num">
                  <span className={side === "sell" ? "strong" : "muted"}>${q.bid?.toFixed(2)}</span> / <span className={side === "buy" ? "strong" : "muted"}>${q.ask?.toFixed(2)}</span>
                </dd>
              </div>
              <div>
                <dt>Spread cost <button className="link" onClick={() => setShowWhy((s) => !s)} aria-expanded={showWhy}>{showWhy ? "hide" : "why"}</button></dt>
                <dd className="num">{spreadCost != null ? `$${spreadCost.toFixed(2)}` : "—"} <span className="muted">±{spreadPct?.toFixed(2)}%</span></dd>
              </div>
            </dl>
            <AnimatePresence initial={false}>
              {showWhy && q.components && (
                <motion.ul className="why" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={SPRING.panel}>
                  {COMPONENTS.filter((c) => c.key === "baseBps" || q.components![c.key] >= 0.05).map((c) => {
                    const v = q.components![c.key];
                    return (
                      <li key={c.key} title={c.hint}>
                        <span className="why-label">{c.label}</span>
                        <span className="why-bar"><motion.i initial={{ width: 0 }} animate={{ width: `${totalBps ? (v / totalBps) * 100 : 0}%` }} transition={SPRING.soft} /></span>
                        <span className="num why-val">{(v / 100).toFixed(2)}%</span>
                      </li>
                    );
                  })}
                  {q.reasons?.filter((r) => r.includes("AI analyst")).map((r) => (
                    <li key={r} className="why-note">{r.replace(/^event risk: /, "")}</li>
                  ))}
                  {Math.abs(skew) >= 0.5 && (
                    <li className="why-note">
                      Prices lean {skew < 0 ? "lower: the desk holds extra and would rather sell" : "higher: the desk is short and would rather buy"} ({(Math.abs(skew) / 100).toFixed(2)}%).
                    </li>
                  )}
                </motion.ul>
              )}
            </AnimatePresence>
          </>
        )}

        {receipt?.res.fill && (
          <div className="receipt" role="status">
            <p className="receipt-line">
              <b>{receipt.who === "You" ? "You" : "Test account"} {receipt.side === "buy" ? "bought" : "sold"} <span className="num">{receipt.res.fill.tokens.toFixed(6)}</span> m{symbol}</b>
              <span className="num">at ${receipt.res.fill.price.toFixed(2)}</span>
            </p>
            <p className="receipt-sub">
              Settled on Hedera {network} in one transaction.{" "}
              {receipt.res.hashscan && <a href={receipt.res.hashscan} target="_blank" rel="noreferrer">View on HashScan</a>}
            </p>
          </div>
        )}

        <motion.button className="btn-primary" disabled={cta.disabled} onClick={cta.onClick} {...press}>
          {busy ? <Shimmer>{cta.label}</Shimmer> : receipt && !cta.disabled ? `${cta.label} again` : cta.label}
        </motion.button>
        <p className="fineprint">
          {account
            ? `Settles atomically on Hedera ${network}: both sides move in one transaction.`
            : WC_PROJECT_ID
              ? "Connect HashPack to trade from your own account."
              : testAccount
                ? `Settles atomically on Hedera ${network} from test account ${testAccount}.`
                : "This deployment has no wallet connection configured."}
        </p>
      </aside>

      {!ticketInView && (
        <div className="mobile-dock">
          <span className="num small">{q?.ok ? <>bid <b>${q.bid?.toFixed(2)}</b> ask <b>${q.ask?.toFixed(2)}</b></> : `m${symbol}`}</span>
          <button className="btn-dock" onClick={() => toTicket("sell")}>Sell</button>
          <button className="btn-dock is-primary" onClick={() => toTicket("buy")}>Buy</button>
        </div>
      )}

      <TokenCommand network={network} open={picking} onOpenChange={setPicking} reports={reports} onPick={onSymbol} />
    </div>
  );
}
