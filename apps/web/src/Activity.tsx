import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { api, type NetworkInfo, type PnlSummary, type RiskEvent } from "./api";
import { fillEdge, type Fill } from "./fills";
import { localDateTime } from "./format";
import { Empty, ExtLink, money, moveStyle, RowsSkeleton, short, Stats, TextTabs } from "./kit";
import { NAMES } from "./names";
import { useLive } from "./useLive";

const time = (f: Fill) => f.at ?? f.consensusAt ?? "";
const hbarOf = (t: string | number) => Number(t) / 1e8;
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
function dayLabel(iso: string) {
  const d = new Date(iso), now = new Date();
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, now)) return "Today";
  if (same(d, new Date(now.getTime() - 86_400_000))) return "Yesterday";
  return d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}
const plain = (r: string) => (/fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|network/i.test(r) ? "Couldn't reach a price or Hedera service, retried at the next check" : `${r.charAt(0).toUpperCase()}${r.slice(1)}`);

function Trades({ fills, onOpen }: { fills: Fill[]; onOpen: (f: Fill) => void }) {
  const [stock, setStock] = useState("all");
  const shown = fills.filter((f) => stock === "all" || f.symbol === stock);
  const groups = useMemo(() => {
    const out: { day: string; rows: Fill[] }[] = [];
    for (const f of shown) {
      const day = dayLabel(time(f));
      const g = out[out.length - 1];
      if (g?.day === day) g.rows.push(f); else out.push({ day, rows: [f] });
    }
    return out;
  }, [shown]);
  return (
    <div>
      <div className="flex justify-end pt-4">
        <select value={stock} onChange={(e) => setStock(e.target.value)} className="rounded-lg bg-secondary px-3 py-1.5 text-sm font-semibold" aria-label="Stock">
          <option value="all">All stocks</option>
          {Object.keys(NAMES).map((s) => <option key={s} value={s}>m{s}</option>)}
        </select>
      </div>
      {groups.length === 0 ? <Empty>No trades yet.</Empty> : groups.map((g) => (
        <div key={g.day} className="mt-4">
          <p className="border-b pb-2 text-sm font-bold text-muted-foreground">{g.day}</p>
          <ul className="divide-y">
            {g.rows.map((f) => (
              <li key={f.txId}>
                <button onClick={() => onOpen(f)} className="flex w-full items-center justify-between gap-4 py-3.5 text-left hover:opacity-80">
                  <span>
                    <span className="block font-semibold">m{f.symbol} market {f.side === "buy" ? "buy" : "sell"}</span>
                    <span className="block text-sm text-muted-foreground">{short(f.taker)}, {clock(time(f))}</span>
                  </span>
                  <span className="text-right">
                    <span className="block font-semibold tabular-nums">${f.notionalUsd.toFixed(2)}</span>
                    <span className="block text-sm text-up tabular-nums">vault kept {money(fillEdge(f))}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

type RiskRow = RiskEvent & { symbols: string[]; count: number };
function Decisions({ hcsTopic, network }: { hcsTopic?: string; network: string }) {
  const risk = useLive(api.riskEvents, 15_000);
  const a = useLive(api.analyst, 60_000).data;
  const rows = useMemo(() => {
    const out: RiskRow[] = [];
    for (const e of risk.data ?? []) {
      const prev = out[out.length - 1];
      if (prev && e.kind === "state" && prev.kind === "state" && prev.at === e.at && prev.mode === e.mode && prev.reason === e.reason) prev.symbols.push(e.symbol ?? "desk");
      else if (prev && e.kind === "error" && prev.kind === "error" && prev.reason === e.reason && prev.symbol === e.symbol) prev.count++;
      else out.push({ ...e, symbols: [e.symbol ?? "desk"], count: 1 });
    }
    return out.slice(0, 20);
  }, [risk.data]);
  const what = (e: RiskRow) =>
    e.kind === "error" ? { t: "Retried", c: "text-down" }
    : e.kind === "rebalance" ? { t: "Restocked", c: "text-night" }
    : e.mode === "paused" ? { t: "Paused", c: "text-warn" }
    : e.mode === "widened" ? { t: "Wider quotes", c: "text-night" }
    : { t: "Quoting", c: "text-up" };
  return (
    <div className="pt-2">
      {a?.configured && (
        <p className="border-b py-3.5 text-sm text-muted-foreground">
          AI analyst ({a.model}): {a.views.some((v) => v.live && (v.extraBps > 0 || v.pause)) ? a.views.filter((v) => v.live && (v.extraBps > 0 || v.pause)).map((v) => `m${v.symbol} ${v.reason}`).join("; ") : "no unusual event risk right now."}
        </p>
      )}
      {!risk.data ? <RowsSkeleton /> : rows.length === 0 ? <Empty>No decisions yet.</Empty> : (
        <ul className="divide-y">
          {rows.map((e, i) => {
            const w = what(e);
            return (
              <li key={`${e.at}${i}`} className="flex items-start justify-between gap-6 py-3.5">
                <span>
                  <span className="block font-semibold">{e.kind === "error" ? plain(e.reason ?? "") : e.kind === "rebalance" ? `${e.side} ${e.tokens?.toFixed(4)} tokens for $${e.cashUsd?.toFixed(2)} through the issuer` : plain(e.reason ?? "")}</span>
                  <span className="block text-sm text-muted-foreground">{e.symbols.length > 3 ? `${e.symbols.length} stocks` : e.symbols.map((s) => (s === "desk" ? "Desk" : `m${s}`)).join(", ")}, {localDateTime(e.at)}{e.count > 1 ? `, ${e.count} times` : ""}</span>
                </span>
                <span className={cn("shrink-0 text-sm font-bold", w.c)}>{w.t}</span>
              </li>
            );
          })}
        </ul>
      )}
      {hcsTopic && <p className="pt-4 text-sm text-muted-foreground">Every decision is published to Hedera Consensus Service, <ExtLink href={`https://hashscan.io/${network}/topic/${hcsTopic}`}>topic {hcsTopic}</ExtLink>.</p>}
    </div>
  );
}

function Payments({ network }: { network: string }) {
  const x = useLive(api.x402, 30_000);
  const rows = useMemo(() => {
    if (!x.data) return [];
    const all = [
      ...x.data.sales.map((s) => ({ at: s.at, txId: s.txId as string | null, sale: true, title: `Sold a ${s.resource.split("/").pop()} risk signal`, who: `to ${short(s.payer)}`, hbar: hbarOf(s.tinybars) })),
      ...x.data.spending.recent.filter((r) => r.ok).map((r) => ({ at: r.at, txId: r.txId, sale: false, title: `Bought the ${new URL(r.url).pathname.split("/").pop()} price`, who: "from a price oracle", hbar: hbarOf(r.tinybars) })),
    ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const out: ((typeof all)[number] & { count: number })[] = [];
    for (const r of all) {
      const prev = out[out.length - 1];
      if (prev && !r.sale && !prev.sale && prev.title === r.title) { prev.count++; prev.hbar += r.hbar; } else out.push({ ...r, count: 1 });
    }
    return out.slice(0, 12);
  }, [x.data]);
  return (
    <div className="pt-2">
      <p className="border-b py-3.5 text-sm text-muted-foreground">Other agents pay the desk per call for its after-hours risk signal, and the desk pays for its own price data, over x402.</p>
      {!x.data ? <RowsSkeleton /> : rows.length === 0 ? <Empty>No payments yet.</Empty> : (
        <ul className="divide-y">
          {rows.map((r) => (
            <li key={`${r.sale}${r.txId ?? r.at}`} className="flex items-center justify-between gap-6 py-3.5">
              <span>
                <span className="block font-semibold">{r.title}{r.count > 1 ? `, ${r.count} times` : ""}</span>
                <span className="block text-sm text-muted-foreground">{r.who}, {localDateTime(r.at)}</span>
              </span>
              <span className={cn("shrink-0 font-semibold tabular-nums", r.sale ? "text-up" : "text-muted-foreground")}>
                {r.txId ? <a className="hover:underline" href={`https://hashscan.io/${network}/transaction/${r.txId.replace("@", "-").replace(/\.(?=\d+$)/, "-")}`} target="_blank" rel="noreferrer">{r.sale ? "+" : "−"}{Number(r.hbar.toFixed(4))} HBAR</a> : `${r.sale ? "+" : "−"}${Number(r.hbar.toFixed(4))} HBAR`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Activity({ pnl, net, network, onOpenFill }: { pnl: PnlSummary | null; net: NetworkInfo | null; network: string; onOpenFill: (f: Fill) => void }) {
  const [tab, setTab] = useState<"trades" | "decisions" | "payments">("trades");
  const fills = pnl?.fills ?? [];
  const volume = fills.reduce((s, f) => s + f.notionalUsd, 0);
  return (
    <div style={moveStyle(true)} className="max-w-3xl">
      <h1 className="text-[32px] font-bold tracking-tight">Activity</h1>
      <div className="mt-4">
        <Stats cols={4} items={[
          { k: "Trades", v: pnl ? fills.length : "—" },
          { k: "Volume", v: pnl ? money(volume, 0) : "—" },
          { k: "Vault earned", v: pnl ? <span className="text-up">{money(pnl.spreadEarnedUsd)}</span> : "—" },
          { k: "Signals sold", v: pnl ? pnl.serviceSales : "—" },
        ]} />
      </div>
      <div className="mt-8 border-b">
        <TextTabs label="Activity" value={tab} onChange={setTab} options={[{ v: "trades", l: "Trades" }, { v: "decisions", l: "Desk decisions" }, { v: "payments", l: "Agent payments" }]} />
      </div>
      {tab === "trades" && (pnl ? <Trades fills={fills} onOpen={onOpenFill} /> : <RowsSkeleton rows={6} />)}
      {tab === "decisions" && <Decisions hcsTopic={net?.hcsTopic} network={network} />}
      {tab === "payments" && <Payments network={network} />}
    </div>
  );
}
