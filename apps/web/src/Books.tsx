import { motion } from "motion/react";
import { BookOpen, Briefcase, ChevronRight, Coins, Fingerprint, Landmark, LineChart, Receipt, ScrollText, TrendingUp, Wallet } from "lucide-react";
import { useMemo } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Pie, PieChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { cn } from "@/lib/utils";
import { api, type DealerStatus, type NetworkInfo, type PnlSummary } from "./api";
import { localDateTime } from "./format";
import { CopyButton, EmptyState, ExtLink, money, Num, PageHeader, RowsSkeleton, SectionCard, signed, StatCard, stagger, StockAvatar, Tone, USD } from "./kit";
import { NAMES } from "./names";
import { useLive } from "./useLive";

const wfCfg = { range: { label: "Amount", color: "var(--chart-1)" } } satisfies ChartConfig;
const bookCfg = { book: { label: "Book value", color: "var(--chart-1)" } } satisfies ChartConfig;
const ledgerCfg = { net: { label: "Hour's result", color: "var(--chart-3)" } } satisfies ChartConfig;
const mixCfg = { cash: { label: "Cash", color: "var(--chart-5)" }, stocks: { label: "Stocks", color: "var(--chart-1)" } } satisfies ChartConfig;

/** Earned, spent, then what the stock held did: a waterfall from zero to net P&L. */
function Waterfall({ pnl }: { pnl: PnlSummary }) {
  const c = pnl.costsByKind;
  const data = useMemo(() => {
    const steps: { name: string; v: number; total?: boolean }[] = [
      { name: "Spread", v: pnl.spreadEarnedUsd },
      { name: "Signals", v: pnl.serviceRevenueUsd },
      { name: "Fees", v: -c.hedera },
      { name: "Data", v: -c.data },
      { name: "AI", v: -c.inference },
      { name: "Issuer", v: -c["issuer-fee"] },
    ];
    let run = 0;
    const rows: { name: string; range: [number, number]; v: number; kind: "up" | "down" | "total" }[] = [];
    for (const s of steps) {
      rows.push({ name: s.name, range: [Math.min(run, run + s.v), Math.max(run, run + s.v)], v: s.v, kind: s.v >= 0 ? "up" : "down" });
      run += s.v;
    }
    rows.push({ name: "Result", range: [Math.min(0, run), Math.max(0, run)], v: run, kind: "total" });
    rows.push({ name: "Stocks", range: [Math.min(run, run + pnl.inventoryPnlUsd), Math.max(run, run + pnl.inventoryPnlUsd)], v: pnl.inventoryPnlUsd, kind: pnl.inventoryPnlUsd >= 0 ? "up" : "down" });
    run += pnl.inventoryPnlUsd;
    rows.push({ name: "Net", range: [Math.min(0, run), Math.max(0, run)], v: run, kind: "total" });
    return rows;
  }, [pnl, c]);
  return (
    <ChartContainer config={wfCfg} className="aspect-auto h-64 w-full">
      <BarChart data={data} margin={{ top: 22, right: 4, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} strokeDasharray="2 4" />
        <XAxis dataKey="name" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} interval={0} />
        <YAxis tickFormatter={(v: number) => signed(v, 0)} tickLine={false} axisLine={false} width={54} fontSize={11} />
        <ReferenceLine y={0} stroke="var(--line-strong)" />
        <ChartTooltip cursor={{ fill: "var(--muted)", opacity: 0.5 }} content={({ active, payload }) => {
          const d = active && (payload?.[0]?.payload as (typeof data)[number] | undefined);
          if (!d) return null;
          return <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-xl"><div className="text-muted-foreground">{d.name}</div><div className={cn("text-sm font-bold tabular-nums", d.v >= 0 ? "text-up" : "text-down")}>{money(d.v, 3)}</div></div>;
        }} />
        <Bar dataKey="range" radius={6} maxBarSize={46} animationDuration={800}>
          {data.map((d) => <Cell key={d.name} fill={d.kind === "total" ? (d.v >= 0 ? "var(--chart-1)" : "var(--down)") : d.kind === "up" ? "var(--up)" : "var(--down)"} fillOpacity={d.kind === "total" ? 1 : 0.7} stroke={d.kind === "total" ? "var(--foreground)" : "none"} strokeOpacity={0.25} />)}
          <LabelList dataKey="v" position="top" formatter={(v: unknown) => money(Number(v), 2)} className="fill-muted-foreground" fontSize={10} fontWeight={700} />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

function BookChart({ pnl }: { pnl: PnlSummary }) {
  const data = useMemo(() => {
    const pts = pnl.snapshots.map((s) => ({ t: Date.parse(s.at), book: s.bookValueUsd }));
    // Break the line where the desk was offline, instead of drawing a straight bridge across the gap.
    const out: { t: number; book: number | null }[] = [];
    pts.forEach((p, i) => {
      if (i > 0 && p.t - pts[i - 1]!.t > 15 * 60_000) out.push({ t: pts[i - 1]!.t + 1, book: null });
      out.push(p);
    });
    return out;
  }, [pnl.snapshots]);
  if (data.length < 2) return <EmptyState icon={LineChart} title="Not enough history yet">The risk loop records book value every 30 seconds.</EmptyState>;
  const vals = data.flatMap((d) => (d.book == null ? [] : [d.book]));
  const lo = Math.min(...vals), hi = Math.max(...vals), pad = Math.max(1, (hi - lo) * 0.15);
  return (
    <ChartContainer config={bookCfg} className="aspect-auto h-56 w-full">
      <AreaChart data={data} margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="book-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.35} />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="2 4" />
        <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={(t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} tickLine={false} axisLine={false} tickMargin={8} fontSize={11} minTickGap={40} />
        <YAxis domain={[Math.floor((lo - pad) / 10) * 10, Math.ceil((hi + pad) / 10) * 10]} tickCount={5} tickFormatter={(v: number) => `$${Math.round(v).toLocaleString("en-US")}`} tickLine={false} axisLine={false} width={64} fontSize={11} />
        <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, p) => localDateTime(new Date((p?.[0]?.payload as { t: number })?.t ?? 0).toISOString())} formatter={(v) => <span className="font-bold tabular-nums">${Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>} />} />
        <Area dataKey="book" type="monotone" stroke="var(--chart-1)" strokeWidth={2} fill="url(#book-fill)" connectNulls={false} animationDuration={800} />
      </AreaChart>
    </ChartContainer>
  );
}

function LedgerBars({ net, network }: { net: NetworkInfo | null; network: string }) {
  const ledger = useLive(api.ledger, 60_000);
  const entries = (ledger.data?.entries ?? []).filter((e) => e.message?.revenue).slice(0, 24).reverse();
  const data = entries.map((e) => ({
    seq: e.sequence,
    label: `#${e.sequence}`,
    net: +e.message.periodNetUsd.toFixed(4),
    earned: e.message.revenue.spreadUsd + e.message.revenue.x402Usd,
    spent: e.message.costs.hederaUsd + e.message.costs.dataUsd + e.message.costs.inferenceUsd + e.message.costs.issuerFeeUsd,
    to: e.message.to,
  }));
  return (
    <SectionCard title="Published every hour" icon={ScrollText} action={net?.ledgerTopic ? <ExtLink href={`https://hashscan.io/${network}/topic/${net.ledgerTopic}`} className="text-xs text-muted-foreground">HCS {net.ledgerTopic}</ExtLink> : undefined}>
      {!ledger.data ? <RowsSkeleton rows={3} /> : data.length === 0 ? (
        <EmptyState icon={ScrollText} title="No entries yet">The first entry is published within an hour of the desk starting.</EmptyState>
      ) : (
        <>
          <ChartContainer config={ledgerCfg} className="aspect-auto h-40 w-full">
            <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} strokeDasharray="2 4" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={10} tickMargin={6} />
              <YAxis tickFormatter={(v: number) => signed(v, Math.abs(v) < 1 ? 2 : 0)} tickLine={false} axisLine={false} width={50} fontSize={10} />
              <ReferenceLine y={0} stroke="var(--line-strong)" />
              <ChartTooltip cursor={{ fill: "var(--muted)", opacity: 0.5 }} content={({ active, payload }) => {
                const d = active && (payload?.[0]?.payload as (typeof data)[number] | undefined);
                if (!d) return null;
                return (
                  <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-xl">
                    <div className="mb-1 font-bold">Entry #{d.seq}, to {localDateTime(d.to)}</div>
                    <div className="flex justify-between gap-6"><span className="text-muted-foreground">Earned</span><span className="font-bold text-up tabular-nums">{money(d.earned, 3)}</span></div>
                    <div className="flex justify-between gap-6"><span className="text-muted-foreground">Spent</span><span className="font-bold text-down tabular-nums">{money(-d.spent, 3)}</span></div>
                  </div>
                );
              }} />
              <Bar dataKey="net" radius={4} maxBarSize={22}>
                {data.map((d) => <Cell key={d.seq} fill={d.net >= 0 ? "var(--up)" : "var(--down)"} />)}
              </Bar>
            </BarChart>
          </ChartContainer>
          <p className="mt-2 text-xs text-muted-foreground">Each bar is one hour's earnings minus costs, published to Hedera Consensus Service so anyone can audit it.</p>
        </>
      )}
    </SectionCard>
  );
}

