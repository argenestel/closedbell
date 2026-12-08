import { useMemo } from "react";
import { addressLink, txLink } from "./fills";
import { cn } from "@/lib/utils";
import { api, type DealerStatus, type NetworkInfo, type PnlSummary } from "./api";
import { LineChart } from "./chart";
import { localDateTime } from "./format";
import { CopyButton, Empty, ExtLink, money, moveStyle, Num, Pnl, Row, RowsSkeleton, Section, short } from "./kit";
import { NAMES } from "./names";
import { useLive } from "./useLive";
import { LEDGER_SCENE, SceneCard } from "./scene";

function Statement({ pnl }: { pnl: PnlSummary }) {
  const x = useLive(api.x402, 120_000).data;
  const c = pnl.costsByKind;
  const revenue = pnl.spreadEarnedUsd + pnl.serviceRevenueUsd;
  const costs = c.gas + c.data + c.inference + c["issuer-fee"];
  const line = (k: string, v: number, sub?: string) => <Row k={<span>{k}{sub && <span className="block text-sm text-muted-foreground">{sub}</span>}</span>}><Pnl value={v} digits={Math.abs(v) < 1 ? 3 : 2} /></Row>;
  return (
    <div>
      {line("Spread on trades", pnl.spreadEarnedUsd, `${pnl.fills.length} trades against the vault`)}
      {line("Risk signals sold to agents", pnl.serviceRevenueUsd, `${pnl.serviceSales} paid over x402`)}
      <Row k="Revenue" strong className="border-t"><Pnl value={revenue} /></Row>
      {line("Gas on Base", -c.gas, "The desk pays it for every trade and deposit")}
      {line("Price data", -c.data, x?.spending.oracle ? "Bought from another agent over x402" : undefined)}
      {line("AI analyst", -c.inference)}
      {line("Issuer fees", -c["issuer-fee"])}
      <Row k="Operating result" strong className="border-t"><Pnl value={revenue - costs} /></Row>
      {line("Stock buyers hold, at today's prices", pnl.inventoryPnlUsd)}
      <Row k="Net P&L" strong className="border-t"><Pnl value={pnl.netPnlUsd} /></Row>
    </div>
  );
}

