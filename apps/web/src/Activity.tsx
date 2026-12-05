import { motion } from "motion/react";
import { Activity as ActivityIcon, AlertTriangle, ArrowDownLeft, ArrowUpRight, BarChart3, Bot, Brain, Coins, ExternalLink, Moon, PauseCircle, PlayCircle, RefreshCw, Repeat, ShieldCheck, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { api, type NetworkInfo, type PnlSummary, type RiskEvent } from "./api";
import { fillEdge, type Fill } from "./fills";
import { localDateTime } from "./format";
import { EmptyState, ExtLink, money, moneyFormatter, Num, PageHeader, RowsSkeleton, SectionCard, StatCard, stagger, StockAvatar, Tone, USD } from "./kit";
import { NAMES } from "./names";
import { useLive } from "./useLive";

const volCfg = {
  bought: { label: "Traders bought", color: "var(--chart-1)" },
  sold: { label: "Traders sold", color: "var(--chart-2)" },
} satisfies ChartConfig;

const plainError = (r: string) =>
  /fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|network/i.test(r) ? "Couldn't reach a price or Hedera service; retried on the next check." : `${r.charAt(0).toUpperCase()}${r.slice(1)}`;
const hbarOf = (t: string | number) => Number(t) / 1e8;
const short = (a: string) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

function VolumeChart({ fills }: { fills: Fill[] }) {
  const data = useMemo(() => {
    if (!fills.length) return [];
    const times = fills.map((f) => Date.parse(f.at ?? f.consensusAt ?? ""));
    const spanDays = (Math.max(...times) - Math.min(...times)) / 86_400_000;
    const byDay = spanDays > 1.5;
    const key = (t: number) => {
      const d = new Date(t);
      return byDay ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric" });
    };
    const map = new Map<string, { label: string; t: number; bought: number; sold: number }>();
    fills.forEach((f, i) => {
      const t = times[i]!;
      const k = key(t);
      const row = map.get(k) ?? { label: k, t, bought: 0, sold: 0 };
      if (f.side === "buy") row.bought += f.notionalUsd; else row.sold += f.notionalUsd;
      row.t = Math.min(row.t, t);
      map.set(k, row);
    });
    return [...map.values()].sort((a, b) => a.t - b.t).map((r) => ({ ...r, bought: +r.bought.toFixed(2), sold: +r.sold.toFixed(2) }));
  }, [fills]);
  if (!data.length) return <EmptyState icon={BarChart3} title="No volume yet">Trades show up here as bars, by day.</EmptyState>;
  return (
    <ChartContainer config={volCfg} className="aspect-auto h-56 w-full">
      <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} strokeDasharray="2 4" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} />
        <YAxis tickFormatter={(v: number) => `$${v}`} tickLine={false} axisLine={false} width={48} fontSize={11} />
        <ChartTooltip cursor={{ fill: "var(--muted)", opacity: 0.6 }} content={<ChartTooltipContent formatter={moneyFormatter(volCfg)} />} />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar dataKey="bought" stackId="v" fill="var(--color-bought)" radius={[0, 0, 0, 0]} maxBarSize={44} />
        <Bar dataKey="sold" stackId="v" fill="var(--color-sold)" radius={[6, 6, 0, 0]} maxBarSize={44} />
      </BarChart>
    </ChartContainer>
  );
}

