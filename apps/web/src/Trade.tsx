import { AnimatePresence, motion } from "motion/react";
import { Check, Loader2, Moon, Sun } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { NAMES } from "./names";
import { api, type DealerQuote, type DealerStatus, type PricePoint, type SessionReport } from "./api";
import { LineChart } from "./chart";
import { age, etTime, localDateTime } from "./format";
import { Change, Empty, ExtLink, MoveButton, moveStyle, Num, Pnl, Row, Section, SPRING, Stats, TextTabs } from "./kit";
import { Chips, Toggle } from "./viz";
import { useOutcome, WhatIf } from "./WhatIf";
import { OnchainLine } from "./Oracle";
import { OpenOrdersList } from "./OpenOrders";
import { openEstimate } from "./outcome";
import { useLive, useNow } from "./useLive";
import { COUNTER_SCENE, PaintedBand, SceneCard, sceneFor } from "./scene";
import { linkProps } from "./route";
import { ensureChain, isUserRejection, signPermit, walletApi, type Settled } from "./evm";
import type { Fill } from "./fills";
import type { Wallet } from "./WalletButton";

export type { Fill } from "./fills";
export { NAMES };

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
    setPoints([]);
    const load = () => api.history(symbol).then((p) => live && setPoints(p)).catch(() => {});
    void load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [symbol]);
  return points;
}

/** The last N trading sessions: a session ends wherever the price stops for more than two hours. */
function lastSessions(points: PricePoint[], n: number) {
  let cut = 0, seen = 0;
  for (let i = points.length - 1; i > 0; i--) {
    if (points[i]!.t - points[i - 1]!.t > 2 * 3_600_000 && ++seen === n) { cut = i; break; }
  }
  return points.slice(cut);
}

const RANGES = [
  { v: "1d", l: "1D", n: 1 },
  { v: "3d", l: "3D", n: 3 },
  { v: "1w", l: "1W", n: 5 },
] as const;
type RangeV = (typeof RANGES)[number]["v"];

type Step = "edit" | "review" | "working" | "done";

