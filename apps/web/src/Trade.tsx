import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { NAMES } from "./names";
import { api, type DealerQuote, type DealerStatus, type PricePoint, type SessionReport } from "./api";
import { TimeChart } from "./charts";
import { age, etTime, localDateTime } from "./format";
import { Chg, Empty, ExtLink, Num, Panel, Pnl, Row, short, Stat, Steps, Tag, td, th, Tick, USD } from "./kit";
import { Outcome } from "./Outcome";
import { approve, ensureChain, isUserRejection, walletApi, type Settled } from "./evm";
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
    const load = () => api.history(symbol).then((p) => live && setPoints(p)).catch(() => {});
    void load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [symbol]);
  return points;
}

function TokenCommand({ open, onOpenChange, reports, onPick }: { open: boolean; onOpenChange: (o: boolean) => void; reports: SessionReport[]; onPick: (s: string) => void }) {
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Select a stock token" description="Search the stock tokens the desk quotes">
      <CommandInput placeholder="Search stock tokens" />
      <CommandList>
        <CommandEmpty>No stock token matches that.</CommandEmpty>
        <CommandGroup>
          {reports.map((r) => {
            const prev = r.reference.previousClose;
            const ch = prev ? ((r.reference.price - prev) / prev) * 100 : null;
            return (
              <CommandItem key={r.symbol} value={`${r.symbol} m${r.symbol} ${NAMES[r.symbol] ?? ""}`} onSelect={() => { onPick(r.symbol); onOpenChange(false); }} className="text-[13px]">
                <span className="w-16 font-semibold">m{r.symbol}</span>
                <span className="text-muted-foreground">{NAMES[r.symbol]}</span>
                <span className="ml-auto tabular-nums">${r.reference.price.toFixed(2)}</span>
                <Chg value={ch} className="w-14 text-right text-[12px]" />
              </CommandItem>
            );
          })}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

function useCountdown(expiresAt?: string) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => setLeft(Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [expiresAt]);
  return left;
}

const COMPONENTS: { key: "baseBps" | "stalenessBps" | "eventBps" | "sizeBps"; label: string }[] = [
  { key: "baseBps", label: "Desk fee" },
  { key: "stalenessBps", label: "Price may have moved since the close" },
  { key: "eventBps", label: "Events ahead" },
  { key: "sizeBps", label: "Order size" },
];
const PRESETS = [50, 100, 500, 1000];
const RANGES = [
  { value: "1d", label: "1D", sessions: 1 },
  { value: "3d", label: "3D", sessions: 3 },
  { value: "1w", label: "1W", sessions: 5 },
] as const;
type Range = (typeof RANGES)[number]["value"];