function Holdings({ dealer, onTrade }: { dealer: DealerStatus; onTrade: (s: string) => void }) {
  const stocks = dealer.symbols.reduce((s, r) => s + r.inventoryValueUsd, 0);
  const book = dealer.cashUsd + stocks;
  const mix = [{ key: "cash", value: dealer.cashUsd, fill: "var(--color-cash)" }, { key: "stocks", value: stocks, fill: "var(--color-stocks)" }];
  const maxV = Math.max(...dealer.symbols.map((s) => s.inventoryValueUsd), 1);
  return (
    <SectionCard title="What the vault holds" icon={Briefcase}>
      <div className="grid items-center gap-6 md:grid-cols-[220px_minmax(0,1fr)]">
        <div className="relative mx-auto size-[200px]">
          <ChartContainer config={mixCfg} className="aspect-square size-[200px]">
            <PieChart>
              <ChartTooltip content={<ChartTooltipContent hideLabel nameKey="key" formatter={(v, n) => <span className="flex w-full justify-between gap-4"><span className="text-muted-foreground">{mixCfg[n as keyof typeof mixCfg]?.label}</span><b className="tabular-nums">${Number(v).toFixed(2)}</b></span>} />} />
              <Pie data={mix} dataKey="value" nameKey="key" innerRadius={66} outerRadius={92} paddingAngle={3} cornerRadius={6} strokeWidth={0} animationDuration={800} />
            </PieChart>
          </ChartContainer>
          <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
            <div><div className="text-[11px] font-semibold text-muted-foreground">Book value</div><div className="text-lg font-extrabold tabular-nums">${Math.round(book).toLocaleString("en-US")}</div></div>
          </div>
          <div className="mt-2 flex justify-center gap-4 text-xs font-semibold">
            <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-[3px] bg-chart-5" />Cash {((dealer.cashUsd / book) * 100).toFixed(0)}%</span>
            <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-[3px] bg-chart-1" />Stocks {((stocks / book) * 100).toFixed(0)}%</span>
          </div>
        </div>
        <motion.ul variants={stagger.container} initial="hidden" animate="show" className="-mx-2 flex flex-col">
          <motion.li variants={stagger.item} className="flex items-center justify-between px-2 pb-1 text-xs font-semibold text-muted-foreground"><span>Stock tokens, by value</span><span>value and desk spread</span></motion.li>
          {dealer.symbols.map((s) => (
            <motion.li key={s.symbol} variants={stagger.item}>
              <button onClick={() => onTrade(s.symbol)} className="group flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-accent">
                <StockAvatar symbol={s.symbol} size={32} />
                <span className="w-24 shrink-0"><span className="block text-sm font-bold">m{s.symbol}</span><span className="block truncate text-xs text-muted-foreground">{NAMES[s.symbol]}</span></span>
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                  <motion.span className="block h-full rounded-full bg-chart-1" initial={{ width: 0 }} animate={{ width: `${(s.inventoryValueUsd / maxV) * 100}%` }} transition={{ type: "spring", stiffness: 120, damping: 20 }} />
                </span>
                <span className="w-24 text-right"><span className="block text-sm font-bold tabular-nums">${s.inventoryValueUsd.toFixed(0)}</span><span className="block text-xs text-muted-foreground tabular-nums">±{((s.halfSpreadBps ?? 0) / 100).toFixed(2)}%</span></span>
                <ChevronRight className="size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
              </button>
            </motion.li>
          ))}
        </motion.ul>
      </div>
    </SectionCard>
  );
}