export function Trade({ symbol, onSymbol, reports, dealer, fills, network, wallet, onFilled, onOpenFill }: {
  symbol: string;
  onSymbol: (s: string) => void;
  reports: SessionReport[];
  dealer: DealerStatus | null;
  fills: Fill[];
  network: string;
  wallet: Wallet;
  onFilled: () => void;
  onOpenFill: (f: Fill) => void;
}) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("100");
  const [unit, setUnit] = useState<"usd" | "tokens">("usd");
  const [step, setStep] = useState<Step>("edit");
  const [stage, setStage] = useState<null | "estimating" | "wallet" | "confirming" | "settling">(null);
  const [result, setResult] = useState<Settled | null>(null);
  const [when, setWhen] = useState<"now" | "open">("now");
  const [limitStr, setLimitStr] = useState("");
  const [placed, setPlaced] = useState<{ txUrl?: string; forOpen: string } | null>(null);
  const openInfo = useLive(api.openOrders, 300_000).data;
  const [quote, setQuote] = useState<DealerQuote | null>(null);
  const [loading, setLoading] = useState(false);
  const [range, setRange] = useState<RangeV>(() => (RANGES.some((r) => r.v === localStorage.getItem("cb-range")) ? (localStorage.getItem("cb-range") as RangeV) : "3d"));
  const [scrub, setScrub] = useState<PricePoint | null>(null);
  const reqId = useRef(0);
  const [seenGuide, setSeenGuide] = useState(() => localStorage.getItem("cb-guide") === "1");
  const dismissGuide = () => { localStorage.setItem("cb-guide", "1"); setSeenGuide(true); };
  const history = useHistory(symbol);
  const points = useMemo(() => lastSessions(history, RANGES.find((r) => r.v === range)!.n), [history, range]);
  useEffect(() => { if (step !== "working") { setStep("edit"); setResult(null); setPlaced(null); } }, [symbol, side, when]); // eslint-disable-line react-hooks/exhaustive-deps

  const report = reports.find((r) => r.symbol === symbol);
  const deskRow = dealer?.symbols.find((s) => s.symbol === symbol);
  const unitPrice = (side === "buy" ? deskRow?.ask : deskRow?.bid) ?? deskRow?.fairValue ?? null;
  const entered = Number(amount);
  const size = unit === "usd" ? entered : unitPrice ? Math.round(entered * unitPrice * 100) / 100 : NaN;
  const valid = Number.isFinite(size) && size >= 1 && size <= 2_000;
  const balance = wallet.me?.balances ?? null;
  const heldTokens = balance?.stocks[symbol] ?? 0;
  const limit = side === "buy" ? deskRow?.maxBuyUsd : deskRow?.maxSellUsd;
  const overLimit = limit != null && valid && size > limit;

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
  useEffect(() => {
    if (!quote?.ok || !quote.expiresAt || step === "working") return;
    const t = setTimeout(() => void refresh(), Math.max(500, Date.parse(quote.expiresAt) - Date.now()));
    return () => clearTimeout(t);
  }, [quote, step, refresh]);

  // Quick picks: a buy offers set sizes, a sell offers parts of what you hold.
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => setPick(null), [symbol, side]);
  const buyMax = Math.max(0, Math.min(balance?.usd ?? 2_000, 2_000, limit ?? 2_000));
  const picks = side === "sell" && heldTokens > 0
    ? [{ v: "0.25", l: "25%" }, { v: "0.5", l: "Half" }, { v: "0.75", l: "75%" }, { v: "1", l: "All" }]
    : unit === "usd" ? [{ v: "100", l: "$100" }, { v: "500", l: "$500" }, { v: "1000", l: "$1,000" }, { v: "max", l: "Max" }]
    : [{ v: "0.5", l: "½" }, { v: "1", l: "1" }, { v: "2", l: "2" }, { v: "5", l: "5" }];
  function choose(v: string) {
    setPick(v);
    if (side === "sell" && heldTokens > 0) {
      const t = Math.floor(heldTokens * Number(v) * 1e6) / 1e6;
      setAmount(unit === "tokens" ? String(t) : String(Math.floor(t * (unitPrice ?? 0) * 100) / 100));
    } else if (v === "max") setAmount(String(Math.floor(buyMax)));
    else setAmount(v);
  }
  function switchUnit(u: "usd" | "tokens") {
    if (unitPrice && entered > 0) setAmount(u === "tokens" ? String(+(entered / unitPrice).toFixed(6)) : String(+(entered * unitPrice).toFixed(2)));
    setUnit(u);
    setPick(null);
  }

  const pending = valid && (debounced.size !== size || debounced.side !== side || debounced.symbol !== symbol);
  const q = valid ? quote : null;
  const outcome = useOutcome(q?.ok ? q : null, side);
  const open = !!report?.cashOpen;
  const prev = report?.reference.previousClose ?? null;
  const last = q?.ok && q.fairValue ? q.fairValue : report?.reference.price ?? null;
  const shown = scrub?.p ?? last;
  const dayPct = shown != null && prev ? ((shown - prev) / prev) * 100 : null;
  const dayUsd = shown != null && prev ? shown - prev : null;
  const up = dayPct == null ? null : dayPct >= 0;
  const nextOpen = report?.nextCashChange?.opens ? report.nextCashChange.at : null;
  const now = useNow(60_000);
  const scene = useMemo(() => sceneFor(now, open), [now, open]);
  const price = q?.ok ? (side === "buy" ? q.ask : q.bid) : null;

  // Orders for the open: offered only while the exchange is closed. Estimates assume an unchanged open.
  const atOpen = when === "open" && !open && !!openInfo?.enabled && !!nextOpen;
  const ref = deskRow?.fairValue ?? report?.reference.price ?? null;
  const fee = (openInfo?.feeBps ?? 15) / 10_000;
  const est = ref != null && Number.isFinite(entered) ? openEstimate(ref, side, openInfo?.feeBps ?? 15, unit === "tokens" ? { tokens: entered } : { usd: entered }) : null;
  const openIfUnchanged = est?.price ?? null;
  const openTokens = est?.tokens ?? null;
  const openUsd = est?.usd ?? null;
  // What the order holds now: dollars for a buy (rounded to cents), stock for a sell.
  const openSize = side === "buy" ? Math.round((openUsd ?? NaN) * 100) / 100 : openUsd ?? NaN;
  const limitPrice = limitStr.trim() === "" ? null : Number(limitStr);
  const limitBad = limitPrice != null && !(limitPrice > 0);
  const openValid = Number.isFinite(openSize) && openSize >= (openInfo?.minUsd ?? 10) && openSize <= (openInfo?.maxUsd ?? 2_000) && !limitBad;
  const spreadCost = q?.ok && q.tokens && q.fairValue && price != null ? Math.abs(price - q.fairValue) * q.tokens : null;

  async function submit() {
    const cfg = wallet.cfg;
    if (!q?.ok || !wallet.token || !wallet.address || !cfg) return;
    const stock = cfg.tokens.stocks[symbol];
    if (!stock) return;
    setStep("working");
    try {
      const p = await wallet.getProvider();
      await ensureChain(p, cfg);
      let units: bigint, token: string;
      let body: Omit<Parameters<typeof walletApi.trade>[1], "permit">;
      if (side === "buy") {
        const usd = Math.round(size * 100) / 100;
        units = BigInt(Math.round(usd * 10 ** cfg.tokens.usd.decimals));
        token = "usd";
        body = { symbol, side, sizeUsd: usd, minOut: (q.tokens ?? 0) * 0.99 };
      } else {
        const tokens = unit === "tokens" ? entered : q.tokens ?? 0;
        units = BigInt(Math.floor(tokens * 10 ** stock.decimals));
        token = symbol;
        body = { symbol, side, units: units.toString(), minOut: tokens * (q.price ?? 0) * 0.99 };
      }
      setStage("wallet");
      const permit = await signPermit(p, wallet.address, wallet.token, token, units);
      setStage("settling");
      const res = await walletApi.trade(wallet.token, { ...body, permit });
      if (!res.ok) throw new Error(res.reason ?? "The trade didn't settle.");
      setResult(res);
      setStep("done");
      onFilled();
      void refresh();
    } catch (e) {
      setStep("review");
      if (!isUserRejection(e)) toast.error("Order not completed", { description: e instanceof Error ? e.message : String(e) });
      void refresh();
    } finally {
      setStage(null);
      void wallet.refresh(true);
    }
  }

  async function submitOpen() {
    const cfg = wallet.cfg;
    if (!wallet.token || !wallet.address || !cfg || openTokens == null) return;
    const stock = cfg.tokens.stocks[symbol];
    if (!stock) return;
    setStep("working");
    try {
      const p = await wallet.getProvider();
      await ensureChain(p, cfg);
      let units: bigint, token: string;
      let body: Omit<Parameters<typeof walletApi.openOrder>[1], "permit">;
      if (side === "buy") {
        const usd = openSize;
        units = BigInt(Math.round(usd * 10 ** cfg.tokens.usd.decimals));
        token = "usd";
        body = { symbol, side, sizeUsd: usd, limitPrice };
      } else {
        units = BigInt(Math.floor(openTokens * 10 ** stock.decimals));
        token = symbol;
        body = { symbol, side, units: units.toString(), limitPrice };
      }
      setStage("wallet");
      const permit = await signPermit(p, wallet.address, wallet.token, token, units);
      setStage("settling");
      const res = await walletApi.openOrder(wallet.token, { ...body, permit });
      if (!res.ok || !res.order) throw new Error(res.reason ?? "The order wasn't placed.");
      setPlaced({ txUrl: res.txUrl ?? undefined, forOpen: res.order.forOpen });
      setStep("done");
      setLimitStr("");
    } catch (e) {
      setStep("review");
      if (!isUserRejection(e)) toast.error("Order not placed", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setStage(null);
      void wallet.refresh(true);
    }
  }

  // The order card's single button: what the next step is, in plain words.
  let cta: { label: string; onClick?: () => void; disabled: boolean };
  if (!wallet.address) cta = { label: wallet.connecting ? "Check your wallet" : "Connect wallet", onClick: () => void wallet.connect(), disabled: wallet.connecting };
  else if (wallet.me?.deskAccount) cta = { label: "Switch wallet account", disabled: true };
  else if (wallet.needsFunds) cta = { label: wallet.funding ? "Sending test funds" : `Get ${wallet.cfg?.fund?.usd.toLocaleString("en-US") ?? "1,000"} test cbUSD`, onClick: () => void wallet.fund(), disabled: wallet.funding };
  else if (atOpen && !openValid) cta = { label: limitBad ? "Enter a valid limit" : `Enter $${openInfo?.minUsd ?? 10} to $${(openInfo?.maxUsd ?? 2_000).toLocaleString("en-US")}`, disabled: true };
  else if (atOpen) cta = balance && (side === "buy" ? balance.usd < openSize : heldTokens < (openTokens ?? 0)) ? { label: side === "buy" ? "Not enough buying power" : `Not enough m${symbol}`, disabled: true } : { label: "Review order", onClick: () => setStep("review"), disabled: false };
  else if (!valid) cta = { label: "Enter $1 to $2,000", disabled: true };
  else if (overLimit && limit! >= 1) cta = { label: `Use $${Math.floor(limit!)}, the most available`, onClick: () => { setUnit("usd"); setAmount(String(Math.floor(limit!))); }, disabled: false };
  else if (overLimit) cta = { label: side === "buy" ? "None left until the open" : "Desk can't buy right now", disabled: true };
  else if (!q?.ok) cta = { label: pending || loading ? "Getting a price" : q?.mode === "paused" ? "Desk paused" : "No price right now", disabled: true };
  else if (balance && (side === "buy" ? balance.usd < size : heldTokens < (unit === "tokens" ? entered : q.tokens ?? 0))) cta = { label: side === "buy" ? "Not enough buying power" : `Not enough m${symbol}`, disabled: true };
  else cta = { label: "Review order", onClick: () => setStep("review"), disabled: false };

  const mine = wallet.me?.positions?.find((p) => p.symbol === symbol);
  // Wallet balances reach the mirror node a few seconds after a trade; until then, use the desk's own record.
  const held = heldTokens > 0 ? heldTokens : mine?.tokens ?? 0;
  const worth = deskRow?.bid != null ? held * deskRow.bid : null;
  const paid = mine && mine.tokens > 0 ? mine.costUsd * Math.min(1, held / mine.tokens) : null;
  const recent = fills.filter((f) => f.symbol === symbol).slice(0, 6);

  return (
    <div style={moveStyle(up)} className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-16">
      <div className="min-w-0">
        {!seenGuide && (
          <div className="mb-4 flex items-center justify-between gap-4 rounded-[18px] bg-secondary px-5 py-4">
            <p className="text-[15px]"><b>New here?</b> <span className="text-muted-foreground">See how after-hours prices, break-even and settlement work, in two minutes.</span></p>
            <span className="flex shrink-0 items-center gap-4 text-sm font-bold">
              <a {...linkProps("/how")} onClick={dismissGuide} className="text-move no-underline hover:underline">How it works</a>
              <button onClick={dismissGuide} className="text-muted-foreground hover:text-foreground" aria-label="Dismiss">Dismiss</button>
            </span>
          </div>
        )}
        <SceneCard scene={scene} className="h-[300px] sm:h-[340px]">
            <p className="glass rise flex w-fit max-w-full items-center gap-1.5 rounded-[14px] px-3 py-1.5 text-[13px] font-medium">
              {open ? <Sun className="size-3.5 shrink-0" /> : <Moon className="size-3.5 shrink-0 text-night" />}
              <span>{open ? "Market open, live price" : <>{report?.venue?.open ? "Overnight session" : "After hours"}. Last price the desk saw {report ? `${age(report.reference.ageSec)} ago` : ""}{nextOpen ? `, live again ${etTime(nextOpen)}` : ""}</>}</span>
            </p>
            <div className="rise" style={{ ["--i" as string]: 1 }}>
              <p className="hero-title text-[15px] font-medium text-white/85">m{symbol}, {NAMES[symbol]}</p>
              <h1 className="hero-title mt-1 text-[48px] leading-none font-medium tracking-[-0.02em] text-white sm:text-[56px]">{shown != null ? <Num value={shown} /> : "—"}</h1>
              <div className="glass rise mt-3 inline-flex rounded-full px-3 py-1 text-sm" style={{ ["--i" as string]: 2 }}><Change value={dayUsd} pct={dayPct} label={scrub ? etTime(new Date(scrub.t).toISOString()) : open ? "Today" : "Last session"} /></div>
            </div>
        </SceneCard>

        <div className="rise mt-8 rounded-[22px] border bg-card p-5 shadow-[0_14px_40px_-18px_rgb(20_24_48/0.3)]" style={{ ["--i" as string]: 3 }}>
          <LineChart points={points} height={280} reference={prev} held={!open} onHover={setScrub} timeLabel={(t) => etTime(new Date(t).toISOString())} label={`m${symbol} price, last ${range}`} />
          <div className="mt-3 border-t">
            <TextTabs label="Chart range" value={range} onChange={(v) => { setRange(v); localStorage.setItem("cb-range", v); }} options={RANGES.map((r) => ({ v: r.v, l: r.l }))} />
          </div>
        </div>

        {wallet.cfg && (
          <OpenOrdersList
            orders={wallet.me?.openOrders ?? []} symbol={symbol} token={wallet.token} network={network}
            usdDecimals={wallet.cfg.tokens.usd.decimals} stockDecimals={wallet.cfg.tokens.stocks[symbol]?.decimals ?? 8}
            onChanged={() => void wallet.refresh(true)}
          />
        )}

        {wallet.address && held > 0 && (
          <Section title="Your position">
            <Stats cols={2} items={[
              { k: "Market value", v: worth != null ? <Num value={worth} /> : "—" },
              { k: "Shares", v: held.toFixed(6) },
              { k: "Average cost", v: mine?.avgPrice ? `$${mine.avgPrice.toFixed(2)}` : "—" },
              { k: "Total return", v: worth != null && paid != null ? <Pnl value={worth - paid} /> : "—" },
            ]} />
          </Section>
        )}

        {!atOpen && q?.ok && (
          <Section title={side === "buy" ? "Before you buy" : "Before you sell"} right={outcome ? `Break-even $${outcome.breakEven.toFixed(2)}` : undefined}>
            <WhatIf q={q} symbol={symbol} side={side} closed={!open} />
          </Section>
        )}

        <Section title="About this price">
          <Stats items={[
            { k: "Desk buys at", v: deskRow?.bid != null ? `$${deskRow.bid.toFixed(2)}` : "—" },
            { k: "Desk sells at", v: deskRow?.ask != null ? `$${deskRow.ask.toFixed(2)}` : "—" },
            { k: "Spread", v: deskRow?.halfSpreadBps != null ? `±${(deskRow.halfSpreadBps / 100).toFixed(2)}%` : "—" },
          ]} />
          {!open && <p className="mt-4 text-[15px] text-muted-foreground">The spread widens the longer the desk goes without a live price.</p>}
          <OnchainLine symbol={symbol} network={network} />
        </Section>

        <PaintedBand scene={COUNTER_SCENE}>Every trade settles in one transaction on Base: your cbUSD and the stock token move together, or not at all. The desk pays the gas.</PaintedBand>

        <Section title="Recent trades">
          {recent.length === 0 ? <Empty>No trades in m{symbol} yet.</Empty> : (
            <ul className="divide-y">
              {recent.map((f) => (
                <li key={f.txId}>
                  <button onClick={() => onOpenFill(f)} className="flex w-full items-center justify-between gap-4 py-3.5 text-left hover:opacity-80">
                    <span>
                      <span className="block font-semibold">{f.side === "buy" ? "Market buy" : "Market sell"}</span>
                      <span className="block text-sm text-muted-foreground">{localDateTime(f.at ?? f.consensusAt ?? "")}</span>
                    </span>
                    <span className="text-right">
                      <span className="block font-semibold tabular-nums">${f.notionalUsd.toFixed(2)}</span>
                      <span className="block text-sm text-muted-foreground tabular-nums">{f.tokens.toFixed(4)} at ${f.price.toFixed(2)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      {/* Phones: the order card sits below the chart, so a Buy/Sell bar stays within thumb reach. */}
      {step === "edit" && (
        <div className="fixed inset-x-4 bottom-[64px] z-30 flex gap-2 lg:hidden">
          {(["buy", "sell"] as const).map((s) => (
            <button key={s} onClick={() => { setSide(s); document.getElementById("order")?.scrollIntoView({ behavior: "smooth", block: "start" }); }} className={cn("h-12 flex-1 rounded-full text-[15px] font-bold shadow-lg", s === "buy" ? "bg-move text-white dark:text-black" : "border bg-background")}>
              {s === "buy" ? "Buy" : "Sell"}
            </button>
          ))}
        </div>
      )}

      {/* Order card */}
      <aside id="order" className="scroll-mt-20 lg:sticky lg:top-24 lg:self-start">
        <div className="rise rounded-[22px] border bg-card p-6 shadow-[0_14px_40px_-18px_rgb(20_24_48/0.3)]" style={{ ["--i" as string]: 1 }}>
          <AnimatePresence mode="wait" initial={false}>
            {step === "edit" && (
              <motion.div key="edit" initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={SPRING.panel}>
                <TextTabs className="border-b" label="Order side" value={side} onChange={setSide} options={[{ v: "buy", l: `Buy m${symbol}` }, { v: "sell", l: `Sell m${symbol}` }]} />
                {!open && openInfo?.enabled && nextOpen ? (
                  <div className="mt-4 flex items-center justify-between gap-4 py-2">
                    <span className="text-muted-foreground">When</span>
                    <div role="radiogroup" aria-label="When the order fills" className="flex rounded-full bg-secondary p-0.5 text-sm font-semibold">
                      {([["now", "Now"], ["open", "At the open"]] as const).map(([v, l]) => (
                        <button key={v} role="radio" aria-checked={when === v} onClick={() => setWhen(v)} className={cn("rounded-full px-3 py-1", when === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>{l}</button>
                      ))}
                    </div>
                  </div>
                ) : <Row k="Order type" className="mt-4">Market</Row>}
                <div className="flex items-center justify-between gap-3 pt-2 pb-2">
                  <Toggle label="Order in" value={unit} onChange={switchUnit} options={[{ v: "usd", l: "$" }, { v: "tokens", l: "Shares" }]} />
                  <div className="flex w-40 items-center rounded-lg bg-secondary px-3 py-2 focus-within:ring-2 focus-within:ring-move">
                    {unit === "usd" && <span className="text-muted-foreground">$</span>}
                    <input id="order-size" aria-label={unit === "usd" ? "Amount in dollars" : "Number of shares"} inputMode="decimal" value={amount} onChange={(e) => { setPick(null); setAmount(e.target.value.replace(/[^0-9.]/g, "")); }} className="w-full min-w-0 bg-transparent text-right text-lg font-semibold tabular-nums outline-none" />
                  </div>
                </div>
                <div className="pb-1"><Chips label="Quick amounts" options={picks} active={pick} onPick={choose} /></div>
                {atOpen ? (
                  <>
                    <div className="flex items-center justify-between gap-4 py-2">
                      <label htmlFor="order-limit" className="text-muted-foreground">{side === "buy" ? "Pay at most" : "Sell for at least"}</label>
                      <div className="flex w-40 items-center rounded-lg bg-secondary px-3 py-2 focus-within:ring-2 focus-within:ring-move">
                        <span className="text-muted-foreground">$</span>
                        <input id="order-limit" inputMode="decimal" placeholder="Any price" value={limitStr} onChange={(e) => setLimitStr(e.target.value.replace(/[^0-9.]/g, ""))} className="w-full min-w-0 bg-transparent text-right font-semibold tabular-nums outline-none placeholder:font-normal placeholder:text-muted-foreground" />
                      </div>
                    </div>
                    <div className="mt-2 border-t pt-2">
                      <Row k={side === "buy" ? "Est. shares" : "Est. credit"} strong>{openTokens != null ? (side === "buy" ? `~${openTokens.toFixed(6)}` : `~$${(openUsd ?? 0).toFixed(2)}`) : "—"}</Row>
                      <Row k="Price per share">Opening price {side === "buy" ? "+" : "−"} {(fee * 100).toFixed(2)}%</Row>
                      {price != null && openIfUnchanged != null && <Row k="Now, for comparison">${price.toFixed(2)}</Row>}
                    </div>
                    <p className="mt-2 rounded-xl bg-secondary px-3 py-2.5 text-sm">Fills {etTime(nextOpen!)} at the first live price. No overnight spread; the price is whatever the stock opens at.</p>
                  </>
                ) : (
                <div className="mt-2 border-t pt-2">
                  <Row k={side === "buy" ? "Est. shares" : "Est. credit"} strong>{q?.ok ? (side === "buy" && unit === "usd" ? (q.tokens ?? 0).toFixed(6) : `$${(q.notionalUsd ?? 0).toFixed(2)}`) : "—"}</Row>
                  <Row k="Price per share">{price != null ? `$${price.toFixed(2)}` : "—"}</Row>
                </div>
                )}
                {!atOpen && overLimit && <p className="mt-2 rounded-xl bg-secondary px-3 py-2.5 text-sm">{side === "buy" ? `The desk can sell up to $${limit!.toFixed(2)} more of m${symbol} right now. Its limit rises as holders sell back.` : `The desk can pay up to $${limit!.toFixed(2)} right now.`}</p>}
                {!atOpen && !overLimit && q && !q.ok && !pending && <p className="mt-2 rounded-xl bg-secondary px-3 py-2.5 text-sm">{q.reasons.map((r) => r.charAt(0).toUpperCase() + r.slice(1)).join(". ")}.</p>}
        {wallet.me?.deskAccount && (
          <p className="mt-3 rounded-xl bg-secondary px-3 py-2.5 text-sm" role="status">
            This wallet is the desk's own {wallet.me.deskAccount} account ({wallet.account}), so it can't trade with itself. Switch to another account in your wallet; a new one gets test funds here.
          </p>
        )}
                <MoveButton className="mt-5" disabled={cta.disabled} onClick={cta.onClick}>{cta.label}</MoveButton>
                {wallet.address && balance && (
                  <p className="mt-4 text-center text-sm text-muted-foreground">
                    {side === "buy" ? <><b className="text-foreground tabular-nums">${balance.usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b> buying power available</> : <><b className="text-foreground tabular-nums">{heldTokens.toFixed(6)}</b> shares available</>}
                  </p>
                )}
              </motion.div>
            )}

            {step === "review" && atOpen && (
              <motion.div key="review-open" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 12 }} transition={SPRING.panel}>
                <p className="text-lg font-bold">Review your order for the open</p>
                <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
                  {side === "buy"
                    ? <>The desk holds your <b className="text-foreground">${openSize.toFixed(2)}</b> now. At {etTime(nextOpen!)} it buys m{symbol} at the first live price plus {(fee * 100).toFixed(2)}%.</>
                    : <>The desk holds your <b className="text-foreground">{(openTokens ?? 0).toFixed(6)} m{symbol}</b> now. At {etTime(nextOpen!)} it sells them at the first live price minus {(fee * 100).toFixed(2)}%.</>}
                  {limitPrice != null && <> If that’s {side === "buy" ? "above" : "below"} ${limitPrice.toFixed(2)}, you get everything back.</>}
                </p>
                <div className="mt-4 border-t pt-2">
                  <Row k="If it opens unchanged">{openIfUnchanged != null ? `$${openIfUnchanged.toFixed(2)} a share` : "—"}</Row>
                  {price != null && <Row k="Buying now instead">{`$${price.toFixed(2)} a share`}</Row>}
                  <Row k="Cancel">Any time until {openInfo?.cutoffMin ?? 2} min before</Row>
                </div>
                <p className="mt-3 text-sm text-muted-foreground">Your wallet asks you to approve {side === "buy" ? `$${openSize.toFixed(2)} cbUSD` : `${(openTokens ?? 0).toFixed(6)} m${symbol}`}. It waits in a separate account the desk can only fill or refund from.</p>
                <MoveButton className="mt-5" onClick={() => void submitOpen()}>Place order for the open</MoveButton>
                <button className="mt-3 w-full text-sm font-semibold text-muted-foreground hover:text-foreground" onClick={() => setStep("edit")}>Edit order</button>
              </motion.div>
            )}

            {step === "review" && !atOpen && q?.ok && (
              <motion.div key="review" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 12 }} transition={SPRING.panel}>
                <p className="text-lg font-bold">Review your order</p>
                <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
                  You're {side === "buy" ? "buying" : "selling"} <b className="text-foreground">{(q.tokens ?? 0).toFixed(6)} m{symbol}</b> for <b className="text-foreground">${(q.notionalUsd ?? 0).toFixed(2)}</b> at ${price?.toFixed(2)} a share.
                </p>
                <div className="mt-4 border-t pt-2">
                  <Row k="Fair value">${q.fairValue?.toFixed(2)}</Row>
                  <Row k="Spread you pay">{spreadCost != null ? `$${spreadCost.toFixed(2)}` : "—"}</Row>
                  {outcome && <Row k="Break-even at the open">${outcome.breakEven.toFixed(2)}</Row>}
                  {outcome?.chance != null && <Row k="Chance of reaching it">{Math.round(outcome.chance * 100)}%</Row>}
                </div>
                <p className="mt-3 text-sm text-muted-foreground">Your wallet asks you to sign for {side === "buy" ? `$${openSize.toFixed(2)} cbUSD` : `${(q.tokens ?? 0).toFixed(6)} m${symbol}`}. Then both sides settle in one transaction, and the desk pays the gas.</p>
                <MoveButton className="mt-5" onClick={() => void submit()}>{side === "buy" ? "Buy" : "Sell"} m{symbol}</MoveButton>
                <button className="mt-3 w-full text-sm font-semibold text-muted-foreground hover:text-foreground" onClick={() => setStep("edit")}>Edit order</button>
              </motion.div>
            )}

            {step === "working" && (
              <motion.div key="working" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="py-6 text-center">
                <Loader2 className="mx-auto size-9 animate-spin text-move" />
                <p className="mt-4 text-lg font-bold">{stage === "settling" ? "Settling on Base" : "Sign in your wallet"}</p>
                <p className="mt-1 text-sm text-muted-foreground">{stage === "settling" ? (atOpen ? "Moving your money to the order account." : "Both sides move in one transaction.") : "Approve exactly this amount; nothing else can be taken."}</p>
              </motion.div>
            )}

            {step === "done" && placed && (
              <motion.div key="done-open" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={SPRING.panel} className="py-4 text-center">
                <span className="mx-auto grid size-14 place-items-center rounded-full bg-night text-white"><Moon className="size-7" /></span>
                <p className="mt-4 text-lg font-bold">Order placed for the open</p>
                <p className="mt-1 text-sm text-muted-foreground">It fills {etTime(placed.forOpen)}. You can cancel it from Orders for the open until then.</p>
                {placed.txUrl && <ExtLink href={placed.txUrl} className="mt-3 text-sm">View on BaseScan</ExtLink>}
                <MoveButton className="mt-6" onClick={() => { setStep("edit"); setPlaced(null); }}>Done</MoveButton>
              </motion.div>
            )}

            {step === "done" && result?.fill && (
              <motion.div key="done" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={SPRING.panel} className="py-4 text-center">
                <span className="mx-auto grid size-14 place-items-center rounded-full bg-move text-white dark:text-black"><Check className="size-7" strokeWidth={3} /></span>
                <p className="mt-4 text-lg font-bold">{result.fill.side === "buy" || side === "buy" ? "Bought" : "Sold"} {result.fill.tokens.toFixed(6)} m{symbol}</p>
                <p className="mt-1 text-sm text-muted-foreground">at ${result.fill.price.toFixed(2)} a share, ${result.fill.notionalUsd.toFixed(2)} in total</p>
                {result.txUrl && <ExtLink href={result.txUrl} className="mt-3 text-sm">View on BaseScan</ExtLink>}
                <MoveButton className="mt-6" onClick={() => { setStep("edit"); setResult(null); }}>Done</MoveButton>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="mt-6 overflow-hidden rounded-[22px] border bg-card">
          <p className="border-b px-5 py-3.5 font-semibold">Stocks</p>
          <ul>
            {reports.map((r) => {
              const pc = r.reference.previousClose ? ((r.reference.price - r.reference.previousClose) / r.reference.previousClose) * 100 : null;
              return (
                <li key={r.symbol}>
                  <button onClick={() => onSymbol(r.symbol)} className={cn("flex w-full items-center justify-between gap-3 px-5 py-3 text-left hover:bg-accent", r.symbol === symbol && "bg-accent")}>
                    <span><span className="block font-semibold">m{r.symbol}</span><span className="block text-xs text-muted-foreground">{NAMES[r.symbol]}</span></span>
                    <span className={cn("min-w-[76px] rounded-full px-2.5 py-1 text-center text-sm font-semibold tabular-nums", pc == null ? "bg-secondary" : pc >= 0 ? "bg-up/12 text-up" : "bg-down/12 text-down")}>
                      ${r.reference.price.toFixed(2)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </aside>
    </div>
  );
}
