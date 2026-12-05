import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { cn } from "@/lib/utils";
import { api, type NetworkInfo, type PnlSummary, type RiskEvent } from "./api";
import { fillEdge, type Fill } from "./fills";
import { localDateTime } from "./format";
import { Empty, ExtLink, money, moneyFormatter, Panel, RowsSkeleton, short, Stat, Tag, td, th } from "./kit";
import { NAMES } from "./names";
import { useLive } from "./useLive";

const volCfg = {
  bought: { label: "Traders bought", color: "var(--up)" },
  sold: { label: "Traders sold", color: "var(--down)" },
} satisfies ChartConfig;

const plainError = (r: string) =>
  /fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|network/i.test(r) ? "Couldn't reach a price or Hedera service; retried next check" : `${r.charAt(0).toUpperCase()}${r.slice(1)}`;
const hbarOf = (t: string | number) => Number(t) / 1e8;
const time = (f: Fill) => f.at ?? f.consensusAt ?? "";

function Toggle<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <span className="flex" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.v} role="radio" aria-checked={value === o.v} onClick={() => onChange(o.v)} className={cn("h-6 px-1.5", value === o.v ? "text-foreground underline underline-offset-2" : "hover:text-foreground")}>{o.l}</button>
      ))}
    </span>
  );
}

function VolumeChart({ fills }: { fills: Fill[] }) {
  const data = useMemo(() => {
    if (!fills.length) return [];
    const times = fills.map((f) => Date.parse(time(f)));
    const byDay = (Math.max(...times) - Math.min(...times)) / 86_400_000 > 1.5;
    const map = new Map<string, { label: string; t: number; bought: number; sold: number }>();
    fills.forEach((f, i) => {
      const t = times[i]!;
      const d = new Date(t);
      const k = byDay ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric" });
      const row = map.get(k) ?? { label: k, t, bought: 0, sold: 0 };
      if (f.side === "buy") row.bought += f.notionalUsd; else row.sold += f.notionalUsd;
      row.t = Math.min(row.t, t);
      map.set(k, row);
    });
    return [...map.values()].sort((a, b) => a.t - b.t);
  }, [fills]);
  if (!data.length) return <Empty>No trades yet.</Empty>;
  return (
    <ChartContainer config={volCfg} className="aspect-auto h-48 w-full">
      <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} fontSize={11} />
        <YAxis tickFormatter={(v: number) => `$${v}`} tickLine={false} axisLine={false} width={44} fontSize={11} />
        <ChartTooltip cursor={{ fill: "var(--muted)" }} content={<ChartTooltipContent formatter={moneyFormatter(volCfg)} />} />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar dataKey="bought" stackId="v" fill="var(--color-bought)" fillOpacity={0.8} maxBarSize={36} isAnimationActive={false} />
        <Bar dataKey="sold" stackId="v" fill="var(--color-sold)" fillOpacity={0.8} maxBarSize={36} isAnimationActive={false} />
      </BarChart>
    </ChartContainer>
  );
}

type RiskRow = RiskEvent & { symbols: string[]; count: number };
function riskTag(e: RiskRow) {
  if (e.kind === "error") return <Tag tone="down">error</Tag>;
  if (e.kind === "rebalance") return <Tag tone="desk">rebalance</Tag>;
  if (e.mode === "paused") return <Tag tone="warn">paused</Tag>;
  if (e.mode === "widened") return <Tag tone="moon">wider</Tag>;
  return <Tag tone="up">quoting</Tag>;
}
function riskText(e: RiskRow) {
  if (e.kind === "error") return plainError(e.reason ?? "");
  if (e.kind === "rebalance") return `${e.side} ${e.tokens?.toFixed(4)} tokens for $${e.cashUsd?.toFixed(2)} through the issuer`;
  const r = e.reason ?? "";
  return r.charAt(0).toUpperCase() + r.slice(1);
}

