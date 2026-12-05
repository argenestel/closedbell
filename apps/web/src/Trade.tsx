import { AnimatePresence, motion } from "motion/react";
import { ArrowDown, ArrowDownUp, BadgeCheck, CandlestickChart, ChevronDown, Clock, Coins, ExternalLink, Info, Link2, Moon, PenLine, PlugZap, Sparkles, Sun, Wallet as WalletIcon, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { NAMES } from "./names";
import { api, type DealerQuote, type DealerStatus, type PricePoint, type SessionReport } from "./api";
import { TimeChart } from "./charts";
import { age, etTime, localDateTime } from "./format";
import { Delta, EmptyState, Num, SectionCard, signed, SPRING, StockAvatar, Steps, Tone, USD } from "./kit";
import { Outcome } from "./Outcome";
import { approve, ensureChain, isUserRejection, walletApi, type Settled } from "./evm";
import type { Wallet } from "./WalletButton";

export type { Fill } from "./fills";
import type { Fill } from "./fills";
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
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Select a stock token" description="Search the eight stock tokens the desk quotes">
      <CommandInput placeholder="Search stock tokens" />
      <CommandList>
        <CommandEmpty>No stock token matches that.</CommandEmpty>
        <CommandGroup heading="Stock tokens">
          {reports.map((r) => {
            const prev = r.reference.previousClose;
            const ch = prev ? ((r.reference.price - prev) / prev) * 100 : null;
            return (
              <CommandItem key={r.symbol} value={`${r.symbol} m${r.symbol} ${NAMES[r.symbol] ?? ""}`} onSelect={() => { onPick(r.symbol); onOpenChange(false); }} className="gap-3 py-2.5">
                <StockAvatar symbol={r.symbol} size={30} />
                <span className="flex flex-col"><b>m{r.symbol}</b><span className="text-xs text-muted-foreground">{NAMES[r.symbol]}</span></span>
                <span className="ml-auto flex flex-col items-end"><b className="tabular-nums">${r.reference.price.toFixed(2)}</b><Delta value={ch} className="px-1.5 py-0" /></span>
              </CommandItem>
            );
          })}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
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
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground" title="The price is guaranteed until the ring empties">
      <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true" className="-rotate-90">
        <circle cx="9" cy="9" r="7" fill="none" stroke="var(--border)" strokeWidth="2.5" />
        <circle cx="9" cy="9" r="7" fill="none" stroke="var(--primary)" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - frac)} style={{ transition: "stroke-dashoffset 0.25s linear" }} />
      </svg>
      <span className="tabular-nums">Price held {Math.ceil(left / 1000)}s</span>
    </span>
  );
}

