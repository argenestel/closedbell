import { ChevronDown } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { api, type NetworkInfo, type PnlSummary } from "./api";
import { fillEdge, hashscanTx, type Fill } from "./fills";
import { localDateTime } from "./format";
import { Empty, ExtLink, money, moveStyle, RowsSkeleton, Section, short, Stats } from "./kit";
import { NAMES } from "./names";
import { OnchainPrices } from "./Oracle";
import { ReportCardSection } from "./ReportCard";
import { useLive } from "./useLive";
import { Bars, Chips, TargetBar, Toggle } from "./viz";
import { byDay, RISK, STANCE } from "./words";

const hbarOf = (t: string | number) => Number(t) / 1e8;
const fillAt = (f: Fill) => f.at ?? f.consensusAt ?? "";

type Kind = "trade" | "ai" | "desk" | "pay";
interface Item { id: string; at: string; kind: Kind; title: ReactNode; sub?: ReactNode; right?: ReactNode; href?: string; onClick?: () => void }

const KIND: Record<Kind, { l: string; dot: string }> = {
  trade: { l: "Trades", dot: "bg-up" },
  ai: { l: "AI", dot: "bg-night" },
  desk: { l: "Desk", dot: "bg-warn" },
  pay: { l: "Payments", dot: "bg-muted-foreground" },
};

