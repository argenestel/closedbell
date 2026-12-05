import { useMemo } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { cn } from "@/lib/utils";
import { api, type DealerStatus, type NetworkInfo, type PnlSummary } from "./api";
import { localDateTime } from "./format";
import { CopyButton, Empty, ExtLink, money, Panel, Pnl, Row, RowsSkeleton, signed, Stat, Tag, td, th } from "./kit";
import { NAMES } from "./names";
import { useLive } from "./useLive";

const wfCfg = { range: { label: "Amount", color: "var(--chart-1)" } } satisfies ChartConfig;
const bookCfg = { book: { label: "Book value", color: "var(--chart-1)" } } satisfies ChartConfig;
const ledgerCfg = { net: { label: "Hour's result", color: "var(--chart-3)" } } satisfies ChartConfig;

function Waterfall({ pnl }: { pnl: PnlSummary }) {
  const c = pnl.costsByKind;
  const data = useMemo(() => {
    const steps = [
      { name: "Spread", v: pnl.spreadEarnedUsd },
      { name: "Signals", v: pnl.serviceRevenueUsd },
      { name: "Fees", v: -c.hedera },
      { name: "Data", v: -c.data },
      { name: "AI", v: -c.inference },
      { name: "Issuer", v: -c["issuer-fee"] },
    ];
    let run = 0;
    const rows: { name: string; range: [number, number]; v: number; total: boolean }[] = [];
    for (const s of steps) { rows.push({ name: s.name, range: [Math.min(run, run + s.v), Math.max(run, run + s.v)], v: s.v, total: false }); run += s.v; }
    rows.push({ name: "Result", range: [Math.min(0, run), Math.max(0, run)], v: run, total: true });
    rows.push({ name: "Stocks", range: [Math.min(run, run + pnl.inventoryPnlUsd), Math.max(run, run + pnl.inventoryPnlUsd)], v: pnl.inventoryPnlUsd, total: false });
    run += pnl.inventoryPnlUsd;
    rows.push({ name: "Net", range: [Math.min(0, run), Math.max(0, run)], v: run, total: true });
    return rows;
  }, [pnl, c]);
  return (
    <ChartContainer config={wfCfg} className="aspect-auto h-52 w-full">
      <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey="name" tickLine={false} axisLine={false} tickMargin={6} fontSize={11} interval={0} />
        <YAxis tickFormatter={(v: number) => signed(v, 0)} tickLine={false} axisLine={false} width={50} fontSize={11} />
        <ReferenceLine y={0} stroke="var(--line-strong)" />
        <ChartTooltip cursor={{ fill: "var(--muted)" }} content={({ active, payload }) => {
          const d = active && (payload?.[0]?.payload as (typeof data)[number] | undefined);
          if (!d) return null;
          return <div className="rounded-[4px] border bg-popover px-2.5 py-1.5 text-[11px]"><div className="text-muted-foreground">{d.name}</div><div className={cn("text-[13px] font-semibold tabular-nums", d.v >= 0 ? "text-up" : "text-down")}>{money(d.v, 3)}</div></div>;
        }} />
        <Bar dataKey="range" maxBarSize={34} isAnimationActive={false}>
          {data.map((d) => <Cell key={d.name} fill={d.v >= 0 ? "var(--up)" : "var(--down)"} fillOpacity={d.total ? 1 : 0.55} />)}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

function BookChart({ pnl }: { pnl: PnlSummary }) {
  const data = useMemo(() => {
    const pts = pnl.snapshots.map((s) => ({ t: Date.parse(s.at), book: s.bookValueUsd }));
    const out: { t: number; book: number | null }[] = [];
    pts.forEach((p, i) => {
      if (i > 0 && p.t - pts[i - 1]!.t > 15 * 60_000) out.push({ t: pts[i - 1]!.t + 1, book: null });
      out.push(p);
    });
    return out;
  }, [pnl.snapshots]);
  if (data.length < 2) return <Empty>Not enough history yet.</Empty>;
  const vals = data.flatMap((d) => (d.book == null ? [] : [d.book]));
  const lo = Math.min(...vals), hi = Math.max(...vals), pad = Math.max(10, (hi - lo) * 0.15);
  return (
    <ChartContainer config={bookCfg} className="aspect-auto h-52 w-full">
      <AreaChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={(t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} tickLine={false} axisLine={false} tickMargin={6} fontSize={11} minTickGap={48} />
        <YAxis domain={[Math.floor((lo - pad) / 10) * 10, Math.ceil((hi + pad) / 10) * 10]} allowDecimals={false} tickCount={3} tickFormatter={(v: number) => `$${Math.round(v).toLocaleString("en-US")}`} tickLine={false} axisLine={false} width={60} fontSize={11} />
        <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, p) => localDateTime(new Date((p?.[0]?.payload as { t: number })?.t ?? 0).toISOString())} formatter={(v) => <span className="font-medium tabular-nums">${Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>} />} />
        <Area dataKey="book" type="stepAfter" stroke="var(--chart-1)" strokeWidth={1.5} fill="var(--chart-1)" fillOpacity={0.08} connectNulls={false} isAnimationActive={false} />
      </AreaChart>
    </ChartContainer>
  );
}

function LedgerBars({ net, network }: { net: NetworkInfo | null; network: string }) {
  const ledger = useLive(api.ledger, 60_000);
  const data = (ledger.data?.entries ?? []).filter((e) => e.message?.revenue).slice(0, 24).reverse().map((e) => ({
    seq: e.sequence,
    label: `#${e.sequence}`,
    net: e.message.periodNetUsd,
    earned: e.message.revenue.spreadUsd + e.message.revenue.x402Usd,
    spent: e.message.costs.hederaUsd + e.message.costs.dataUsd + e.message.costs.inferenceUsd + e.message.costs.issuerFeeUsd,
    to: e.message.to,
  }));
  return (
    <Panel title="Hourly ledger on HCS" right={net?.ledgerTopic ? <ExtLink href={`https://hashscan.io/${network}/topic/${net.ledgerTopic}`}>{net.ledgerTopic}</ExtLink> : undefined}>
      {!ledger.data ? <RowsSkeleton /> : data.length === 0 ? <Empty>First entry within an hour of the desk starting.</Empty> : (
        <ChartContainer config={ledgerCfg} className="aspect-auto h-52 w-full">
          <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={10} tickMargin={6} />
            <YAxis tickFormatter={(v: number) => signed(v, Math.abs(v) < 1 ? 2 : 0)} tickLine={false} axisLine={false} width={46} fontSize={10} />
            <ReferenceLine y={0} stroke="var(--line-strong)" />
            <ChartTooltip cursor={{ fill: "var(--muted)" }} content={({ active, payload }) => {
              const d = active && (payload?.[0]?.payload as (typeof data)[number] | undefined);
              if (!d) return null;
              return (
                <div className="rounded-[4px] border bg-popover px-2.5 py-1.5 text-[11px]">
                  <div className="mb-0.5 font-medium">#{d.seq}, to {localDateTime(d.to)}</div>
                  <div className="flex justify-between gap-6"><span className="text-muted-foreground">Earned</span><span className="text-up tabular-nums">{money(d.earned, 3)}</span></div>
                  <div className="flex justify-between gap-6"><span className="text-muted-foreground">Spent</span><span className="text-down tabular-nums">{money(-d.spent, 3)}</span></div>
                </div>
              );
            }} />
            <Bar dataKey="net" maxBarSize={16} isAnimationActive={false}>
              {data.map((d) => <Cell key={d.seq} fill={d.net >= 0 ? "var(--up)" : "var(--down)"} />)}
            </Bar>
          </BarChart>
        </ChartContainer>
      )}
    </Panel>
  );
}

function Statement({ pnl }: { pnl: PnlSummary }) {
  const x = useLive(api.x402, 120_000).data;
  const c = pnl.costsByKind;
  const revenue = pnl.spreadEarnedUsd + pnl.serviceRevenueUsd;
  const costs = c.hedera + c.data + c.inference + c["issuer-fee"];
  const line = (k: string, v: number, note?: string) => (
    <Row k={<span>{k}{note && <span className="ml-1.5 text-[11px] text-muted-foreground">{note}</span>}</span>}><Pnl value={v} digits={Math.abs(v) < 1 ? 3 : 2} /></Row>
  );
  return (
    <div className="flex flex-col text-[12px]">
      {line("Spread on trades", pnl.spreadEarnedUsd, `${pnl.fills.length} trades`)}
      {line("Signal sales", pnl.serviceRevenueUsd, `${pnl.serviceSales} over x402`)}
      <Row k="Revenue" className="border-t font-semibold"><Pnl value={revenue} /></Row>
      {line("Hedera network fees", -c.hedera)}
      {line("Market data", -c.data, x?.spending.oracle ? "HBAR-USD over x402" : undefined)}
      {line("AI inference", -c.inference)}
      {line("Issuer fees", -c["issuer-fee"])}
      <Row k="Operating result" className="border-t font-semibold"><Pnl value={revenue - costs} /></Row>
      {line("Stock held, marked to market", pnl.inventoryPnlUsd)}
      <Row k="Net P&L" className="border-t font-semibold"><Pnl value={pnl.netPnlUsd} /></Row>
    </div>
  );
}

function Identity({ network }: { network: string }) {
  const id = useLive(api.identity, 300_000).data;
  const x = useLive(api.x402, 120_000).data;
  if (!id) return null;
  return (
    <section className="flex flex-wrap items-center gap-x-6 gap-y-1.5 bg-card px-3 py-2 text-[12px] lg:col-span-2">
      <span className="text-muted-foreground">Agent identity</span>
      <span className="flex min-w-0 items-center gap-2"><span className="text-muted-foreground">HCS-14</span><span className="max-w-[340px] truncate">{id.uaid.split(";")[0]}</span><CopyButton text={id.uaid} /></span>
      <span className="flex items-center gap-2"><span className="text-muted-foreground">Account</span><ExtLink href={`https://hashscan.io/${network}/account/${id.account}`}>{id.account}</ExtLink></span>
      {id.topics.profile && <span className="flex items-center gap-2"><span className="text-muted-foreground">Profile</span><ExtLink href={`https://hashscan.io/${network}/topic/${id.topics.profile}`}>{id.topics.profile}</ExtLink></span>}
      {x?.enabled && <span className="flex items-center gap-2"><span className="text-muted-foreground">Paid signal</span>{x.signal.path}<Tag tone="moon">{Number(x.signal.priceTinybars) / 1e8} HBAR</Tag></span>}
      <ExtLink href="/.well-known/agent.json" className="ml-auto text-muted-foreground">Agent card</ExtLink>
    </section>
  );
}

export function Books({ pnl, dealer, dealerError, net, network, onTrade }: { pnl: PnlSummary | null; dealer: DealerStatus | null; dealerError: string | null; net: NetworkInfo | null; network: string; onTrade: (s: string) => void }) {
  const c = pnl?.costsByKind;
  const costs = c ? c.hedera + c.data + c.inference + c["issuer-fee"] : 0;
  const operating = pnl ? pnl.spreadEarnedUsd + pnl.serviceRevenueUsd - costs : null;
  const stocks = dealer ? dealer.symbols.reduce((s, r) => s + r.inventoryValueUsd, 0) : 0;
  const book = pnl?.bookValueUsd ?? dealer?.bookValueUsd ?? (dealer ? dealer.cashUsd + stocks : 0);
  return (
    <div className="grid gap-px border bg-border lg:grid-cols-2">
      <section className="flex flex-wrap gap-x-8 gap-y-2 bg-card px-3 py-2.5 lg:col-span-2">
        <Stat label="Operating result"><Pnl value={operating} /></Stat>
        <Stat label="Stock held, marked"><Pnl value={pnl?.inventoryPnlUsd} /></Stat>
        <Stat label="Net P&L"><Pnl value={pnl?.netPnlUsd} /></Stat>
        <Stat label="Book value" className="border-l pl-8">{book ? money(book) : "—"}</Stat>
        <Stat label="Cash">{dealer ? money(dealer.cashUsd, 0) : "—"}</Stat>
        <Stat label="Stock">{dealer ? money(stocks, 0) : "—"}</Stat>
        {pnl && <Stat label="Since" className="ml-auto text-right">{localDateTime(pnl.since)}</Stat>}
      </section>
      <Panel title="Income statement">{pnl ? <Statement pnl={pnl} /> : <RowsSkeleton rows={8} />}</Panel>
      <Panel title="From revenue to net P&L" right="pale bars are steps, solid bars are totals">{pnl ? <Waterfall pnl={pnl} /> : <RowsSkeleton />}</Panel>
      <Panel title="Book value" right="every risk check, gaps when the desk was offline">{pnl ? <BookChart pnl={pnl} /> : <RowsSkeleton />}</Panel>
      <LedgerBars net={net} network={network} />
      <Panel className="lg:col-span-2" title="Holdings" right="click a stock to trade it" flush>
        {!dealer ? <div className="p-3">{dealerError ? <Empty>Holdings unavailable; retrying.</Empty> : <RowsSkeleton rows={6} />}</div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="border-b"><tr><th className={th}>Asset</th><th className={cn(th, "text-right")}>Units</th><th className={cn(th, "text-right")}>Value</th><th className={cn(th, "w-[28%]")}>Share of book</th><th className={cn(th, "text-right")}>Bid</th><th className={cn(th, "text-right")}>Ask</th><th className={cn(th, "text-right")}>Spread</th><th className={th}>Mode</th></tr></thead>
              <tbody className="divide-y">
                <tr>
                  <td className={cn(td, "font-medium")}>cbUSD <span className="text-muted-foreground">cash</span></td>
                  <td className={cn(td, "text-right")}>{dealer.cashUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                  <td className={cn(td, "text-right")}>{money(dealer.cashUsd)}</td>
                  <td className={td}><Share v={dealer.cashUsd / book} tone="var(--chart-5)" /></td>
                  <td className={cn(td, "text-right text-muted-foreground")} colSpan={3} />
                  <td className={td} />
                </tr>
                {dealer.symbols.map((s) => (
                  <tr key={s.symbol} onClick={() => onTrade(s.symbol)} className="cursor-pointer hover:bg-accent/60">
                    <td className={cn(td, "font-medium")}>m{s.symbol} <span className="text-muted-foreground">{NAMES[s.symbol]}</span></td>
                    <td className={cn(td, "text-right")}>{s.inventoryTokens.toFixed(4)}</td>
                    <td className={cn(td, "text-right")}>{money(s.inventoryValueUsd)}</td>
                    <td className={td}><Share v={s.inventoryValueUsd / book} tone="var(--chart-1)" /></td>
                    <td className={cn(td, "text-right")}>{s.bid != null ? `$${s.bid.toFixed(2)}` : "—"}</td>
                    <td className={cn(td, "text-right")}>{s.ask != null ? `$${s.ask.toFixed(2)}` : "—"}</td>
                    <td className={cn(td, "text-right")}>{s.halfSpreadBps != null ? `±${(s.halfSpreadBps / 100).toFixed(2)}%` : "—"}</td>
                    <td className={td}>{s.riskMode === "quoting" ? <span className="text-muted-foreground">quoting</span> : <Tag tone={s.riskMode === "paused" ? "warn" : "moon"}>{s.riskMode === "widened" ? "wider" : s.riskMode}</Tag>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Identity network={network} />
    </div>
  );
}

function Share({ v, tone }: { v: number; tone: string }) {
  return (
    <span className="flex items-center gap-2">
      <span className="h-[5px] flex-1 bg-muted"><span className="block h-full" style={{ width: `${Math.min(100, v * 100)}%`, background: tone }} /></span>
      <span className="w-11 text-right tabular-nums text-muted-foreground">{(v * 100).toFixed(1)}%</span>
    </span>
  );
}