export function Trade({ symbol, onSymbol, reports, dealer, fills, wallet, onFilled, onOpenFill }: {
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
  const [picking, setPicking] = useState(false);
  const [receipt, setReceipt] = useState<{ res: Settled; side: "buy" | "sell" } | null>(null);
  useEffect(() => setReceipt(null), [symbol, side, amount, unit]);
  const [quote, setQuote] = useState<DealerQuote | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<null | "estimating" | "wallet" | "confirming" | "settling">(null);
  const [range, setRange] = useState<Range>(() => (RANGES.some((r) => r.value === localStorage.getItem("cb-range")) ? (localStorage.getItem("cb-range") as Range) : "3d"));
  const [scrub, setScrub] = useState<PricePoint | null>(null);
  const points = useHistory(symbol);
  const reqId = useRef(0);

  const report = reports.find((r) => r.symbol === symbol);
  const deskRow = dealer?.symbols.find((s) => s.symbol === symbol);
  const unitPrice = (side === "buy" ? deskRow?.ask : deskRow?.bid) ?? deskRow?.fairValue ?? null;
  const entered = Number(amount);
  const size = unit === "usd" ? entered : unitPrice ? Math.round(entered * unitPrice * 100) / 100 : NaN;
  const valid = Number.isFinite(size) && size >= 1 && size <= 2_000;
  const maxTokens = unitPrice ? 2_000 / unitPrice : null;
  const switchUnit = (u: "usd" | "tokens") => {
    if (u === unit || !unitPrice) return;
    if (entered > 0) setAmount(u === "tokens" ? String(+(entered / unitPrice).toFixed(6)) : String(+(entered * unitPrice).toFixed(2)));
    setUnit(u);
  };

  const balance = wallet.me?.balances ?? null;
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
  useEffect(() => {
    if (!quote?.ok || !quote.expiresAt || busy) return;
    const t = setTimeout(() => void refresh(), Math.max(500, Date.parse(quote.expiresAt) - Date.now()));
    return () => clearTimeout(t);
  }, [quote, busy, refresh]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPicking((p) => !p); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function trade() {
    const cfg = wallet.cfg;
    if (!q?.ok || !wallet.token || !wallet.address || !cfg) return;
    const stock = cfg.tokens.stocks[symbol];
    if (!stock) return;
    try {
      const p = await wallet.getProvider();
      await ensureChain(p, cfg);
      let units: bigint, token: string;
      let body: Parameters<typeof walletApi.trade>[1];
      if (side === "buy") {
        const usd = Math.round(size * 100) / 100;
        units = BigInt(Math.round(usd * 10 ** cfg.tokens.usd.decimals));
        token = cfg.tokens.usd.evm;
        body = { symbol, side, sizeUsd: usd, minOut: (q.tokens ?? 0) * 0.99 };
      } else {
        const tokens = unit === "tokens" ? entered : q.tokens ?? 0;
        units = BigInt(Math.floor(tokens * 10 ** stock.decimals));
        token = stock.evm;
        body = { symbol, side, units: units.toString(), minOut: tokens * (q.price ?? 0) * 0.99 };
      }
      await approve(p, wallet.address, token, cfg.vaultEvm, units, setBusy);
      setBusy("settling");
      const res = await walletApi.trade(wallet.token, body);
      if (!res.ok) throw new Error(res.reason ?? "The trade didn't settle.");
      setReceipt({ res, side });
      toast.success(`${side === "buy" ? "Bought" : "Sold"} ${res.fill?.tokens.toFixed(6)} m${symbol} at $${res.fill?.price.toFixed(2)}`, {
        action: res.hashscan ? { label: "HashScan", onClick: () => window.open(res.hashscan, "_blank", "noopener") } : undefined,
      });
      onFilled();
      void refresh();
    } catch (e) {
      if (!isUserRejection(e)) toast.error("Trade not completed", { description: e instanceof Error ? e.message : String(e) });
      void refresh();
    } finally {
      setBusy(null);
      void wallet.refresh(true);
    }
  }

  const pending = valid && (debounced.size !== size || debounced.side !== side || debounced.symbol !== symbol);
  const quoting = loading || pending;
  const q = valid ? quote : null;
  const left = useCountdown(q?.ok ? q.expiresAt : undefined);
  const spreadPct = q?.ok && q.components ? q.components.halfSpreadBps / 100 : null;
  const totalBps = q?.ok && q.components ? q.components.halfSpreadBps : 0;
  const nextOpen = report?.nextCashChange?.opens ? report.nextCashChange.at : null;
  const spreadCost = q?.ok && q.tokens && q.fairValue && q.bid != null && q.ask != null ? Math.abs((side === "buy" ? q.ask : q.bid) - q.fairValue) * q.tokens : null;
  const open = report?.cashOpen;
  const prev = report?.reference.previousClose ?? null;
  const last = q?.ok && q.fairValue ? q.fairValue : report?.reference.price ?? null;
  const shownPrice = scrub?.p ?? last;
  const ch = shownPrice != null && prev ? ((shownPrice - prev) / prev) * 100 : null;
  const band = q?.ok && q.symbol === symbol && q.bid != null && q.ask != null ? { lo: q.bid, hi: q.ask } : deskRow?.bid != null && deskRow?.ask != null ? { lo: deskRow.bid, hi: deskRow.ask } : undefined;
  const sessions = RANGES.find((r) => r.value === range)!.sessions;

  // What the desk can fill on this side right now (stock left to sell you, or cash to pay you).
  const limit = side === "buy" ? deskRow?.maxBuyUsd : deskRow?.maxSellUsd;
  const overLimit = limit != null && valid && size > limit;
  const short_ = balance && q?.ok && (side === "buy" ? balance.usd < size : heldTokens < (unit === "tokens" ? entered : q.tokens ?? 0));
  let cta: { label: string; onClick?: () => void; disabled: boolean };
  if (busy === "estimating" || busy === "wallet") cta = { label: "Approve in your wallet", disabled: true };
  else if (busy === "confirming") cta = { label: "Confirming approval", disabled: true };
  else if (busy === "settling") cta = { label: "Settling on Hedera", disabled: true };
  else if (!wallet.address) cta = { label: wallet.connecting ? "Check your wallet" : "Connect wallet", onClick: () => void wallet.connect(), disabled: wallet.connecting };
  else if (wallet.needsFunds) cta = { label: wallet.funding ? "Sending test funds" : `Get ${wallet.cfg?.fund?.usd.toLocaleString("en-US") ?? "1,000"} test cbUSD`, onClick: () => void wallet.fund(), disabled: wallet.funding };
  else if (!valid) cta = { label: unit === "usd" || !maxTokens ? "Enter $1 to $2,000" : `Enter up to ${maxTokens.toFixed(4)} m${symbol}`, disabled: true };
  else if (overLimit && limit! >= 1) cta = { label: `Use the desk's max, $${Math.floor(limit!)}`, onClick: () => { setUnit("usd"); setAmount(String(Math.floor(limit!))); }, disabled: false };
  else if (overLimit) cta = { label: side === "buy" ? `No m${symbol} left until the open` : "Desk can't buy right now", disabled: true };
  else if (!q?.ok) cta = { label: q?.mode === "paused" ? "Desk paused" : "No quote", disabled: true };
  else if (short_) cta = { label: side === "buy" ? "Not enough cbUSD" : `Not enough m${symbol}`, disabled: true };
  else cta = { label: `${side === "buy" ? "Buy" : "Sell"} m${symbol}`, onClick: () => void trade(), disabled: false };
  const ready = !cta.disabled && !!wallet.address && !wallet.needsFunds && !overLimit;

  const pos = wallet.me?.positions?.find((p) => p.symbol === symbol);
  const worth = deskRow?.bid != null ? heldTokens * deskRow.bid : null;
  const paid = pos && pos.tokens > 0 ? pos.costUsd * Math.min(1, heldTokens / pos.tokens) : null;

  return (
    <div className="grid gap-px border bg-border lg:grid-cols-[minmax(0,1fr)_320px]">
      {/* Symbol header */}
      <section className="flex flex-wrap items-center gap-x-6 gap-y-2 bg-card px-3 py-2.5 lg:col-start-1 lg:row-start-1">
        <button onClick={() => setPicking(true)} className="flex items-baseline gap-2 rounded-[4px] text-left hover:text-brass" aria-label="Change stock">
          <span className="text-[17px] font-semibold">m{symbol}</span>
          <span className="text-muted-foreground">{NAMES[symbol]}</span>
          <ChevronDown className="size-3.5 self-center text-muted-foreground" />
        </button>
        <div className="flex items-baseline gap-2">
          <Tick value={last} className="text-[22px] font-semibold">{shownPrice != null ? `$${shownPrice.toFixed(2)}` : "—"}</Tick>
          <Chg value={ch} />
        </div>
        <Stat label="Desk bid" className="border-l pl-4"><Tick value={band?.lo}>{band ? `$${band.lo.toFixed(2)}` : "—"}</Tick></Stat>
        <Stat label="Desk ask"><Tick value={band?.hi}>{band ? `$${band.hi.toFixed(2)}` : "—"}</Tick></Stat>
        <Stat label="Spread">{spreadPct != null ? `±${spreadPct.toFixed(2)}%` : deskRow?.halfSpreadBps != null ? `±${(deskRow.halfSpreadBps / 100).toFixed(2)}%` : "—"}</Stat>
        <Stat label="Prev close">{prev ? `$${prev.toFixed(2)}` : "—"}</Stat>
        <Stat label="Desk can sell">{deskRow?.maxBuyUsd != null ? `$${deskRow.maxBuyUsd.toFixed(0)}` : deskRow ? `$${deskRow.inventoryValueUsd.toFixed(0)}` : "—"}</Stat>
        <div className="ml-auto">
          {report && (open ? <Tag tone="up">Market open</Tag> : <Tag tone="desk">After hours, last print {age(report.reference.ageSec)} ago</Tag>)}
        </div>
      </section>

      {/* Chart */}
      <Panel
        className="lg:col-start-1 lg:row-start-2"
        title={scrub ? etTime(new Date(scrub.t).toISOString()) : "Price"}
        right={
          <div className="flex" role="radiogroup" aria-label="Chart range">
            {RANGES.map((r) => (
              <button key={r.value} role="radio" aria-checked={range === r.value} onClick={() => { setRange(r.value); localStorage.setItem("cb-range", r.value); }} className={cn("h-6 px-2 text-[11px]", range === r.value ? "text-foreground shadow-[inset_0_-2px_0_var(--primary)]" : "text-muted-foreground hover:text-foreground")}>{r.label}</button>
            ))}
          </div>
        }
      >
        <TimeChart
          points={points}
          maxSessions={sessions}
          height={280}
          gapMs={2 * 3_600_000}
          now={Date.now()}
          band={band}
          reference={prev ? { value: prev, label: "prev close" } : undefined}
          onHover={setScrub}
          format={(n) => `$${n.toFixed(2)}`}
          timeLabel={(t) => etTime(new Date(t).toISOString())}
          tickLabel={(t) => new Date(t).toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric" })}
          label={`m${symbol} price over the last ${sessions === 1 ? "session" : `${sessions} sessions`}, closed hours shaded, the desk's bid and ask at the right edge`}
        />
      </Panel>

      {/* Order ticket */}
      <Panel className="lg:col-start-2 lg:row-span-2 lg:row-start-1" title="Order" right={q?.ok && !busy ? <span className="tabular-nums">price held {left}s</span> : quoting ? "pricing…" : null} bodyClassName="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Side">
          {(["buy", "sell"] as const).map((s) => (
            <button key={s} role="radio" aria-checked={side === s} onClick={() => setSide(s)} className={cn("h-8 rounded-[4px] border text-[13px] font-semibold transition-colors", side === s ? (s === "buy" ? "border-up/60 bg-up/15 text-up" : "border-down/60 bg-down/15 text-down") : "text-muted-foreground hover:text-foreground")}>
              {s === "buy" ? "Buy" : "Sell"}
            </button>
          ))}
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
            <label htmlFor="order-size">{side === "sell" ? "You sell" : "You pay"}</label>
            <span className="flex">
              {(["usd", "tokens"] as const).map((u) => (
                <button key={u} onClick={() => switchUnit(u)} className={cn("px-1.5", unit === u ? "text-foreground underline underline-offset-2" : "hover:text-foreground")}>{u === "usd" ? "USD" : `m${symbol}`}</button>
              ))}
            </span>
          </div>
          <div className="flex h-10 items-center rounded-[4px] border bg-background px-2.5 focus-within:border-primary">
            {unit === "usd" && <span className="mr-1 text-muted-foreground">$</span>}
            <input id="order-size" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} className="w-full min-w-0 bg-transparent text-[17px] font-medium tabular-nums outline-none" aria-label={unit === "usd" ? "Order size in US dollars" : `Order size in m${symbol} tokens`} />
            <span className="text-muted-foreground">{unit === "usd" ? "cbUSD" : `m${symbol}`}</span>
          </div>
          <div className="mt-1.5 flex items-center gap-1">
            {PRESETS.map((p) => (
              <button key={p} onClick={() => { setUnit("usd"); setAmount(String(p)); }} className={cn("h-6 flex-1 rounded-[3px] border text-[11px] tabular-nums", unit === "usd" && entered === p ? "border-primary/60 text-brass" : "text-muted-foreground hover:text-foreground")}>{p >= 1000 ? `${p / 1000}k` : p}</button>
            ))}
            {wallet.address && balance && <button onClick={setMax} className="h-6 flex-1 rounded-[3px] border text-[11px] text-muted-foreground hover:text-foreground">Max</button>}
          </div>
        </div>

        <div className={cn("flex flex-col text-[12px] transition-opacity", quoting && "opacity-50")}>
          <Row k="You get">{q?.ok ? (side === "buy" && unit === "usd" ? <><Num value={q.tokens ?? 0} format={{ minimumFractionDigits: 6, maximumFractionDigits: 6 }} /> m{symbol}</> : <Num value={q.notionalUsd ?? 0} format={USD} />) : "—"}</Row>
          <Row k="Price">{q?.ok ? `$${(side === "buy" ? q.ask : q.bid)?.toFixed(2)}` : "—"}</Row>
          <Row k="Fair value">{q?.ok ? `$${q.fairValue?.toFixed(2)}` : "—"}</Row>
          <Row k={
            <Popover>
              <PopoverTrigger className="underline decoration-dotted underline-offset-2 hover:text-foreground">Spread cost</PopoverTrigger>
              <PopoverContent className="w-72 rounded-[4px] p-3 text-[12px]">
                <p className="mb-2 font-semibold">±{spreadPct?.toFixed(2)}% from fair value</p>
                {q?.ok && q.components && COMPONENTS.filter((c) => c.key === "baseBps" || (q.components?.[c.key] ?? 0) >= 0.05).map((c) => {
                  const v = q.components![c.key];
                  return (
                    <div key={c.key} className="py-1">
                      <div className="flex justify-between"><span className="text-muted-foreground">{c.label}</span><span className="tabular-nums">{(v / 100).toFixed(2)}%</span></div>
                      <div className="mt-1 h-[3px] bg-muted"><div className="h-full bg-primary" style={{ width: `${totalBps ? (v / totalBps) * 100 : 0}%` }} /></div>
                    </div>
                  );
                })}
                {q?.ok && q.mode !== "open" && <p className="mt-2 text-muted-foreground">Last real price {age(q.referenceAgeSec ?? 0)} ago. The width covers how far it could move before the open.</p>}
              </PopoverContent>
            </Popover>
          }>{spreadCost != null ? `$${spreadCost.toFixed(2)}` : "—"}</Row>
          {q?.ok && q.mode !== "open" && nextOpen && <Row k="Exchange opens">{etTime(nextOpen)}</Row>}
        </div>

        {overLimit ? (
          <p className="rounded-[4px] border border-warn/40 bg-warn/10 px-2.5 py-2 text-[12px] text-warn" role="status">
            {side === "buy" ? `The desk has $${limit!.toFixed(2)} of m${symbol} left. It restocks from the issuer when the exchange opens.` : `The desk can pay up to $${limit!.toFixed(2)} right now.`}
          </p>
        ) : q && !q.ok ? (
          <p className="rounded-[4px] border border-warn/40 bg-warn/10 px-2.5 py-2 text-[12px] text-warn" role="status">{q.mode === "paused" ? "Desk paused: " : ""}{q.reasons.map((r) => r.charAt(0).toUpperCase() + r.slice(1)).join(". ")}.</p>
        ) : null}

        <button
          disabled={cta.disabled}
          onClick={cta.onClick}
          className={cn(
            "h-10 rounded-[4px] text-[14px] font-semibold transition-colors disabled:cursor-not-allowed",
            ready ? (side === "buy" ? "bg-up text-background hover:bg-up/90" : "bg-down text-background hover:bg-down/90") : cta.disabled ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground hover:bg-primary/90",
          )}
        >
          {busy && <span className="mr-2 inline-block size-3 animate-spin rounded-full border-2 border-current border-t-transparent align-[-1px]" />}
          {cta.label}
        </button>
        <Steps steps={["Connect", "Approve amount", "Settled on Hedera"]} active={!wallet.address ? 0 : busy === "settling" ? 2 : 1} done={receipt ? 3 : !wallet.address ? 0 : busy === "settling" ? 2 : 1} />
        {receipt?.res.fill && (
          <p className="border-t pt-2 text-[12px]" role="status">
            <span className="text-up">{receipt.side === "buy" ? "Bought" : "Sold"} {receipt.res.fill.tokens.toFixed(6)} at ${receipt.res.fill.price.toFixed(2)}</span>
            {receipt.res.hashscan && <> <ExtLink href={receipt.res.hashscan} className="text-muted-foreground">HashScan</ExtLink></>}
          </p>
        )}
      </Panel>

      {/* Profit or loss at the open */}
      <Panel className="lg:col-start-1 lg:row-start-3" title={side === "buy" ? `Buy now, sell back ${open ? "later" : "at the open"}: profit or loss` : `Sell now vs at the ${open ? "later" : "open"}`} right={`$${size >= 1 ? size.toFixed(0) : "—"} order`}>
        {q?.ok ? <Outcome q={q} symbol={symbol} side={side} closed={q.mode !== "open"} /> : <Empty>{valid ? "No price for this order size." : "Enter an order size to see the outcome."}</Empty>}
      </Panel>

      {/* Account */}
      <Panel className="lg:col-start-2 lg:row-start-3" title="Your account" bodyClassName="flex flex-col text-[12px]">
        {!wallet.address ? (
          <Empty>Connect a wallet to see balances and positions.</Empty>
        ) : (
          <>
            <Row k="cbUSD">{balance ? balance.usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}</Row>
            <Row k="HBAR for fees">{balance ? balance.hbar.toFixed(2) : "—"}</Row>
            <div className="my-1.5 border-t" />
            <Row k={`m${symbol} held`}>{heldTokens.toFixed(6)}</Row>
            <Row k="Worth at desk bid">{worth != null ? `$${worth.toFixed(2)}` : "—"}</Row>
            <Row k="You paid">{paid != null ? `$${paid.toFixed(2)}` : "—"}{pos?.avgPrice ? <span className="text-muted-foreground"> @ ${pos.avgPrice.toFixed(2)}</span> : null}</Row>
            <Row k="P&L if sold now"><Pnl value={worth != null && paid != null ? worth - paid : null} /></Row>
            {pos && Math.abs(pos.realizedUsd) >= 0.005 && <Row k="Realised"><Pnl value={pos.realizedUsd} /></Row>}
            {heldTokens > 0 && <button onClick={() => { setSide("sell"); setUnit("tokens"); setAmount(String(Math.floor(heldTokens * 1e6) / 1e6)); }} className="mt-2 h-7 rounded-[4px] border text-[12px] text-muted-foreground hover:text-foreground">Sell all m{symbol}</button>}
          </>
        )}
      </Panel>

      {/* Trades tape */}
      <Panel className="lg:col-span-2 lg:row-start-4" title="Recent trades" right={<span>all stocks, newest first</span>} flush>
        {fills.length === 0 ? <div className="px-3"><Empty>No trades yet.</Empty></div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="border-b"><tr><th className={th}>Time</th><th className={th}>Stock</th><th className={th}>Side</th><th className={cn(th, "text-right")}>Tokens</th><th className={cn(th, "text-right")}>Price</th><th className={cn(th, "text-right")}>Fair</th><th className={cn(th, "text-right")}>Size</th><th className={th}>Trader</th></tr></thead>
              <tbody className="divide-y">
                {fills.slice(0, 10).map((f) => (
                  <tr key={f.txId} onClick={() => onOpenFill(f)} className={cn("cursor-pointer hover:bg-accent/60", f.symbol === symbol && "bg-primary/[0.04]")}>
                    <td className={cn(td, "text-muted-foreground")}>{localDateTime(f.at ?? f.consensusAt ?? "")}</td>
                    <td className={cn(td, "font-medium")}>m{f.symbol}</td>
                    <td className={cn(td, f.side === "buy" ? "text-up" : "text-down")}>{f.side === "buy" ? "Buy" : "Sell"}</td>
                    <td className={cn(td, "text-right")}>{f.tokens.toFixed(4)}</td>
                    <td className={cn(td, "text-right")}>${f.price.toFixed(2)}</td>
                    <td className={cn(td, "text-right text-muted-foreground")}>${f.fairValue.toFixed(2)}</td>
                    <td className={cn(td, "text-right")}>${f.notionalUsd.toFixed(2)}</td>
                    <td className={cn(td, "text-muted-foreground")}>{short(f.taker)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <TokenCommand open={picking} onOpenChange={setPicking} reports={reports} onPick={onSymbol} />
    </div>
  );
}