function RiskLog({ hcsTopic, network, className }: { hcsTopic?: string; network: string; className?: string }) {
  const risk = useLive(api.riskEvents, 15_000);
  const [kind, setKind] = useState<"all" | "state" | "error">("all");
  const rows = useMemo(() => {
    const out: RiskRow[] = [];
    for (const e of risk.data ?? []) {
      const prev = out[out.length - 1];
      if (prev && e.kind === "state" && prev.kind === "state" && prev.at === e.at && prev.mode === e.mode && prev.reason === e.reason) prev.symbols.push(e.symbol ?? "desk");
      else if (prev && e.kind === "error" && prev.kind === "error" && prev.reason === e.reason && prev.symbol === e.symbol) prev.count++;
      else out.push({ ...e, symbols: [e.symbol ?? "desk"], count: 1 });
    }
    return out;
  }, [risk.data]);
  const shown = rows.filter((r) => kind === "all" || r.kind === kind).slice(0, 14);
  return (
    <Panel className={className} title="Risk desk" right={<Toggle label="Event kind" value={kind} onChange={setKind} options={[{ v: "all", l: "All" }, { v: "state", l: "Decisions" }, { v: "error", l: "Errors" }]} />} flush>
      {!risk.data ? <div className="p-3"><RowsSkeleton /></div> : shown.length === 0 ? <div className="px-3"><Empty>Nothing in the recent log.</Empty></div> : (
        <ul className="divide-y text-[12px]">
          {shown.map((e, i) => (
            <li key={`${e.at}${i}`} className="grid grid-cols-[86px_minmax(0,1fr)] gap-x-2 px-3 py-2">
              <span className="text-muted-foreground tabular-nums">{localDateTime(e.at)}</span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="flex items-center gap-2">{riskTag(e)}<span className="truncate text-muted-foreground">{e.symbols.length > 3 ? `${e.symbols.length} stocks` : e.symbols.join(", ")}{e.count > 1 ? `, ${e.count} times` : ""}</span></span>
                <span className="leading-snug">{riskText(e)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {hcsTopic && <div className="border-t px-3 py-2 text-[11px] text-muted-foreground"><ExtLink href={`https://hashscan.io/${network}/topic/${hcsTopic}`}>Every decision is on HCS {hcsTopic}</ExtLink></div>}
    </Panel>
  );
}

function Payments({ network }: { network: string }) {
  const x = useLive(api.x402, 30_000);
  const rows = useMemo(() => {
    if (!x.data) return [];
    const all = [
      ...x.data.sales.map((s) => ({ at: s.at, txId: s.txId as string | null, sale: true, who: s.payer, what: `${s.resource.split("/").pop()} signal`, hbar: hbarOf(s.tinybars) })),
      ...x.data.spending.recent.filter((r) => r.ok).map((r) => ({ at: r.at, txId: r.txId, sale: false, who: "price oracle", what: `${new URL(r.url).pathname.split("/").pop()} price`, hbar: hbarOf(r.tinybars) })),
    ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const out: ((typeof all)[number] & { count: number })[] = [];
    for (const r of all) {
      const prev = out[out.length - 1];
      if (prev && !r.sale && !prev.sale && prev.what === r.what) { prev.count++; prev.hbar += r.hbar; } else out.push({ ...r, count: 1 });
    }
    return out.slice(0, 8);
  }, [x.data]);
  return (
    <Panel title="Agent payments (x402)" flush>
      {!x.data ? <div className="p-3"><RowsSkeleton rows={2} /></div> : rows.length === 0 ? <div className="px-3"><Empty>No payments yet.</Empty></div> : (
        <table className="w-full text-[12px]">
          <tbody className="divide-y">
            {rows.map((r) => (
              <tr key={`${r.sale}${r.txId ?? r.at}`}>
                <td className={cn(td, "text-muted-foreground")}>{localDateTime(r.at)}</td>
                <td className={cn(td, "w-full max-w-0 truncate")}>{r.sale ? `Sold ${r.what} to ${short(r.who)}` : `Bought ${r.what}${r.count > 1 ? ` ×${r.count}` : ""}`}</td>
                <td className={cn(td, "text-right", r.sale ? "text-up" : "text-muted-foreground")}>
                  {r.txId ? <a className="hover:underline" href={`https://hashscan.io/${network}/transaction/${r.txId.replace("@", "-").replace(/\.(?=\d+$)/, "-")}`} target="_blank" rel="noreferrer">{r.sale ? "+" : "−"}{Number(r.hbar.toFixed(4))} ℏ</a> : `${r.sale ? "+" : "−"}${Number(r.hbar.toFixed(4))} ℏ`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function Analyst() {
  const a = useLive(api.analyst, 60_000).data;
  if (!a?.configured) return null;
  const flagged = a.views.filter((v) => v.live && (v.extraBps > 0 || v.pause));
  return (
    <Panel title="AI analyst" right={a.model}>
      <p className="text-[12px] text-muted-foreground">{a.lastRun ? `Read ${a.lastRun.inputs?.headlines ?? 0} headlines and ${a.lastRun.inputs?.earnings ?? 0} earnings dates, ${localDateTime(a.lastRun.at)}` : "First run pending"}</p>
      {flagged.length === 0 ? <p className="mt-1.5 text-[12px] text-up">No unusual event risk.</p> : flagged.map((v) => (
        <p key={v.symbol} className="mt-1.5 flex gap-2 text-[12px]"><b className="w-14 shrink-0">m{v.symbol}</b><span className="flex-1">{v.reason}</span><Tag tone={v.pause ? "warn" : "moon"}>{v.pause ? "paused" : `+${(v.extraBps / 100).toFixed(2)}%`}</Tag></p>
      ))}
    </Panel>
  );
}

export function Activity({ pnl, net, network, onOpenFill }: { pnl: PnlSummary | null; net: NetworkInfo | null; network: string; onOpenFill: (f: Fill) => void }) {
  const fills = pnl?.fills ?? [];
  const [side, setSide] = useState<"all" | "buy" | "sell">("all");
  const [stock, setStock] = useState("all");
  const shown = fills.filter((f) => (stock === "all" || f.symbol === stock) && (side === "all" || f.side === side));
  const day = fills.filter((f) => Date.now() - Date.parse(time(f)) < 86_400_000);
  const volume = fills.reduce((s, f) => s + f.notionalUsd, 0);
  return (
    <div className="grid gap-px border bg-border lg:grid-cols-[minmax(0,1fr)_380px]">
      <section className="flex flex-wrap gap-x-8 gap-y-2 bg-card px-3 py-2.5 lg:col-span-2">
        <Stat label="Trades">{pnl ? fills.length : "—"}</Stat>
        <Stat label="Last 24 hours">{pnl ? day.length : "—"}</Stat>
        <Stat label="Volume">{pnl ? money(volume, 0) : "—"}</Stat>
        <Stat label="Traders">{pnl ? new Set(fills.map((f) => f.taker)).size : "—"}</Stat>
        <Stat label="Vault earned (spread)"><span className="text-up">{pnl ? money(pnl.spreadEarnedUsd) : "—"}</span></Stat>
        <Stat label="Signals sold to agents">{pnl ? pnl.serviceSales : "—"}</Stat>
      </section>
      <div className="flex flex-col bg-card lg:col-start-1 lg:row-start-2 [&>section]:border-b [&>section:last-child]:border-b-0">
      <Panel title="Volume" right="by day, buys and sells">{pnl ? <VolumeChart fills={fills} /> : <RowsSkeleton />}</Panel>
      <Panel
        title={`Trades, ${shown.length} of ${fills.length}`}
        right={
          <>
            <Toggle label="Side" value={side} onChange={setSide} options={[{ v: "all", l: "All" }, { v: "buy", l: "Buys" }, { v: "sell", l: "Sells" }]} />
            <select value={stock} onChange={(e) => setStock(e.target.value)} className="h-6 rounded-[3px] border bg-background px-1 text-[11px] text-foreground" aria-label="Stock">
              <option value="all">All stocks</option>
              {Object.keys(NAMES).map((s) => <option key={s} value={s}>m{s}</option>)}
            </select>
          </>
        }
        flush
      >
        {!pnl ? <div className="p-3"><RowsSkeleton rows={6} /></div> : shown.length === 0 ? <div className="px-3"><Empty>No trades match.</Empty></div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="border-b"><tr><th className={th}>Time</th><th className={th}>Stock</th><th className={th}>Side</th><th className={cn(th, "text-right")}>Tokens</th><th className={cn(th, "text-right")}>Price</th><th className={cn(th, "text-right")}>Fair</th><th className={cn(th, "text-right")}>Size</th><th className={cn(th, "text-right")}>Vault kept</th><th className={th}>Trader</th></tr></thead>
              <tbody className="divide-y">
                {shown.slice(0, 25).map((f) => (
                  <tr key={f.txId} onClick={() => onOpenFill(f)} className="cursor-pointer hover:bg-accent/60">
                    <td className={cn(td, "text-muted-foreground")}>{localDateTime(time(f))}</td>
                    <td className={cn(td, "font-medium")}>m{f.symbol}</td>
                    <td className={cn(td, f.side === "buy" ? "text-up" : "text-down")}>{f.side === "buy" ? "Buy" : "Sell"}</td>
                    <td className={cn(td, "text-right")}>{f.tokens.toFixed(4)}</td>
                    <td className={cn(td, "text-right")}>${f.price.toFixed(2)}</td>
                    <td className={cn(td, "text-right text-muted-foreground")}>${f.fairValue.toFixed(2)}</td>
                    <td className={cn(td, "text-right")}>${f.notionalUsd.toFixed(2)}</td>
                    <td className={cn(td, "text-right text-up")}>{money(fillEdge(f))}</td>
                    <td className={cn(td, "text-muted-foreground")}>{short(f.taker)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      </div>
      <div className="flex flex-col bg-card lg:col-start-2 lg:row-start-2 [&>section]:border-b">
        <RiskLog hcsTopic={net?.hcsTopic} network={network} />
        <Payments network={network} />
        <Analyst />
      </div>
    </div>
  );
}