function Identity({ network }: { network: string }) {
  const id = useLive(api.identity, 300_000).data;
  const x = useLive(api.x402, 120_000).data;
  if (!id) return null;
  return (
    <SectionCard title="Agent identity" icon={Fingerprint} action={<ExtLink href="/.well-known/agent.json" className="text-xs text-muted-foreground">Agent card</ExtLink>}>
      <dl className="flex flex-col divide-y rounded-xl border text-sm">
        <div className="flex items-center justify-between gap-3 px-3 py-2.5"><dt className="shrink-0 whitespace-nowrap text-muted-foreground">HCS-14 ID</dt><dd className="flex min-w-0 items-center gap-2"><code className="truncate text-xs">{id.uaid.split(";")[0]}</code><CopyButton text={id.uaid} /></dd></div>
        <div className="flex items-center justify-between gap-3 px-3 py-2.5"><dt className="text-muted-foreground">Account</dt><dd><ExtLink href={`https://hashscan.io/${network}/account/${id.account}`}>{id.account}</ExtLink></dd></div>
        {id.topics.profile && <div className="flex items-center justify-between gap-3 px-3 py-2.5"><dt className="text-muted-foreground">Profile</dt><dd><ExtLink href={`https://hashscan.io/${network}/topic/${id.topics.profile}`}>{id.topics.profile}</ExtLink></dd></div>}
        {x?.enabled && <div className="flex items-center justify-between gap-3 px-3 py-2.5"><dt className="text-muted-foreground">Paid signal</dt><dd className="flex items-center gap-2"><code className="text-xs">{x.signal.path}</code><Tone tone="moon">{Number(x.signal.priceTinybars) / 1e8} HBAR</Tone></dd></div>}
      </dl>
    </SectionCard>
  );
}