const COMPONENTS: { key: "baseBps" | "stalenessBps" | "eventBps" | "sizeBps"; label: string }[] = [
  { key: "baseBps", label: "Desk fee" },
  { key: "stalenessBps", label: "Price may have moved" },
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
const STEPS = [
  { icon: WalletIcon, label: "Connect" },
  { icon: PenLine, label: "Approve amount" },
  { icon: Zap, label: "Settled on Hedera" },
];

function MarketCard({ symbol, report, quote, dealer }: { symbol: string; report?: SessionReport; quote: DealerQuote | null; dealer: DealerStatus | null }) {
  const points = useHistory(symbol);
  const [scrub, setScrub] = useState<PricePoint | null>(null);
  const [range, setRange] = useState<Range>(() => (RANGES.some((r) => r.value === localStorage.getItem("cb-range")) ? (localStorage.getItem("cb-range") as Range) : "3d"));
  const sessions = RANGES.find((r) => r.value === range)!.sessions;
  const row = dealer?.symbols.find((s) => s.symbol === symbol);
  const price = quote?.ok && quote.fairValue ? quote.fairValue : report?.reference.price ?? null;
  const prev = report?.reference.previousClose ?? null;
  const shown = scrub?.p ?? price;
  const ch = shown != null && prev ? ((shown - prev) / prev) * 100 : null;
  const band = quote?.ok && quote.symbol === symbol && quote.bid != null && quote.ask != null ? { lo: quote.bid, hi: quote.ask } : row?.bid != null && row?.ask != null ? { lo: row.bid, hi: row.ask } : undefined;
  const spreadBps = quote?.ok && quote.symbol === symbol && quote.components ? quote.components.halfSpreadBps : row?.halfSpreadBps ?? null;
  const open = report?.cashOpen;

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <CardContent className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <StockAvatar symbol={symbol} size={48} />
            <div>
              <h1 className="flex items-baseline gap-2 text-2xl font-extrabold tracking-tight">m{symbol} <span className="text-base font-semibold text-muted-foreground">{NAMES[symbol]}</span></h1>
              <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
                {open ? <Sun className="size-3.5 text-warn" /> : <Moon className="size-3.5 text-moon" />}
                {report ? (open ? "Exchange open, live price" : `Last real price ${age(report.reference.ageSec)} ago`) : "Loading"}
              </p>
            </div>
          </div>
          <div className="text-right">
            <div className="text-3xl font-extrabold tracking-tight">{shown != null ? <Num value={shown} format={USD} /> : "—"}</div>
            <div className="mt-1 flex items-center justify-end gap-2 text-xs text-muted-foreground">
              <Delta value={ch} />
              <span>{scrub ? etTime(new Date(scrub.t).toISOString()) : open ? "today" : "last session"}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <ToggleGroup type="single" size="sm" variant="outline" value={range} onValueChange={(v) => { if (v) { setRange(v as Range); localStorage.setItem("cb-range", v); } }} aria-label="Chart range">
            {RANGES.map((r) => <ToggleGroupItem key={r.value} value={r.value} className="px-3 font-bold">{r.label}</ToggleGroupItem>)}
          </ToggleGroup>
          <Button variant="ghost" size="sm" className="rounded-full text-muted-foreground" onClick={() => { void navigator.clipboard?.writeText(`${location.origin}/trade/${symbol}`); toast.success("Link copied"); }}>
            <Link2 /> Share
          </Button>
        </div>
        <TimeChart
          points={points}
          maxSessions={sessions}
          height={250}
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
      </CardContent>
      <div className="grid grid-cols-2 border-t sm:grid-cols-4">
        {[
          { k: "Desk spread", v: spreadBps != null ? `±${(spreadBps / 100).toFixed(2)}%` : "—", icon: ArrowDownUp },
          { k: "Desk holds", v: row ? `$${row.inventoryValueUsd.toFixed(0)}` : "—", icon: Coins },
          { k: "Bid / ask", v: band ? `$${band.lo.toFixed(2)} / $${band.hi.toFixed(2)}` : "—", icon: CandlestickChart },
          { k: "Previous close", v: prev ? `$${prev.toFixed(2)}` : "—", icon: Clock },
        ].map((s, i) => (
          <div key={s.k} className={cn("flex items-center gap-2.5 px-5 py-3.5", i > 0 && "sm:border-l", i % 2 === 1 && "border-l", i >= 2 && "border-t sm:border-t-0")}>
            <s.icon className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0"><div className="text-[11px] font-semibold text-muted-foreground">{s.k}</div><div className="truncate text-sm font-bold tabular-nums">{s.v}</div></div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function PositionCard({ symbol, wallet, bid, onSellAll }: { symbol: string; wallet: Wallet; bid: number | null; onSellAll: (tokens: number) => void }) {
  const held = wallet.me?.balances?.stocks[symbol] ?? 0;
  const pos = wallet.me?.positions?.find((p) => p.symbol === symbol);
  if (!wallet.address || (held <= 0 && !pos)) return null;
  const worth = bid != null ? held * bid : null;
  const cost = pos && pos.tokens > 0 ? pos.costUsd * Math.min(1, held / pos.tokens) : null;
  const pnl = worth != null && cost != null ? worth - cost : null;
  return (
    <SectionCard title="Your position" icon={BadgeCheck} action={held > 0 ? <Button size="sm" variant="outline" className="rounded-full" onClick={() => onSellAll(held)}>Sell all</Button> : undefined}>
      <div className="grid grid-cols-2 gap-3">
        <div><div className="text-[11px] font-semibold text-muted-foreground">You hold</div><div className="font-bold tabular-nums">{held.toFixed(6)} m{symbol}</div></div>
        <div><div className="text-[11px] font-semibold text-muted-foreground">Worth now (desk bid)</div><div className="font-bold tabular-nums">{worth != null ? `$${worth.toFixed(2)}` : "—"}</div></div>
        <div><div className="text-[11px] font-semibold text-muted-foreground">You paid</div><div className="font-bold tabular-nums">{cost != null ? `$${cost.toFixed(2)}` : "—"}{pos?.avgPrice ? <span className="ml-1 text-xs font-semibold text-muted-foreground">@ ${pos.avgPrice.toFixed(2)}</span> : null}</div></div>
        <div>
          <div className="text-[11px] font-semibold text-muted-foreground">If you sold now</div>
          <div className={cn("font-extrabold tabular-nums", pnl == null ? "" : pnl >= 0 ? "text-up" : "text-down")}>{pnl != null ? signed(pnl) : "—"}{pnl != null && cost ? <span className="ml-1 text-xs font-bold">({((pnl / cost) * 100).toFixed(1)}%)</span> : null}</div>
        </div>
      </div>
      {pos && Math.abs(pos.realizedUsd) >= 0.005 && <p className="mt-3 text-xs text-muted-foreground">Already realised from earlier sells: <b className={pos.realizedUsd >= 0 ? "text-up" : "text-down"}>{signed(pos.realizedUsd)}</b></p>}
    </SectionCard>
  );
}

function RecentTrades({ symbol, fills, onOpenFill }: { symbol: string; fills: Fill[]; onOpenFill: (f: Fill) => void }) {
  const mine = fills.filter((f) => f.symbol === symbol).slice(0, 5);
  return (
    <SectionCard title={`Recent m${symbol} trades`} icon={Clock}>
      {mine.length === 0 ? (
        <EmptyState icon={Sparkles} title="No trades yet">The first one settles on Hedera and shows up here.</EmptyState>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {mine.map((f, i) => {
            const youBought = f.side === "buy";
            return (
              <motion.li key={f.txId} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ ...SPRING.soft, delay: i * 0.04 }}>
                <button onClick={() => onOpenFill(f)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-accent">
                  <span className={cn("grid size-8 place-items-center rounded-full", youBought ? "bg-up/12 text-up" : "bg-moon/12 text-moon")}><ArrowDown className={cn("size-4", youBought ? "" : "rotate-180")} /></span>
                  <span className="flex-1">
                    <span className="block text-sm font-semibold">{youBought ? "Bought from the desk" : "Sold to the desk"}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">{f.tokens.toFixed(4)} at ${f.price.toFixed(2)}</span>
                  </span>
                  <span className="text-right">
                    <span className="block text-sm font-bold tabular-nums">${f.notionalUsd.toFixed(2)}</span>
                    <span className="block text-xs text-muted-foreground">{localDateTime(f.at ?? f.consensusAt ?? "")}</span>
                  </span>
                </button>
              </motion.li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}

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
  const reqId = useRef(0);
  const ticketRef = useRef<HTMLDivElement>(null);
  const [ticketInView, setTicketInView] = useState(true);
  useEffect(() => {
    const el = ticketRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setTicketInView(e.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const report = reports.find((r) => r.symbol === symbol);
  const deskRow = dealer?.symbols.find((s) => s.symbol === symbol);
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
  const toTicket = (s: "buy" | "sell") => {
    setSide(s);
    ticketRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(() => document.getElementById("order-size")?.focus({ preventScroll: true }), 400);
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

  const done = (res: Settled) => {
    setReceipt({ res, side });
    toast.success(`You ${side === "buy" ? "bought" : "sold"} m${symbol}`, {
      description: `${res.fill?.tokens.toFixed(6)} at $${res.fill?.price.toFixed(2)}, settled on Hedera.`,
      action: res.hashscan ? { label: "HashScan", onClick: () => window.open(res.hashscan, "_blank", "noopener") } : undefined,
    });
    onFilled();
    void refresh();
  };

  /** Approve exactly what this order pays in the wallet, then the desk settles both sides in one transaction. */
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
      done(res);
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
  const spreadPct = q?.ok && q.components ? q.components.halfSpreadBps / 100 : null;
  const totalBps = q?.ok && q.components ? q.components.halfSpreadBps : 0;
  const nextOpen = report?.nextCashChange?.opens ? report.nextCashChange.at : null;
  const ttl = q?.ok && q.mode === "open" ? 15 : 30;
  const spreadCost = q?.ok && q.tokens && q.fairValue && q.bid != null && q.ask != null ? Math.abs((side === "buy" ? q.ask : q.bid) - q.fairValue) * q.tokens : null;
  const skew = q?.ok && q.components ? q.components.skewBps : 0;

  const short = balance && q?.ok && (side === "buy" ? balance.usd < size : heldTokens < (unit === "tokens" ? entered : q.tokens ?? 0));
  let cta: { label: string; onClick?: () => void; disabled: boolean; icon?: typeof Zap };
  if (busy === "estimating" || busy === "wallet") cta = { label: "Approve in your wallet", disabled: true };
  else if (busy === "confirming") cta = { label: "Confirming approval", disabled: true };
  else if (busy === "settling") cta = { label: "Settling on Hedera", disabled: true };
  else if (!wallet.address) cta = { label: wallet.connecting ? "Check your wallet" : "Connect wallet", onClick: () => void wallet.connect(), disabled: wallet.connecting, icon: PlugZap };
  else if (wallet.needsFunds) cta = { label: wallet.funding ? "Sending test funds" : `Get ${wallet.cfg?.fund?.usd.toLocaleString("en-US") ?? "1,000"} test cbUSD`, onClick: () => void wallet.fund(), disabled: wallet.funding, icon: Sparkles };
  else if (!valid) cta = { label: unit === "usd" || !maxTokens ? "Enter $1 to $2,000" : `Enter up to ${maxTokens.toFixed(4)} m${symbol}`, disabled: true };
  else if (!q?.ok) cta = { label: q?.mode === "paused" ? "Desk paused" : "No quote", disabled: true };
  else if (short) cta = { label: side === "buy" ? "Not enough cbUSD" : `Not enough m${symbol}`, disabled: true };
  else cta = { label: `${side === "buy" ? "Buy" : "Sell"} m${symbol}${receipt ? " again" : ""}`, onClick: () => void trade(), disabled: false, icon: Zap };
  const stepActive = !wallet.address ? 0 : busy === "settling" ? 2 : 1;
  const stepDone = receipt ? 3 : !wallet.address ? 0 : busy === "settling" ? 2 : 1;

  const legBox = "rounded-2xl border bg-muted/40 p-4 transition-colors focus-within:border-primary/50 focus-within:bg-muted/60";
  const TokenButton = () => (
    <button onClick={() => setPicking(true)} className="flex shrink-0 items-center gap-2 rounded-full border bg-card py-1 pl-1 pr-3 font-bold shadow-sm transition-colors hover:bg-accent" aria-label={`m${symbol}, change stock`}>
      <StockAvatar symbol={symbol} size={26} /> m{symbol} <ChevronDown className="size-4 text-muted-foreground" />
    </button>
  );
  const UsdChip = () => <span className="flex shrink-0 items-center gap-2 rounded-full border bg-card py-1 pl-1 pr-3 font-bold"><span className="grid size-[26px] place-items-center rounded-full bg-[linear-gradient(140deg,#5eead4,#0f766e)] text-xs font-extrabold text-[#f0fdfa]">$</span>cbUSD</span>;

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
      <div className="flex min-w-0 flex-col gap-5">
        <MarketCard symbol={symbol} report={report} quote={q} dealer={dealer} />
        <div className="hidden lg:block">
          {q?.ok && (
            <SectionCard title={side === "buy" ? "If you buy now" : "If you sell now"} icon={Sparkles} action={<Tone tone={q.mode === "open" ? "up" : "moon"}>{q.mode === "open" ? <Sun className="size-3" /> : <Moon className="size-3" />}{q.mode === "open" ? "Market open" : "After hours"}</Tone>}>
              <Outcome q={q} symbol={symbol} side={side} closed={q.mode !== "open"} />
            </SectionCard>
          )}
        </div>
        <div className="hidden lg:block"><RecentTrades symbol={symbol} fills={fills} onOpenFill={onOpenFill} /></div>
      </div>

      <div className="flex flex-col gap-5 lg:sticky lg:top-20" ref={ticketRef}>
        <Card className="gap-0 py-0 shadow-[0_24px_60px_-30px_rgb(0_0_0/0.6)]">
          <CardContent className="flex flex-col gap-3 p-4">
            <div className="flex items-center justify-between">
              <Tabs value={side} onValueChange={(v) => setSide(v as "buy" | "sell")}>
                <TabsList className="h-10 rounded-full p-1">
                  <TabsTrigger value="buy" className="rounded-full px-5 font-bold data-[state=active]:text-up">Buy</TabsTrigger>
                  <TabsTrigger value="sell" className="rounded-full px-5 font-bold data-[state=active]:text-down">Sell</TabsTrigger>
                </TabsList>
              </Tabs>
              {q?.ok && q.expiresAt && !busy ? <ExpiryRing key={q.quoteId} expiresAt={q.expiresAt} ttlSec={ttl} /> : quoting ? <span className="animate-pulse text-xs font-semibold text-muted-foreground">Getting a price…</span> : null}
            </div>

            <div className={legBox}>
              <div className="flex items-center justify-between">
                <label className="text-[13px] font-semibold text-muted-foreground" htmlFor="order-size">{side === "sell" ? "You sell" : unit === "tokens" ? "You buy" : "You pay"}</label>
                <ToggleGroup type="single" size="sm" value={unit} onValueChange={(v) => v && switchUnit(v as "usd" | "tokens")} aria-label="Enter the order in">
                  <ToggleGroupItem value="usd" className="h-7 rounded-full px-2.5 text-xs font-bold">$</ToggleGroupItem>
                  <ToggleGroupItem value="tokens" className="h-7 rounded-full px-2.5 text-xs font-bold">Tokens</ToggleGroupItem>
                </ToggleGroup>
              </div>
              <div className="mt-2 flex items-center gap-2">
                {unit === "usd" && <span className="text-3xl font-bold text-muted-foreground">$</span>}
                <input id="order-size" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} className="w-full min-w-0 bg-transparent text-4xl font-extrabold tracking-tight tabular-nums outline-none placeholder:text-muted-foreground" placeholder="0" aria-label={unit === "usd" ? "Order size in US dollars" : `Order size in m${symbol} tokens`} />
                {side === "buy" && unit === "usd" ? <UsdChip /> : <TokenButton />}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {PRESETS.map((p) => (
                  <button key={p} onClick={() => { setUnit("usd"); setAmount(String(p)); }} className={cn("rounded-full border px-3 py-1 text-xs font-bold transition-colors", unit === "usd" && entered === p ? "border-primary/60 bg-primary/15 text-brass" : "text-muted-foreground hover:text-foreground")}>${p.toLocaleString("en-US")}</button>
                ))}
                {wallet.address && balance && (
                  <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
                    <WalletIcon className="size-3.5" />
                    <span className="tabular-nums">{side === "buy" ? `${balance.usd.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : heldTokens.toFixed(4)}</span>
                    <button className="font-bold text-brass hover:underline disabled:opacity-40" onClick={setMax} disabled={side === "buy" ? balance.usd <= 0 : heldTokens <= 0}>Max</button>
                  </span>
                )}
              </div>
            </div>

            <div className="relative z-10 -my-5 flex justify-center">
              <motion.button key={side} initial={{ rotate: -180, scale: 0.8 }} animate={{ rotate: 0, scale: 1 }} transition={SPRING.panel} onClick={() => setSide(side === "buy" ? "sell" : "buy")} className="grid size-10 place-items-center rounded-xl border-4 border-card bg-secondary text-foreground hover:text-primary" aria-label="Switch between buying and selling">
                <ArrowDown className="size-4" />
              </motion.button>
            </div>

            <div className={legBox}>
              <p className="text-[13px] font-semibold text-muted-foreground">{side === "buy" && unit === "tokens" ? "You pay" : "You get"}</p>
              <div className="mt-2 flex items-center gap-2">
                <span className={cn("w-full min-w-0 truncate text-4xl font-extrabold tracking-tight transition-opacity", quoting && "opacity-40")}>
                  {tokensOut ? <Num value={q?.ok ? q.tokens ?? 0 : 0} format={{ minimumFractionDigits: 6, maximumFractionDigits: 6 }} /> : <Num value={q?.ok ? q.notionalUsd ?? 0 : 0} format={USD} />}
                </span>
                {tokensOut ? <TokenButton /> : <UsdChip />}
              </div>
            </div>

            {q && !q.ok ? (
              <div className={cn("flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm", q.mode === "paused" ? "border-warn/30 bg-warn/10" : "border-down/30 bg-down/10")} role="status">
                <Info className="mt-0.5 size-4 shrink-0" />
                <span><b>{q.mode === "paused" ? "Desk paused. " : "No quote. "}</b>{q.reasons.map((r) => r.charAt(0).toUpperCase() + r.slice(1)).join(". ")}.</span>
              </div>
            ) : q?.ok ? (
              <div className="flex flex-col gap-2 rounded-xl bg-muted/40 px-3 py-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-muted-foreground">{q.mode === "open" ? <Sun className="size-3.5 text-warn" /> : <Moon className="size-3.5 text-moon" />}{q.mode === "open" ? "Live price" : `After hours${nextOpen ? `, opens ${etTime(nextOpen)}` : ""}`}</span>
                </div>
                <div className="flex items-center justify-between"><span className="text-muted-foreground">Price per token</span><span className="font-bold tabular-nums">${(side === "buy" ? q.ask : q.bid)?.toFixed(2)} <span className="font-semibold text-muted-foreground">vs ${q.fairValue?.toFixed(2)} fair</span></span></div>
                <div className="flex items-center justify-between">
                  <Popover>
                    <PopoverTrigger className="flex items-center gap-1 text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground">Spread cost <Info className="size-3.5" /></PopoverTrigger>
                    <PopoverContent className="w-80">
                      <p className="mb-3 text-sm font-bold">Why the price is ±{spreadPct?.toFixed(2)}% from fair</p>
                      <ul className="flex flex-col gap-2.5">
                        {COMPONENTS.filter((c) => c.key === "baseBps" || (q.components?.[c.key] ?? 0) >= 0.05).map((c) => {
                          const v = q.components![c.key];
                          return (
                            <li key={c.key} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 text-sm">
                              <span>{c.label}</span><span className="font-bold tabular-nums">{(v / 100).toFixed(2)}%</span>
                              <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted"><motion.span className="block h-full rounded-full bg-primary" initial={{ width: 0 }} animate={{ width: `${totalBps ? (v / totalBps) * 100 : 0}%` }} transition={SPRING.soft} /></span>
                            </li>
                          );
                        })}
                      </ul>
                      {q.mode !== "open" && <p className="mt-3 text-xs text-muted-foreground">The last real price is {age(q.referenceAgeSec ?? 0)} old. The extra width covers how far it could move before the open.</p>}
                      {Math.abs(skew) >= 0.5 && <p className="mt-2 text-xs text-muted-foreground">Prices lean {skew < 0 ? "lower: the desk holds extra and would rather sell" : "higher: the desk would rather buy"}.</p>}
                      {q.reasons?.filter((r) => r.includes("AI analyst")).map((r) => <p key={r} className="mt-2 text-xs text-muted-foreground">{r.replace(/^event risk: /, "")}</p>)}
                    </PopoverContent>
                  </Popover>
                  <span className="font-bold tabular-nums">{spreadCost != null ? `$${spreadCost.toFixed(2)}` : "—"} <span className="font-semibold text-muted-foreground">±{spreadPct?.toFixed(2)}%</span></span>
                </div>
              </div>
            ) : null}

            <AnimatePresence>
              {receipt?.res.fill && (
                <motion.div initial={{ opacity: 0, scale: 0.96, height: 0 }} animate={{ opacity: 1, scale: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={SPRING.panel} className="overflow-hidden" role="status">
                  <div className="flex items-center gap-3 rounded-xl border border-up/30 bg-up/10 px-3 py-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-up text-background"><BadgeCheck className="size-5" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold">You {receipt.side === "buy" ? "bought" : "sold"} {receipt.res.fill.tokens.toFixed(6)} m{symbol}</p>
                      <p className="text-xs text-muted-foreground">at ${receipt.res.fill.price.toFixed(2)}, one Hedera transaction</p>
                    </div>
                    {receipt.res.hashscan && <a href={receipt.res.hashscan} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs font-bold text-up hover:underline">HashScan <ExternalLink className="size-3" /></a>}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <Button size="lg" className={cn("h-13 rounded-full text-base font-extrabold", !cta.disabled && "shadow-[var(--glow)]")} disabled={cta.disabled} onClick={cta.onClick}>
              {busy ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : cta.icon ? <cta.icon /> : null}
              {cta.label}
            </Button>
            <div className="mt-1 rounded-xl bg-muted/30 px-2 py-3"><Steps steps={STEPS} active={stepActive} done={stepDone} /></div>
          </CardContent>
        </Card>
        <PositionCard symbol={symbol} wallet={wallet} bid={deskRow?.bid ?? null} onSellAll={(t) => { setSide("sell"); setUnit("tokens"); setAmount(String(Math.floor(t * 1e6) / 1e6)); }} />
      </div>

      <div className="flex flex-col gap-5 lg:hidden">
        {q?.ok && (
          <SectionCard title={side === "buy" ? "If you buy now" : "If you sell now"} icon={Sparkles}>
            <Outcome q={q} symbol={symbol} side={side} closed={q.mode !== "open"} />
          </SectionCard>
        )}
        <RecentTrades symbol={symbol} fills={fills} onOpenFill={onOpenFill} />
      </div>

      <AnimatePresence>
        {!ticketInView && (
          <motion.div initial={{ y: 80 }} animate={{ y: 0 }} exit={{ y: 80 }} transition={SPRING.panel} className="fixed inset-x-3 bottom-[84px] z-40 flex items-center gap-2 rounded-2xl border bg-popover/95 p-2 pl-4 shadow-2xl backdrop-blur lg:hidden">
            <span className="flex-1 text-xs tabular-nums text-muted-foreground">{q?.ok ? <span className="flex gap-3"><span>bid <b className="text-foreground">${q.bid?.toFixed(2)}</b></span><span>ask <b className="text-foreground">${q.ask?.toFixed(2)}</b></span></span> : `m${symbol}`}</span>
            <Button variant="outline" className="rounded-full font-bold" onClick={() => toTicket("sell")}>Sell</Button>
            <Button className="rounded-full font-bold" onClick={() => toTicket("buy")}>Buy</Button>
          </motion.div>
        )}
      </AnimatePresence>

      <TokenCommand open={picking} onOpenChange={setPicking} reports={reports} onPick={onSymbol} />
    </div>
  );
}