/** The eight stocks: what the AI panel thinks, what the plan is, and how much the vault holds against it. */
function AiDesk() {
  const analyst = useLive(api.analyst, 60_000).data;
  const agent = useLive(api.agent, 20_000);
  const dealer = useLive(api.dealer, 30_000).data;
  const [open, setOpen] = useState<string | null>(null);
  const [token, setToken] = useState(() => localStorage.getItem("cb-operator") ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const a = agent.data;
  if (!analyst || !a) return <RowsSkeleton rows={8} />;
  const members = analyst.panel ?? [];
  const run = analyst.lastRun;
  const answered = run?.panel?.filter((p) => p.ok).length;
  const pending = a.approvals.filter((x) => x.status === "pending");
  const rows = analyst.views.map((v) => ({
    v,
    stance: a.stances.find((s) => s.symbol === v.symbol),
    hold: dealer?.symbols.find((s) => s.symbol === v.symbol),
  }));
  const max = Math.max(1, ...rows.map((r) => Math.max(r.hold?.inventoryValueUsd ?? 0, r.hold?.targetUsd ?? 0)));

  async function decide(id: string, approve: boolean) {
    if (!token) { toast.error("Enter the operator token first"); return; }
    setBusy(id);
    try {
      await api.decideApproval(id, approve, token);
      localStorage.setItem("cb-operator", token);
      toast.success(approve ? "Approved. It runs at the next check while the issuer is open." : "Rejected");
      void agent.refresh();
    } catch (e) {
      toast.error("Not saved", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <p className="text-sm text-muted-foreground">
        {run ? <>{answered != null ? `${answered} of ${run.panel!.length} models answered` : "AI panel ran"} {localDateTime(run.at)}</> : "Waiting for the first AI run"}
        {a.lastRun && <>. Plan updated {localDateTime(a.lastRun.at)}</>}
      </p>

      {pending.length > 0 && (
        <div className="mt-4 rounded-2xl border border-warn/40 p-4">
          <p className="font-bold">{pending.length} trade{pending.length > 1 ? "s" : ""} waiting for your approval</p>
          <ul className="mt-2 divide-y">
            {pending.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <span className="font-semibold">{x.side === "redeem" ? "Sell" : "Buy"} {money(x.usd, 0)} of m{x.symbol}</span>
                <span className="flex gap-2">
                  <button disabled={busy === x.id} onClick={() => void decide(x.id, true)} className="h-9 rounded-full bg-primary px-4 text-sm font-bold text-primary-foreground disabled:opacity-50">Approve</button>
                  <button disabled={busy === x.id} onClick={() => void decide(x.id, false)} className="h-9 rounded-full border px-4 text-sm font-bold disabled:opacity-50">Reject</button>
                </span>
              </li>
            ))}
          </ul>
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} aria-label="Operator token" className="mt-2 h-9 w-full rounded-lg bg-secondary px-3 text-sm outline-none" placeholder="Operator token" />
        </div>
      )}

      <div className="mt-4 hidden grid-cols-[9rem_minmax(0,1fr)_minmax(0,1.2fr)_1.5rem] gap-4 border-b pb-2 text-xs font-semibold text-muted-foreground sm:grid">
        <span>Stock</span><span>AI risk at the open</span><span>Holding against target</span><span />
      </div>
      <ul className="divide-y">
        {rows.map(({ v, stance, hold }) => {
          const expanded = open === v.symbol;
          const votes = v.votes ?? [];
          return (
            <li key={v.symbol}>
              <button onClick={() => setOpen(expanded ? null : v.symbol)} aria-expanded={expanded} className="grid w-full grid-cols-[minmax(0,1fr)_1.5rem] items-center gap-x-4 gap-y-2 py-3.5 text-left hover:bg-accent/40 sm:grid-cols-[9rem_minmax(0,1fr)_minmax(0,1.2fr)_1.5rem]">
                <span className="font-semibold">m{v.symbol}<span className="block truncate text-xs font-normal text-muted-foreground">{NAMES[v.symbol]}</span></span>
                <ChevronDown className={cn("size-4 justify-self-end text-muted-foreground transition-transform sm:order-last", expanded && "rotate-180")} />
                <span className="col-span-2 flex items-center gap-3 sm:col-span-1">
                  <span className={cn("w-[5.5rem] text-sm font-bold", RISK[v.risk].c)}>{RISK[v.risk].word}</span>
                  <span className="flex gap-1" aria-label={votes.map((x) => `${x.label}: ${RISK[x.risk].word}`).join(", ")}>
                    {members.map((m) => {
                      const x = votes.find((y) => y.model === m.model);
                      return <span key={m.model} title={`${m.label}: ${x ? RISK[x.risk].word : "no answer"}`} className={cn("size-3 rounded-full", x ? RISK[x.risk].dot : "border border-border")} />;
                    })}
                  </span>
                </span>
                <span className="col-span-2 flex items-center gap-3 sm:col-span-1">
                  <TargetBar value={hold?.inventoryValueUsd ?? 0} target={hold?.targetUsd ?? 0} max={max} className="flex-1" />
                  <span className={cn("w-[4.75rem] text-right text-xs font-bold", stance ? STANCE[stance.stance].c : "text-muted-foreground")}>{stance ? STANCE[stance.stance].label : "—"}</span>
                </span>
              </button>
              {expanded && (
                <div className="grid gap-5 pb-5 sm:grid-cols-2">
                  <div>
                    <p className="text-sm font-bold">What each model said</p>
                    <ul className="mt-2 space-y-2 text-sm">
                      {votes.length === 0 ? <li className="text-muted-foreground">{v.reason}</li> : votes.map((x) => (
                        <li key={x.model}>
                          <span className="font-semibold">{x.label}</span> <span className={cn("font-semibold", RISK[x.risk].c)}>{RISK[x.risk].word.toLowerCase()}</span>
                          <span className="block text-muted-foreground">{x.reason}</span>
                        </li>
                      ))}
                    </ul>
                    {v.extraBps > 0 && <p className="mt-2 text-sm">Adds <b>{(v.extraBps / 100).toFixed(2)}%</b> to the spread{v.pause ? " and pauses trading" : ""}.</p>}
                  </div>
                  <div>
                    <p className="text-sm font-bold">Holding plan</p>
                    <p className="mt-2 text-sm text-muted-foreground">{stance?.reason ?? "No decision yet."}</p>
                    {hold && <p className="mt-2 text-sm">Holds <b className="tabular-nums">{money(hold.inventoryValueUsd, 0)}</b>, target <b className="tabular-nums">{money(hold.targetUsd ?? 0, 0)}</b></p>}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs text-muted-foreground">
        <span>Dots: each model’s call ({members.map((m) => m.label.split(" ")[0]).join(", ")})</span>
        <span className="flex items-center gap-2"><span className="h-2 w-5 rounded-full bg-night" />Held</span>
        <span className="flex items-center gap-2"><span className="h-3 w-0.5 rounded-full bg-foreground" />Target</span>
      </p>
    </div>
  );
}

function Feed({ fills, network, onOpenFill }: { fills: Fill[]; network: string; onOpenFill: (f: Fill) => void }) {
  const risk = useLive(api.riskEvents, 30_000).data;
  const agent = useLive(api.agent, 60_000).data;
  const analyst = useLive(api.analyst, 60_000).data;
  const x402 = useLive(api.x402, 60_000).data;
  const [kind, setKind] = useState<Kind | "all">("all");
  const [shown, setShown] = useState(20);

  const items = useMemo(() => {
    const out: Item[] = [];
    for (const f of fills) {
      out.push({
        id: `f${f.txId}`, at: fillAt(f), kind: "trade",
        title: <>{f.side === "buy" ? "Buy" : "Sell"} m{f.symbol}</>,
        sub: short(f.taker),
        right: <><span className="block font-semibold tabular-nums">{money(f.notionalUsd)}</span><span className="block text-xs text-up tabular-nums">+{money(fillEdge(f))} kept</span></>,
        onClick: () => onOpenFill(f),
      });
    }
    for (const x of agent?.executions ?? []) {
      out.push({ id: `x${x.txId}`, at: x.at, kind: "desk", title: <>{x.side === "redeem" ? "Sold" : "Bought"} m{x.symbol} with the issuer</>, sub: "Following the holding plan", right: <span className="font-semibold tabular-nums">{money(x.usd)}</span>, href: x.hashscan });
    }
    for (const s of agent?.stances ?? []) {
      if (s.at && s.stance !== s.previous) out.push({ id: `s${s.symbol}${s.at}`, at: s.at, kind: "ai", title: <>Plan for m{s.symbol}: <span className={STANCE[s.stance].c}>{STANCE[s.stance].label.toLowerCase()}</span></>, sub: s.reason });
    }
    for (const v of analyst?.views ?? []) {
      if (v.at && v.live && v.risk !== "none") out.push({ id: `v${v.symbol}${v.at}`, at: v.at, kind: "ai", title: <>m{v.symbol} risk: <span className={RISK[v.risk].c}>{RISK[v.risk].word.toLowerCase()}</span></>, sub: v.of ? `${v.votes?.filter((x) => x.risk !== "none").length ?? 0} of ${v.of} models flagged it` : v.reason });
    }
    // Desk events: pauses and news-driven price changes, one per stock per day. The routine after-hours
    // widening happens every night and isn't news.
    const seen = new Set<string>();
    for (const e of risk ?? []) {
      if (e.kind === "error") continue;
      if (e.kind === "rebalance") {
        out.push({ id: `r${e.at}${e.symbol}`, at: e.at, kind: "desk", title: <>Restocked m{e.symbol}</>, sub: `${e.side} ${e.tokens?.toFixed(4)} through the issuer`, right: e.cashUsd != null ? <span className="font-semibold tabular-nums">{money(e.cashUsd)}</span> : undefined, href: e.txId ? hashscanTx(network, e.txId) : undefined });
        continue;
      }
      const news = (e.reason ?? "").split("event risk:")[1]?.trim();
      if (e.mode === "widened" && !news) continue;
      const key = `${e.symbol}|${e.mode}|${new Date(e.at).toDateString()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const word = e.mode === "paused" ? "Paused" : e.mode === "widened" ? "Wider prices for" : "Normal prices for";
      const why = (news ?? e.reason ?? "").replace(/^paused by the AI analyst:\s*/i, "");
      out.push({ id: `d${key}`, at: e.at, kind: "desk", title: <>{word} m{e.symbol}</>, sub: why ? why.charAt(0).toUpperCase() + why.slice(1) : undefined });
    }
    for (const s of x402?.sales ?? []) {
      out.push({ id: `p${s.txId}`, at: s.at, kind: "pay", title: <>Agent bought the m{s.resource.split("/").pop()} risk signal</>, sub: short(s.payer), right: <span className="font-semibold text-up tabular-nums">+{hbarOf(s.tinybars)} HBAR</span>, href: hashscanTx(network, s.txId) });
    }
    const buys = (x402?.spending.recent ?? []).filter((r) => r.ok);
    if (buys.length) out.push({ id: "pbuys", at: buys[0].at, kind: "pay", title: <>Bought the HBAR price {buys.length} times</>, sub: "From a price service, over x402", right: <span className="font-semibold tabular-nums">−{buys.reduce((s, r) => s + hbarOf(r.tinybars), 0).toFixed(2)} HBAR</span> });
    return out.filter((i) => i.at).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }, [fills, agent, analyst, risk, x402, network, onOpenFill]);

  const counts = items.reduce((m, i) => ({ ...m, [i.kind]: (m[i.kind] ?? 0) + 1 }), {} as Record<Kind, number>);
  const list = items.filter((i) => kind === "all" || i.kind === kind);
  return (
    <div>
      <Chips label="Show" active={kind} onPick={(k) => { setKind(k); setShown(20); }} options={[{ v: "all" as const, l: `All ${items.length}` }, ...(Object.keys(KIND) as Kind[]).map((k) => ({ v: k, l: `${KIND[k].l} ${counts[k] ?? 0}` }))]} />
      {list.length === 0 ? <Empty>Nothing here yet.</Empty> : (
        <ul className="mt-3 divide-y">
          {list.slice(0, shown).map((i) => {
            const body = (
              <>
                <span className={cn("mt-2 size-2 shrink-0 rounded-full", KIND[i.kind].dot)} />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{i.title}</span>
                  <span className="block truncate text-sm text-muted-foreground">{i.sub ? <>{i.sub}, </> : null}{localDateTime(i.at)}</span>
                </span>
                {i.right && <span className="shrink-0 text-right text-sm">{i.right}</span>}
              </>
            );
            return (
              <li key={i.id}>
                {i.onClick ? <button onClick={i.onClick} className="flex w-full items-start gap-3 py-3 text-left hover:opacity-80">{body}</button>
                  : i.href ? <a href={i.href} target="_blank" rel="noreferrer" className="flex items-start gap-3 py-3 no-underline hover:opacity-80">{body}</a>
                  : <div className="flex items-start gap-3 py-3">{body}</div>}
              </li>
            );
          })}
        </ul>
      )}
      {list.length > shown && <button onClick={() => setShown(shown + 20)} className="mt-3 h-10 w-full rounded-full border text-sm font-bold hover:bg-accent">Show more</button>}
    </div>
  );
}

export function Activity({ pnl, net, network, onOpenFill }: { pnl: PnlSummary | null; net: NetworkInfo | null; network: string; onOpenFill: (f: Fill) => void }) {
  const [metric, setMetric] = useState<"volume" | "kept" | "trades">("volume");
  const fills = pnl?.fills ?? [];
  const volume = fills.reduce((s, f) => s + f.notionalUsd, 0);
  const days = useMemo(() => byDay(fills, pnl?.since), [fills, pnl?.since]);
  const fmt = metric === "trades" ? (v: number) => `${v} trade${v === 1 ? "" : "s"}` : (v: number) => money(v, metric === "volume" ? 0 : 2);
  return (
    <div style={moveStyle(true)} className="max-w-4xl">
      <h1 className="text-[32px] font-bold tracking-tight">Activity</h1>
      <div className="mt-4">
        <Stats cols={4} items={[
          { k: "Trades", v: pnl ? fills.length : "—" },
          { k: "Volume", v: pnl ? money(volume, 0) : "—" },
          { k: "Vault kept", v: pnl ? <span className="text-up">{money(pnl.spreadEarnedUsd)}</span> : "—" },
          { k: "Agents paid for signals", v: pnl ? pnl.serviceSales : "—" },
        ]} />
      </div>

      <Section title="By day" right={<Toggle label="Chart shows" value={metric} onChange={setMetric} options={[{ v: "volume", l: "Volume" }, { v: "kept", l: "Kept" }, { v: "trades", l: "Trades" }]} />}>
        {pnl ? <Bars key={metric} data={days.map((d) => ({ key: d.key, label: d.label, value: d[metric], tip: <>{d.label}: {d.trades} trade{d.trades === 1 ? "" : "s"}, {money(d.volume, 0)} traded, {money(d.kept)} kept</> }))} height={160} format={fmt} label={`${metric} by day`} totalTip={`in ${days.length} days; point at a day for its share`} /> : <RowsSkeleton rows={5} />}
      </Section>

      <Section title="The desk’s AI, stock by stock"><AiDesk /></Section>

      <Section title="Everything that happened"><Feed fills={fills} network={network} onOpenFill={onOpenFill} /></Section>

      <Section title="Report card at the open"><ReportCardSection network={network} /></Section>

      <Section title="Prices on-chain" right={net?.hcsTopic ? <ExtLink href={`https://hashscan.io/${network}/topic/${net.hcsTopic}`}>Decision log</ExtLink> : undefined}><OnchainPrices network={network} /></Section>
    </div>
  );
}
