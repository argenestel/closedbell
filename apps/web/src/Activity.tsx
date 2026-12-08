import { botName } from "./bots";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { LOG_SCENE, SceneCard } from "./scene";
import { api, type NetworkInfo, type PnlSummary } from "./api";
import { addressLink, fillEdge, txLink, type Fill } from "./fills";
import { localDateTime } from "./format";
import { Empty, ExtLink, money, moveStyle, RowsSkeleton, Section, short } from "./kit";
import { NAMES } from "./names";
import { OnchainPrices } from "./Oracle";
import { ReportCardSection } from "./ReportCard";
import { useLive } from "./useLive";
import { Bars, Chips, Split, TargetBar, Toggle } from "./viz";
import { byDay, RISK, STANCE } from "./words";

const usdcOf = (u: string | number) => Number(u) / 1e6;
const fillAt = (f: Fill) => f.at ?? f.consensusAt ?? "";
type Metric = "volume" | "kept" | "trades";
const metricOf = (f: Fill, m: Metric) => (m === "volume" ? f.notionalUsd : m === "kept" ? fillEdge(f) : 1);

/* ---------------- Where the trading came from: by stock, and buys against sells ---------------- */

function ByStock({ fills, metric, fmt }: { fills: Fill[]; metric: Metric; fmt: (v: number) => string }) {
  const rows = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of fills) m.set(f.symbol, (m.get(f.symbol) ?? 0) + metricOf(f, metric));
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [fills, metric]);
  const max = Math.max(1e-9, ...rows.map((r) => r[1]));
  const buys = fills.filter((f) => f.side === "buy").reduce((s, f) => s + metricOf(f, metric), 0);
  const sells = fills.filter((f) => f.side === "sell").reduce((s, f) => s + metricOf(f, metric), 0);
  if (!rows.length) return <Empty>No trades yet.</Empty>;
  return (
    <div>
      <ul className="space-y-2.5" aria-label={`${metric} by stock`}>
        {rows.map(([sym, v]) => (
          <li key={sym} className="grid grid-cols-[3.75rem_minmax(0,1fr)_4.5rem] items-center gap-3 text-sm" title={`m${sym}, ${NAMES[sym] ?? ""}: ${fmt(v)}`}>
            <span className="font-semibold">m{sym}</span>
            <span className="h-2.5 rounded-full bg-secondary"><span className="block h-full rounded-full bg-up" style={{ width: `${Math.max(3, (v / max) * 100)}%` }} /></span>
            <span className="text-right tabular-nums">{fmt(v)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-6"><Split parts={[{ label: "Buys", value: buys, className: "bg-up" }, { label: "Sells", value: sells, className: "bg-down" }]} /></div>
    </div>
  );
}

/* ---------------- When the agents work: the last 24 hours on one clock ---------------- */

const DAY = 24 * 3_600_000;

function Lane({ label, every, children }: { label: string; every: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
      <span className="text-sm leading-tight font-semibold">{label}<span className="block text-xs font-normal text-muted-foreground">{every}</span></span>
      <div className="relative h-7 rounded-md bg-secondary/60">{children}</div>
    </div>
  );
}

function AgentClock({ fills }: { fills: Fill[] }) {
  const analyst = useLive(api.analyst, 60_000).data;
  const agent = useLive(api.agent, 60_000).data;
  const oracle = useLive(api.oracle, 120_000).data;
  const market = useLive(api.market, 300_000).data;
  const [now] = useState(() => Date.now());
  const from = now - DAY;
  const x = (iso: string) => ((Date.parse(iso) - from) / DAY) * 100;
  const inDay = (iso: string) => { const t = Date.parse(iso); return t >= from && t <= now; };
  const at = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  const windows = (market?.find((r) => !r.error)?.week.windows ?? [])
    .map((w) => ({ a: Math.max(from, Date.parse(w.start)), b: Math.min(now, Date.parse(w.end)) }))
    .filter((w) => w.b > w.a);
  const aiRuns = (analyst?.timeline ?? []).filter((r) => inDay(r.at));
  const planRuns = (agent?.timeline ?? []).filter((r) => inDay(r.at));
  const writes = (oracle?.postTimes ?? []).filter(inDay);
  const trades = fills.filter((f) => inDay(fillAt(f)));
  const restocks = (agent?.executions ?? []).filter((e) => inDay(e.at));
  const maxTrade = Math.max(1, ...trades.map((f) => f.notionalUsd));
  const ticks = [0, 6, 12, 18, 24].map((h) => from + h * 3_600_000);

  const tick = (key: string, iso: string, title: string, className: string) => (
    <span key={key} title={title} className={cn("absolute inset-y-1 w-[3px] -translate-x-1/2 rounded-full", className)} style={{ left: `${x(iso)}%` }} />
  );

  if (!analyst || !agent) return <RowsSkeleton rows={5} />;
  return (
    <div>
      <div className="space-y-2">
        <Lane label="Stock exchange" every={windows.length ? "open hours, shaded" : "closed all day"}>
          {windows.map((w, i) => <span key={i} className="absolute inset-y-0 rounded-md bg-up/25" style={{ left: `${((w.a - from) / DAY) * 100}%`, width: `${((w.b - w.a) / DAY) * 100}%` }} title="Exchange open" />)}
        </Lane>
        <Lane label="Price checks" every="every 30 s, nonstop">
          <span className="absolute inset-x-1 top-1/2 h-1 -translate-y-1/2 rounded-full bg-[repeating-linear-gradient(90deg,var(--muted-foreground)_0_2px,transparent_2px_5px)] opacity-60" />
        </Lane>
        <Lane label="AI panel" every={`every ${analyst.intervalMin} min, ${aiRuns.length} runs`}>
          {aiRuns.map((r) => tick(`a${r.at}`, r.at, `${at(r.at)}: AI panel ${r.ok ? "rated every stock" : "failed"}`, r.ok ? "bg-night" : "bg-down"))}
        </Lane>
        <Lane label="Position agent" every={`every ${agent.intervalMin} min, ${planRuns.length} runs`}>
          {planRuns.map((r) => tick(`p${r.at}`, r.at, `${at(r.at)}: ${r.ok ? (r.changes ? `changed ${r.changes} plan${r.changes > 1 ? "s" : ""}` : "kept the plan") : "failed"}`, !r.ok ? "bg-down" : r.changes ? "bg-warn" : "bg-night/50"))}
        </Lane>
        <Lane label="Price contract" every={`on a move, ${writes.length} writes`}>
          {writes.map((w) => tick(`w${w}`, w, `${at(w)}: wrote prices on-chain`, "bg-foreground/70"))}
        </Lane>
        <Lane label="Trades" every={`when someone trades, ${trades.length + restocks.length}`}>
          {trades.map((f) => {
            const d = 8 + 12 * Math.sqrt(f.notionalUsd / maxTrade);
            return <span key={f.txId} title={`${at(fillAt(f))}: ${f.side} m${f.symbol}, ${money(f.notionalUsd)}`} className={cn("absolute top-1/2 -translate-1/2 rounded-full ring-2 ring-background", f.side === "buy" ? "bg-up" : "bg-down")} style={{ left: `${x(fillAt(f))}%`, width: d, height: d }} />;
          })}
          {restocks.map((e) => <span key={e.txId} title={`${at(e.at)}: ${e.side === "redeem" ? "sold" : "bought"} m${e.symbol} with the issuer, ${money(e.usd)}`} className="absolute top-1/2 size-3 -translate-1/2 rotate-45 bg-warn ring-2 ring-background" style={{ left: `${x(e.at)}%` }} />)}
        </Lane>
      </div>
      <div className="mt-1.5 grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <span />
        <div className="relative h-4 text-xs text-muted-foreground">
          {ticks.map((t, i) => (
            <span key={t} className={cn("absolute", i === 0 ? "left-0" : i === ticks.length - 1 ? "right-0" : "-translate-x-1/2")} style={i > 0 && i < ticks.length - 1 ? { left: `${(i / (ticks.length - 1)) * 100}%` } : undefined}>
              {i === ticks.length - 1 ? "Now" : new Date(t).toLocaleTimeString([], { hour: "numeric" })}
            </span>
          ))}
        </div>
      </div>
      <p className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-up" />Buy</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-down" />Sell</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rotate-45 bg-warn" />Vault restock</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-[3px] rounded-full bg-warn" />Plan changed</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-[3px] rounded-full bg-down" />Run failed, next one retries</span>
        <span>Point at a mark for details.</span>
      </p>
    </div>
  );
}

/* ---------------- The AI, stock by stock: eight tiles, tap one for the reasons ---------------- */

const RANK = { none: 0, low: 1, elevated: 2, high: 3 } as const;

function AiGrid() {
  const analyst = useLive(api.analyst, 60_000).data;
  const agent = useLive(api.agent, 20_000);
  const dealer = useLive(api.dealer, 30_000).data;
  const [pick, setPick] = useState<string | null>(null);
  const [token, setToken] = useState(() => localStorage.getItem("cb-operator") ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const a = agent.data;
  if (!analyst || !a) return <RowsSkeleton rows={4} />;
  const members = analyst.panel ?? [];
  const run = analyst.lastRun;
  const pending = a.approvals.filter((x) => x.status === "pending");
  const rows = analyst.views.map((v) => ({ v, stance: a.stances.find((s) => s.symbol === v.symbol), hold: dealer?.symbols.find((s) => s.symbol === v.symbol) }));
  const max = Math.max(1, ...rows.map((r) => Math.max(r.hold?.heldUsd ?? 0, r.hold?.capUsd ?? r.hold?.targetUsd ?? 0)));
  const riskiest = [...rows].sort((p, q) => RANK[q.v.risk] - RANK[p.v.risk])[0]?.v.symbol ?? null;
  const sel = rows.find((r) => r.v.symbol === (pick ?? riskiest));

  async function decide(id: string, approve: boolean) {
    if (!token) { toast.error("Enter the operator token first"); return; }
    setBusy(id);
    try {
      await api.decideApproval(id, approve, token);
      localStorage.setItem("cb-operator", token);
      toast.success(approve ? "Approved. The new limit applies at the next check." : "Rejected");
      void agent.refresh();
    } catch (e) {
      toast.error("Not saved", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <p className="text-sm text-muted-foreground">{run ? <>Last rated {localDateTime(run.at)}{run.panel ? `, ${run.panel.filter((p) => p.ok).length} of ${run.panel.length} models answered` : ""}</> : "Waiting for the first AI run"}</p>

      {pending.length > 0 && (
        <div className="mt-4 rounded-2xl border border-warn/40 p-4">
          <p className="font-bold">{pending.length} trade{pending.length > 1 ? "s" : ""} waiting for your approval</p>
          <ul className="mt-2 divide-y">
            {pending.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <span><span className="block font-semibold">{x.toPct !== undefined ? <>Raise m{x.symbol} to {pctText(x.toPct)}% of the vault (+{money(x.usd, 0)})</> : <>{x.side === "redeem" ? "Sell" : "Buy"} {money(x.usd, 0)} of m{x.symbol}</>}</span><span className="block text-sm text-muted-foreground">{x.reason}</span></span>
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

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {rows.map(({ v, stance, hold }) => {
          const on = sel?.v.symbol === v.symbol;
          return (
            <button key={v.symbol} onClick={() => setPick(v.symbol)} aria-pressed={on} className={cn("rounded-xl border p-3 text-left transition-colors hover:bg-accent/50", on && "border-foreground")}>
              <span className="flex items-baseline justify-between gap-2">
                <span className="font-bold">m{v.symbol}</span>
                <span className={cn("text-xs font-bold", stance ? STANCE[stance.stance].c : "text-muted-foreground")}>{stance ? (stance.pct !== undefined ? `${pctText(stance.pct)}%` : STANCE[stance.stance].label) : ""}</span>
              </span>
              <span className="mt-1.5 flex items-center justify-between gap-2">
                <span className={cn("text-sm font-semibold", RISK[v.risk].c)}>{RISK[v.risk].word}</span>
                <span className="flex gap-1" aria-label={(v.votes ?? []).map((x) => `${x.label}: ${RISK[x.risk].word}`).join(", ")}>
                  {members.map((m) => {
                    const x = (v.votes ?? []).find((y) => y.model === m.model);
                    return <span key={m.model} className={cn("size-2.5 rounded-full", x ? RISK[x.risk].dot : "border border-border")} />;
                  })}
                </span>
              </span>
              <TargetBar value={hold?.heldUsd ?? 0} target={hold?.capUsd ?? hold?.targetUsd ?? 0} max={max} className="mt-3" />
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Dots: {members.map((m) => m.label.split(" ")[0]).join(", ")}. Bar: what buyers hold; the line is the limit the AI set.</p>

      {sel && (
        <div className="mt-5 grid gap-6 border-t pt-5 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div>
            <p className="font-bold">m{sel.v.symbol}: what each model said</p>
            <ul className="mt-3 space-y-3">
              {(sel.v.votes ?? []).length === 0 ? <li className="text-sm text-muted-foreground">{sel.v.reason}</li> : sel.v.votes!.map((x) => (
                <li key={x.model} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 text-sm">
                  <span><span className="block font-semibold">{x.label.split(" ")[0]}</span><span className={cn("text-xs font-bold", RISK[x.risk].c)}>{RISK[x.risk].word}</span></span>
                  <span className="text-muted-foreground">{x.reason}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="font-bold">What the desk does</p>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-muted-foreground">Extra spread</dt><dd className="font-semibold tabular-nums">{sel.v.extraBps > 0 ? `+${(sel.v.extraBps / 100).toFixed(2)}%` : "none"}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Trading</dt><dd className="font-semibold">{sel.v.pause ? "Paused" : "On"}</dd></div>
              {sel.hold && <div className="flex justify-between"><dt className="text-muted-foreground">Buyers hold / limit</dt><dd className="font-semibold tabular-nums">{money(sel.hold.heldUsd ?? 0, 0)} / {money(sel.hold.capUsd ?? sel.hold.targetUsd ?? 0, 0)}</dd></div>}
              <div className="flex justify-between"><dt className="text-muted-foreground">Plan</dt><dd className={cn("font-semibold", sel.stance ? STANCE[sel.stance.stance].c : "")}>{sel.stance ? (sel.stance.pct !== undefined ? `${pctText(sel.stance.pct)}% of the vault` : STANCE[sel.stance.stance].label) : "—"}</dd></div>
            </dl>
            {sel.stance?.reason && <p className="mt-3 text-sm text-muted-foreground">{sel.stance.reason}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- The log: everything, newest first ---------------- */

type Kind = "trade" | "ai" | "desk" | "pay";
interface Item { id: string; at: string; kind: Kind; title: ReactNode; sub?: ReactNode; right?: ReactNode; href?: string; onClick?: () => void }
const KIND: Record<Kind, { l: string; dot: string }> = {
  trade: { l: "Trades", dot: "bg-up" },
  ai: { l: "AI", dot: "bg-night" },
  desk: { l: "Desk", dot: "bg-warn" },
  pay: { l: "Payments", dot: "bg-muted-foreground" },
};

const NONE: string[] = [];
const pctText = (p: number) => String(Math.round(p * 100) / 100);

function Feed({ fills, network, bots, onOpenFill }: { fills: Fill[]; network: string; bots: string[]; onOpenFill: (f: Fill) => void }) {
  const risk = useLive(api.riskEvents, 30_000).data;
  const agent = useLive(api.agent, 60_000).data;
  const analyst = useLive(api.analyst, 60_000).data;
  const x402 = useLive(api.x402, 60_000).data;
  const [kind, setKind] = useState<Kind | "all">("all");
  const [shown, setShown] = useState(8);

  const items = useMemo(() => {
    const out: Item[] = [];
    for (const f of fills) {
      out.push({
        id: `f${f.txId}`, at: fillAt(f), kind: "trade",
        title: <>{f.side === "buy" ? "Buy" : "Sell"} m{f.symbol}</>,
        sub: botName(f.taker, bots) ? `${botName(f.taker, bots)} (bot)` : short(f.taker),
        right: <><span className="block font-semibold tabular-nums">{money(f.notionalUsd)}</span><span className="block text-xs text-up tabular-nums">+{money(fillEdge(f))} kept</span></>,
        onClick: () => onOpenFill(f),
      });
    }
    for (const x of agent?.executions ?? []) {
      out.push({ id: `x${x.txId}`, at: x.at, kind: "desk", title: <>{x.side === "redeem" ? "Sold" : "Bought"} m{x.symbol} with the issuer</>, sub: "Following the holding plan", right: <span className="font-semibold tabular-nums">{money(x.usd)}</span>, href: x.txUrl });
    }
    for (const s of agent?.stances ?? []) {
      if (s.at && (s.pct !== undefined ? s.pct !== s.previousPct : s.stance !== s.previous)) out.push({ id: `s${s.symbol}${s.at}`, at: s.at, kind: "ai", title: s.pct !== undefined ? <>Target for m{s.symbol}: <span className={STANCE[s.stance].c}>{pctText(s.pct)}% of the vault</span>{s.previousPct !== undefined && <span className="text-muted-foreground"> (was {pctText(s.previousPct)}%)</span>}</> : <>Plan for m{s.symbol}: <span className={STANCE[s.stance].c}>{STANCE[s.stance].label.toLowerCase()}</span></>, sub: s.reason });
    }
    for (const v of analyst?.views ?? []) {
      if (v.at && v.live && v.risk !== "none") out.push({ id: `v${v.symbol}${v.at}`, at: v.at, kind: "ai", title: <>m{v.symbol} risk: <span className={RISK[v.risk].c}>{RISK[v.risk].word.toLowerCase()}</span></>, sub: v.of ? `${v.votes?.filter((x) => x.risk !== "none").length ?? 0} of ${v.of} models flagged it` : v.reason });
    }
    // Pauses and news-driven price changes, one per stock per day; the nightly widening isn't news.
    const seen = new Set<string>();
    for (const e of risk ?? []) {
      if (e.kind === "error") continue;
      if (e.kind === "rebalance") {
        out.push({ id: `r${e.at}${e.symbol}`, at: e.at, kind: "desk", title: <>Restocked m{e.symbol}</>, sub: `${e.side} ${e.tokens?.toFixed(4)} through the issuer`, right: e.cashUsd != null ? <span className="font-semibold tabular-nums">{money(e.cashUsd)}</span> : undefined, href: e.txId ? txLink(network, e.txId) : undefined });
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
      out.push({ id: `p${s.txId}`, at: s.at, kind: "pay", title: <>Agent bought the m{s.resource.split("/").pop()} risk signal</>, sub: short(s.payer), right: <span className="font-semibold text-up tabular-nums">+${usdcOf(s.units).toFixed(2)} USDC</span>, href: txLink(network, s.txId) });
    }
    const buys = (x402?.spending.recent ?? []).filter((r) => r.ok);
    if (buys.length) out.push({ id: "pbuys", at: buys[0].at, kind: "pay", title: <>Bought price data {buys.length} times</>, sub: "From a price service, over x402", right: <span className="font-semibold tabular-nums">−${buys.reduce((s, r) => s + usdcOf(r.units), 0).toFixed(2)} USDC</span> });
    return out.filter((i) => i.at).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }, [fills, bots, agent, analyst, risk, x402, network, onOpenFill]);

  const counts = items.reduce((m, i) => ({ ...m, [i.kind]: (m[i.kind] ?? 0) + 1 }), {} as Record<Kind, number>);
  const list = items.filter((i) => kind === "all" || i.kind === kind);
  return (
    <div>
      <Chips label="Show" active={kind} onPick={(k) => { setKind(k); setShown(8); }} options={[{ v: "all" as const, l: `All ${items.length}` }, ...(Object.keys(KIND) as Kind[]).map((k) => ({ v: k, l: `${KIND[k].l} ${counts[k] ?? 0}` }))]} />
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

/* ---------------- The page ---------------- */

type More = "log" | "report" | "onchain";

export function Activity({ pnl, net, network, onOpenFill }: { pnl: PnlSummary | null; net: NetworkInfo | null; network: string; onOpenFill: (f: Fill) => void }) {
  const [metric, setMetric] = useState<Metric>("volume");
  const [more, setMore] = useState<More>("log");
  const fills = pnl?.fills ?? [];
  const volume = fills.reduce((s, f) => s + f.notionalUsd, 0);
  const days = useMemo(() => byDay(fills, pnl?.since), [fills, pnl?.since]);
  const fmt = metric === "trades" ? (v: number) => `${v} trade${v === 1 ? "" : "s"}` : (v: number) => money(v, metric === "volume" ? 0 : 2);
  return (
    <div style={moveStyle(true)} className="max-w-5xl">
      <SceneCard scene={LOG_SCENE} sizes="(min-width: 1024px) 1024px, 100vw" className="min-h-[340px] sm:h-[380px]">
        <p className="glass rise w-fit max-w-full rounded-[14px] px-3 py-1.5 text-[13px] font-medium">Every trade and every AI call, newest first</p>
        <div>
          <h1 className="hero-title rise text-[44px] leading-none font-medium tracking-[-0.02em] text-white sm:text-[56px]" style={{ ["--i" as string]: 1 }}>Activity</h1>
          <dl className="glass rise mt-4 grid grid-cols-2 gap-x-6 gap-y-3 rounded-[18px] px-5 py-4 sm:max-w-[640px] sm:grid-cols-4" style={{ ["--i" as string]: 2 }}>
            {[
              { k: "Trades", v: pnl ? fills.length : "—" },
              { k: "Volume", v: pnl ? money(volume, 0) : "—" },
              { k: "Vault kept", v: pnl ? <span className="text-up">{money(pnl.spreadEarnedUsd)}</span> : "—" },
              { k: "Signals sold", v: pnl ? pnl.serviceSales : "—" },
            ].map((x) => (
              <div key={x.k}><dt className="text-[13px] opacity-70">{x.k}</dt><dd className="text-[22px] leading-tight font-semibold tracking-tight tabular-nums">{x.v}</dd></div>
            ))}
          </dl>
        </div>
      </SceneCard>

      <Section title="Trading" right={<Toggle label="Charts show" value={metric} onChange={setMetric} options={[{ v: "volume", l: "Volume" }, { v: "kept", l: "Kept" }, { v: "trades", l: "Trades" }]} />}>
        {pnl ? (
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <Bars key={metric} data={days.map((d) => ({ key: d.key, label: d.label, value: d[metric], tip: <>{d.label}: {d.trades} trade{d.trades === 1 ? "" : "s"}, {money(d.volume, 0)} traded, {money(d.kept)} kept</> }))} height={150} format={fmt} label={`${metric} by day`} totalTip={`in ${days.length} days; point at a day for its share`} />
            <div className="lg:pt-[52px]"><ByStock fills={fills} metric={metric} fmt={fmt} /></div>
          </div>
        ) : <RowsSkeleton rows={5} />}
      </Section>

      <Section title="When the desk works" right={<span className="text-sm text-muted-foreground">Last 24 hours</span>}><AgentClock fills={fills} /></Section>

      <Section title="The AI, stock by stock"><AiGrid /></Section>

      <Section title={<Toggle label="Show" value={more} onChange={setMore} options={[{ v: "log", l: "Latest" }, { v: "report", l: "Report card" }, { v: "onchain", l: "On-chain prices" }]} />} right={more === "onchain" && net?.vault ? <ExtLink href={`${addressLink(network, net.vault)}#events`}>Decision log</ExtLink> : undefined}>
        {more === "log" ? <Feed fills={fills} network={network} bots={net?.bots ?? NONE} onOpenFill={onOpenFill} /> : more === "report" ? <ReportCardSection network={network} /> : <OnchainPrices network={network} />}
      </Section>
    </div>
  );
}