export function Books({ pnl, dealer, dealerError, net, network, onTrade }: { pnl: PnlSummary | null; dealer: DealerStatus | null; dealerError: string | null; net: NetworkInfo | null; network: string; onTrade: (s: string) => void }) {
  const c = pnl?.costsByKind;
  const costs = c ? c.hedera + c.data + c.inference + c["issuer-fee"] : 0;
  const operating = pnl ? pnl.spreadEarnedUsd + pnl.serviceRevenueUsd - costs : 0;
  const book = pnl?.bookValueUsd ?? dealer?.bookValueUsd ?? 0;
  return (
    <section>
      <PageHeader title="Books" icon={BookOpen} sub={pnl ? `What the desk earned, spent and holds, since ${localDateTime(pnl.since)}.` : "What the desk earned, spent and holds."} />
      <motion.div variants={stagger.container} initial="hidden" animate="show" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <motion.div variants={stagger.item}><StatCard label="Operating result" icon={Receipt} tone={operating >= 0 ? "up" : "down"} value={pnl ? <Num value={operating} format={USD} /> : "—"} sub="spread and signals, minus running costs" hint="What running the desk earned: spread on trades plus signal sales, minus network fees, data, AI and issuer fees." /></motion.div>
        <motion.div variants={stagger.item}><StatCard label="Stock price moves" icon={TrendingUp} tone={!pnl ? undefined : pnl.inventoryPnlUsd >= 0 ? "up" : "down"} value={pnl ? <Num value={pnl.inventoryPnlUsd} format={USD} /> : "—"} sub="on the stock the vault holds" hint="The vault holds stock tokens between trades. Their value moves with the market; this is that change, not income." /></motion.div>
        <motion.div variants={stagger.item}><StatCard label="Net P&L" icon={Coins} tone={!pnl ? undefined : pnl.netPnlUsd >= 0 ? "up" : "down"} value={pnl ? <Num value={pnl.netPnlUsd} format={USD} /> : "—"} sub="both together" /></motion.div>
        <motion.div variants={stagger.item}><StatCard label="Book value" icon={Landmark} value={pnl || dealer ? <Num value={book} format={{ ...USD, maximumFractionDigits: 0 }} /> : "—"} sub="cash plus stock at fair value" /></motion.div>
      </motion.div>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <SectionCard title="From earnings to net P&L" icon={Receipt}>{pnl ? <Waterfall pnl={pnl} /> : <RowsSkeleton rows={4} />}</SectionCard>
        <SectionCard title="Book value" icon={Wallet}>{pnl ? <BookChart pnl={pnl} /> : <RowsSkeleton rows={4} />}</SectionCard>
        <div className="lg:col-span-2">
          {dealer ? <Holdings dealer={dealer} onTrade={onTrade} /> : dealerError ? <EmptyState icon={Briefcase} title="Holdings unavailable">This page retries every 15 seconds.</EmptyState> : <SectionCard title="What the vault holds" icon={Briefcase}><RowsSkeleton rows={5} /></SectionCard>}
        </div>
        <LedgerBars net={net} network={network} />
        <Identity network={network} />
      </div>
    </section>
  );
}