function Ledger({ net, network }: { net: NetworkInfo | null; network: string }) {
  const ledger = useLive(api.ledger, 60_000);
  const entries = (ledger.data?.entries ?? []).filter((e) => e.message?.revenue).slice(0, 8);
  if (!ledger.data) return <RowsSkeleton />;
  if (!entries.length) return <Empty>The first entry is published within an hour of the desk starting.</Empty>;
  return (
    <ul className="divide-y">
      {entries.map((e) => (
        <li key={e.sequence} className="flex items-center justify-between gap-4 py-3">
          <span>
            <span className="block font-semibold">{e.message.from ? `${localDateTime(e.message.from)} to ${new Date(e.message.to).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : `Through ${localDateTime(e.message.to)}`}</span>
            <span className="block text-sm text-muted-foreground">Entry #{e.sequence}{e.txHash && <> on <ExtLink href={txLink(network, e.txHash)}>BaseScan</ExtLink></>}</span>
          </span>
          <Pnl value={e.message.periodNetUsd} digits={Math.abs(e.message.periodNetUsd) < 1 ? 4 : 2} className="font-semibold" />
        </li>
      ))}
    </ul>
  );
}

function Identity({ network }: { network: string }) {
  const id = useLive(api.identity, 300_000).data;
  const x = useLive(api.x402, 120_000).data;
  if (!id) return <RowsSkeleton rows={3} />;
  return (
    <div>
      <Row k="Agent id"><span className="flex items-center justify-end gap-3"><span className="max-w-[260px] truncate">{id.uaid.split(";")[0]}</span><CopyButton text={id.uaid} /></span></Row>
      <Row k="Desk contract"><ExtLink href={addressLink(network, id.account)}>{id.account.slice(0, 6)}…{id.account.slice(-4)}</ExtLink></Row>
      {id.operator && <Row k="Desk agent's wallet"><ExtLink href={addressLink(network, id.operator)}>{id.operator.slice(0, 6)}…{id.operator.slice(-4)}</ExtLink></Row>}
      {x?.enabled && <Row k="Paid risk signal">${x.signal.priceUsd.toFixed(2)} in USDC a call</Row>}
      <Row k="Agent card"><ExtLink href="/.well-known/agent.json">agent.json</ExtLink></Row>
    </div>
  );
}

export function Books({ pnl, dealer, dealerError, net, network, onTrade }: { pnl: PnlSummary | null; dealer: DealerStatus | null; dealerError: string | null; net: NetworkInfo | null; network: string; onTrade: (s: string) => void }) {
  const c = pnl?.costsByKind;
  const costs = c ? c.gas + c.data + c.inference + c["issuer-fee"] : 0;
  const operating = pnl ? pnl.spreadEarnedUsd + pnl.serviceRevenueUsd - costs : null;
  const book = pnl?.bookValueUsd ?? dealer?.bookValueUsd ?? 0;
  const points = useMemo(() => (pnl?.snapshots ?? []).map((s) => ({ t: Date.parse(s.at), p: s.bookValueUsd })), [pnl?.snapshots]);
  const holdings = dealer ? [{ k: "Cash", sub: `${dealer.cashUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })} cbUSD`, v: dealer.cashUsd, s: null as string | null }, ...dealer.symbols.map((s) => ({ k: `m${s.symbol}`, sub: `owed to holders: ${Math.max(0, -s.inventoryTokens).toFixed(4)} shares, ${NAMES[s.symbol]}`, v: s.inventoryValueUsd, s: s.symbol }))] : [];

  return (
    <div style={moveStyle(pnl ? pnl.netPnlUsd >= 0 : null)} className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-16">
      <div className="min-w-0">
        <SceneCard scene={LEDGER_SCENE} className="min-h-[340px] sm:h-[380px]">
          <span className="glass rise w-fit rounded-full px-3.5 py-1.5 text-sm font-medium">Written on-chain every hour</span>
          <div className="text-white">
            <p className="hero-title rise text-[15px] font-medium text-white/85" style={{ ["--i" as string]: 1 }}>Net P&L{pnl ? ` since ${localDateTime(pnl.since)}` : ""}</p>
            <h1 className="hero-title rise mt-1 text-[48px] leading-none font-semibold tracking-tight sm:text-[56px]" style={{ ["--i" as string]: 2 }}>{pnl ? <Num value={pnl.netPnlUsd} /> : "—"}</h1>
            <dl className="glass rise mt-4 grid w-fit grid-cols-3 gap-x-6 gap-y-1 rounded-[18px] px-4 py-3 text-sm" style={{ ["--i" as string]: 3 }}>
              <div><dt className="opacity-70">Running the desk</dt><dd className="font-semibold tabular-nums">{operating != null ? <Pnl value={operating} /> : "—"}</dd></div>
              <div><dt className="opacity-70">Stock buyers hold</dt><dd className="font-semibold tabular-nums">{pnl ? <Pnl value={pnl.inventoryPnlUsd} /> : "—"}</dd></div>
              <div><dt className="opacity-70">Book value</dt><dd className="font-semibold tabular-nums">{book ? money(book) : "—"}</dd></div>
            </dl>
          </div>
        </SceneCard>

        <div className="rise mt-8 rounded-[22px] border bg-card p-5 shadow-[0_14px_40px_-18px_rgb(20_24_48/0.3)]" style={{ ["--i" as string]: 4 }}>{points.length >= 2 ? <LineChart points={points} height={220} held={false} gapMs={15 * 60_000} timeLabel={(t) => localDateTime(new Date(t).toISOString())} label="Book value over time" /> : <RowsSkeleton rows={5} />}</div>

        <Section title="Where the money came from">{pnl ? <Statement pnl={pnl} /> : <RowsSkeleton rows={8} />}</Section>

        <Section title="Holdings" right={dealer ? `${money(book, 0)} in total` : undefined}>
          {!dealer ? (dealerError ? <Empty>Holdings are unavailable right now.</Empty> : <RowsSkeleton rows={6} />) : (
            <ul className="divide-y">
              {holdings.map((h) => (
                <li key={h.k}>
                  <button disabled={!h.s} onClick={() => h.s && onTrade(h.s)} className="flex w-full items-center justify-between gap-4 py-3 text-left enabled:hover:opacity-80">
                    <span><span className="block font-semibold">{h.k}</span><span className="block text-sm text-muted-foreground">{h.sub}</span></span>
                    <span className="text-right"><span className="block font-semibold tabular-nums">{money(h.v)}</span><span className="block text-sm text-muted-foreground tabular-nums">{book ? ((h.v / book) * 100).toFixed(1) : "0"}%</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <aside className="lg:pt-2">
        <div className="rise rounded-[22px] border bg-card p-6 shadow-[0_14px_40px_-18px_rgb(20_24_48/0.3)]" style={{ ["--i" as string]: 2 }}>
          <p className="text-lg font-bold">Published every hour</p>
          <p className="mt-1 text-sm text-muted-foreground">Each hour's earnings minus costs are written to the desk contract on Base, so anyone can check the books.</p>
          <div className="mt-3"><Ledger net={net} network={network} /></div>
        </div>
        <div className="rise mt-6 rounded-[22px] border bg-card p-6 shadow-[0_14px_40px_-18px_rgb(20_24_48/0.3)]" style={{ ["--i" as string]: 3 }}>
          <p className="text-lg font-bold">Agent identity</p>
          <div className="mt-2"><Identity network={network} /></div>
        </div>
        {net && <p className="mt-4 text-center text-sm text-muted-foreground">Vault <ExtLink href={addressLink(network, net.vault)}>{short(net.vault)}</ExtLink></p>}
      </aside>
    </div>
  );
}