function TradeFeed({ fills, onOpen }: { fills: Fill[]; onOpen: (f: Fill) => void }) {
  const [side, setSide] = useState<"all" | "buy" | "sell">("all");
  const [stock, setStock] = useState("all");
  const shown = fills.filter((f) => (stock === "all" || f.symbol === stock) && (side === "all" || f.side === side));
  return (
    <SectionCard
      title="Trades"
      icon={Repeat}
      action={
        <div className="flex items-center gap-2">
          <ToggleGroup type="single" size="sm" variant="outline" value={side} onValueChange={(v) => v && setSide(v as typeof side)} aria-label="Trade side">
            <ToggleGroupItem value="all" className="px-2.5 text-xs font-bold">All</ToggleGroupItem>
            <ToggleGroupItem value="buy" className="px-2.5 text-xs font-bold">Buys</ToggleGroupItem>
            <ToggleGroupItem value="sell" className="px-2.5 text-xs font-bold">Sells</ToggleGroupItem>
          </ToggleGroup>
          <Select value={stock} onValueChange={setStock}>
            <SelectTrigger size="sm" className="w-[110px] rounded-md text-xs font-bold" aria-label="Stock"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All stocks</SelectItem>
              {Object.keys(NAMES).map((s) => <SelectItem key={s} value={s}>m{s}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      }
    >
      {fills.length === 0 ? (
        <EmptyState icon={Sparkles} title="No trades yet">Place one on Trade. It settles on Hedera and appears here.</EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState icon={Repeat} title="Nothing matches">Try another stock or side.</EmptyState>
      ) : (
        <motion.ul key={`${side}${stock}`} variants={stagger.container} initial="hidden" animate="show" className="-mx-2 flex flex-col">
          {shown.slice(0, 14).map((f) => {
            const bought = f.side === "buy";
            const edge = fillEdge(f);
            return (
              <motion.li key={f.txId} variants={stagger.item}>
                <button onClick={() => onOpen(f)} className="group flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-accent">
                  <span className="relative">
                    <StockAvatar symbol={f.symbol} size={36} />
                    <span className={cn("absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full border-2 border-card", bought ? "bg-up text-background" : "bg-moon text-background")}>
                      {bought ? <ArrowDownLeft className="size-3" strokeWidth={3} /> : <ArrowUpRight className="size-3" strokeWidth={3} />}
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{short(f.taker)} {bought ? "bought" : "sold"} m{f.symbol}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">{f.tokens.toFixed(4)} at ${f.price.toFixed(2)}, {localDateTime(f.at ?? f.consensusAt ?? "")}</span>
                  </span>
                  <span className="text-right">
                    <span className="block text-sm font-bold tabular-nums">${f.notionalUsd.toFixed(2)}</span>
                    <span className="block text-xs font-bold text-up tabular-nums">+{money(edge)} to vault</span>
                  </span>
                </button>
              </motion.li>
            );
          })}
        </motion.ul>
      )}
    </SectionCard>
  );
}

function Payments({ network }: { network: string }) {
  const x = useLive(api.x402, 30_000);
  const rows = useMemo(() => {
    if (!x.data) return [];
    const all = [
      ...x.data.sales.map((s) => ({ at: s.at, txId: s.txId as string | null, kind: "sale" as const, who: s.payer, what: `${s.resource.split("/").pop()} risk signal`, hbar: hbarOf(s.tinybars) })),
      ...x.data.spending.recent.filter((r) => r.ok).map((r) => ({ at: r.at, txId: r.txId, kind: "spend" as const, who: "price oracle", what: `${new URL(r.url).pathname.split("/").pop()} price`, hbar: hbarOf(r.tinybars) })),
    ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const out: ((typeof all)[number] & { count: number })[] = [];
    for (const r of all) {
      const prev = out[out.length - 1];
      if (prev && r.kind === "spend" && prev.kind === "spend" && prev.what === r.what) { prev.count++; prev.hbar += r.hbar; } else out.push({ ...r, count: 1 });
    }
    return out.slice(0, 6);
  }, [x.data]);
  return (
    <SectionCard title="Agent payments" icon={Bot} action={<Tone tone="moon">x402</Tone>}>
      {!x.data ? <RowsSkeleton rows={2} /> : rows.length === 0 ? (
        <EmptyState icon={Coins} title="No payments yet">Other agents pay per call for the desk's risk signal.</EmptyState>
      ) : (
        <ul className="flex flex-col gap-1">
          {rows.map((r) => (
            <li key={`${r.kind}${r.txId ?? r.at}`} className="flex items-center gap-3 rounded-xl px-1 py-2">
              <span className={cn("grid size-9 shrink-0 place-items-center rounded-full", r.kind === "sale" ? "bg-up/12 text-up" : "bg-muted text-muted-foreground")}>
                {r.kind === "sale" ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{r.kind === "sale" ? `Sold a ${r.what}` : `Bought ${r.what}`}{r.count > 1 ? `, ${r.count} times` : ""}</span>
                <span className="block truncate text-xs text-muted-foreground">{r.kind === "sale" ? `to ${r.who}` : `from a ${r.who}`}, {localDateTime(r.at)}</span>
              </span>
              <span className="flex flex-col items-end">
                <span className={cn("text-sm font-bold tabular-nums", r.kind === "sale" ? "text-up" : "text-muted-foreground")}>{r.kind === "sale" ? "+" : "−"}{Number(r.hbar.toFixed(4))} HBAR</span>
                {r.txId && <a className="flex items-center gap-0.5 text-[11px] font-semibold text-muted-foreground hover:text-foreground" href={`https://hashscan.io/${network}/transaction/${r.txId.replace("@", "-").replace(/\.(?=\d+$)/, "-")}`} target="_blank" rel="noreferrer">HashScan <ExternalLink className="size-2.5" /></a>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

type RiskRow = RiskEvent & { symbols: string[]; count: number };
function riskLook(e: RiskRow) {
  if (e.kind === "error") return { icon: AlertTriangle, tone: "bg-down/15 text-down", title: plainError(e.reason ?? "") };
  if (e.kind === "rebalance") return { icon: RefreshCw, tone: "bg-primary/15 text-primary", title: `Rebalanced: ${e.side} ${e.tokens?.toFixed(4)} tokens for $${e.cashUsd?.toFixed(2)}` };
  if (e.mode === "paused") return { icon: PauseCircle, tone: "bg-warn/15 text-warn", title: `Paused: ${e.reason}` };
  if (e.mode === "widened") return { icon: Moon, tone: "bg-moon/15 text-moon", title: `Wider quotes: ${e.reason}` };
  return { icon: PlayCircle, tone: "bg-up/15 text-up", title: `Quoting normally: ${e.reason}` };
}

function RiskTimeline({ hcsTopic, network }: { hcsTopic?: string; network: string }) {
  const risk = useLive(api.riskEvents, 15_000);
  const [kind, setKind] = useState<"all" | "state" | "error">("all");
  const rows = useMemo(() => {
    const out: RiskRow[] = [];
    for (const e of risk.data ?? []) {
      const prev = out[out.length - 1];
      if (prev && e.kind === "state" && prev.kind === "state" && prev.at === e.at && prev.mode === e.mode && prev.reason === e.reason) prev.symbols.push(e.symbol ?? "Desk");
      else if (prev && e.kind === "error" && prev.kind === "error" && prev.reason === e.reason && prev.symbol === e.symbol) prev.count++;
      else out.push({ ...e, symbols: [e.symbol ?? "Desk"], count: 1 });
    }
    return out;
  }, [risk.data]);
  const shown = rows.filter((r) => kind === "all" || r.kind === kind).slice(0, 9);
  return (
    <SectionCard
      title="Risk desk"
      icon={ShieldCheck}
      action={
        <ToggleGroup type="single" size="sm" variant="outline" value={kind} onValueChange={(v) => v && setKind(v as typeof kind)} aria-label="Event kind">
          <ToggleGroupItem value="all" className="px-2.5 text-xs font-bold">All</ToggleGroupItem>
          <ToggleGroupItem value="state" className="px-2.5 text-xs font-bold">Decisions</ToggleGroupItem>
          <ToggleGroupItem value="error" className="px-2.5 text-xs font-bold">Errors</ToggleGroupItem>
        </ToggleGroup>
      }
    >
      {!risk.data ? <RowsSkeleton rows={3} /> : shown.length === 0 ? (
        <EmptyState icon={ShieldCheck} title="Nothing here">Widening, pauses and rebalances appear as they happen.</EmptyState>
      ) : (
        <ol className="relative flex flex-col gap-4 before:absolute before:top-2 before:bottom-2 before:left-[17px] before:w-px before:bg-border">
          {shown.map((e, i) => {
            const l = riskLook(e);
            return (
              <motion.li key={`${e.at}${i}`} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.035 }} className="relative flex gap-3">
                <span className={cn("relative z-10 grid size-9 shrink-0 place-items-center rounded-full ring-4 ring-card", l.tone)}><l.icon className="size-4" /></span>
                <div className="min-w-0 pt-0.5">
                  <p className="text-sm font-semibold leading-snug">{l.title}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {e.symbols.length > 3 ? `${e.symbols.length} stocks` : e.symbols.join(", ")}, {localDateTime(e.at)}{e.count > 1 ? `, ${e.count} times` : ""}
                  </p>
                </div>
              </motion.li>
            );
          })}
        </ol>
      )}
      {hcsTopic && <div className="mt-4 border-t pt-3 text-xs"><ExtLink href={`https://hashscan.io/${network}/topic/${hcsTopic}`} className="text-muted-foreground">Every decision is published on HCS</ExtLink></div>}
    </SectionCard>
  );
}

function Analyst() {
  const a = useLive(api.analyst, 60_000).data;
  if (!a?.configured) return null;
  const flagged = a.views.filter((v) => v.live && (v.extraBps > 0 || v.pause));
  return (
    <SectionCard title="AI analyst" icon={Brain} action={<Tone tone="muted">{a.model}</Tone>}>
      <p className="text-sm text-muted-foreground">
        {a.lastRun ? `Read ${a.lastRun.inputs?.headlines ?? 0} headlines and ${a.lastRun.inputs?.earnings ?? 0} earnings dates, ${localDateTime(a.lastRun.at)}.` : "First run pending."}
      </p>
      {flagged.length === 0 ? <p className="mt-2 text-sm font-semibold text-up">No unusual event risk right now.</p> : (
        <ul className="mt-3 flex flex-col gap-2">
          {flagged.map((v) => (
            <li key={v.symbol} className="flex items-start gap-3 rounded-xl bg-muted/50 p-2.5">
              <StockAvatar symbol={v.symbol} size={28} />
              <span className="flex-1 text-sm">{v.reason}</span>
              <Tone tone={v.pause ? "warn" : "moon"}>{v.pause ? "paused" : `+${(v.extraBps / 100).toFixed(2)}%`}</Tone>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

export function Activity({ pnl, net, network, onOpenFill }: { pnl: PnlSummary | null; net: NetworkInfo | null; network: string; onOpenFill: (f: Fill) => void }) {
  const fills = pnl?.fills ?? [];
  const day = fills.filter((f) => Date.now() - Date.parse(f.at ?? f.consensusAt ?? "") < 86_400_000);
  const volume = fills.reduce((s, f) => s + f.notionalUsd, 0);
  const traders = new Set(fills.map((f) => f.taker)).size;
  return (
    <section>
      <PageHeader title="Activity" icon={ActivityIcon} sub="Every trade, payment and risk decision, live." />
      <motion.div variants={stagger.container} initial="hidden" animate="show" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <motion.div variants={stagger.item}><StatCard label="Trades" icon={Repeat} value={pnl ? <Num value={fills.length} /> : "—"} sub={`${day.length} in the last 24 hours`} /></motion.div>
        <motion.div variants={stagger.item}><StatCard label="Volume" icon={BarChart3} value={pnl ? <Num value={volume} format={{ ...USD, maximumFractionDigits: 0 }} /> : "—"} sub={`${traders} different traders`} /></motion.div>
        <motion.div variants={stagger.item}><StatCard label="Vault earned" icon={Coins} tone="up" value={pnl ? <Num value={pnl.spreadEarnedUsd} format={USD} /> : "—"} sub="from the spread on these trades" /></motion.div>
        <motion.div variants={stagger.item}><StatCard label="Signals sold" icon={Bot} tone="moon" value={pnl ? <Num value={pnl.serviceSales} /> : "—"} sub="to other agents over x402" /></motion.div>
      </motion.div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-5">
          <SectionCard title="Trading volume" icon={BarChart3}>{pnl ? <VolumeChart fills={fills} /> : <RowsSkeleton rows={3} />}</SectionCard>
          {pnl ? <TradeFeed fills={fills} onOpen={onOpenFill} /> : <SectionCard title="Trades" icon={Repeat}><RowsSkeleton rows={5} /></SectionCard>}
        </div>
        <div className="flex flex-col gap-5">
          <RiskTimeline hcsTopic={net?.hcsTopic} network={network} />
          <Payments network={network} />
          <Analyst />
        </div>
      </div>
    </section>
  );
}
