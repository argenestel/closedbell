/**
 * What an LP earns, from the desk's own books:
 *   fee yield   = (spread captured + paid-signal revenue − running costs) / book value, annualised
 *   share price = NAV per cbLP share over time (fees plus the mark-to-market of the stocks the vault holds)
 * Share-price history is stored every 30 minutes; the period before the file existed is rebuilt from the
 * hourly revenue/cost ledger on HCS (valid only while no deposits or withdrawals happened, which is checked).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { networkConfig } from "../config.js";
import { pnlSummary } from "../dealer/pnl.js";
import { readTopic } from "../hedera/hcs.js";
import { vaultSummary } from "./nav.js";

export interface NavPoint { at: string; navPerShare: number; bookValueUsd: number }

const file = resolve(import.meta.dirname, "../../data/nav-history.json");
const KEEP = 5_000;
const DAY = 86_400_000;

function readHistory(): NavPoint[] {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as NavPoint[]) : [];
}
function writeHistory(h: NavPoint[]) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(h.slice(-KEEP)));
}

/** Rebuilds share price from the HCS ledger: book(t) = launch book + net P&L(t), shares unchanged. */
async function backfill(now: { navPerShare: number; bookValueUsd: number; shares: number }): Promise<NavPoint[]> {
  const cfg = networkConfig();
  const pnl = pnlSummary();
  if (!cfg?.ledgerTopic || pnl.flowsUsd !== 0 || !(now.shares > 0)) return [];
  const launchBook = now.bookValueUsd - pnl.netPnlUsd;
  const rows = await readTopic(cfg.ledgerTopic, 100);
  const points: NavPoint[] = [{ at: pnl.since, navPerShare: launchBook / now.shares, bookValueUsd: launchBook }];
  for (const r of rows.reverse()) {
    const m = r.message as { kind?: string; to?: string; total?: { netPnlUsd?: number } };
    if (m?.kind !== "ledger" || !m.to || typeof m.total?.netPnlUsd !== "number") continue;
    const book = launchBook + m.total.netPnlUsd;
    points.push({ at: m.to, navPerShare: book / now.shares, bookValueUsd: book });
  }
  return points;
}

export async function recordNavPoint(): Promise<NavPoint[]> {
  const v = await vaultSummary();
  let h = readHistory();
  if (!h.length) h = await backfill({ navPerShare: v.navPerShare, bookValueUsd: v.bookValueUsd, shares: v.sharesOutstanding });
  h.push({ at: v.at, navPerShare: v.navPerShare, bookValueUsd: v.bookValueUsd });
  writeHistory(h);
  return h;
}

export function startNavHistory(everyMs = 30 * 60_000) {
  const tick = () => void recordNavPoint().catch((e) => console.error("nav history:", e instanceof Error ? e.message : e));
  setTimeout(tick, 20_000);
  setInterval(tick, everyMs);
}

const r = (x: number, dp = 6) => Math.round(x * 10 ** dp) / 10 ** dp;

export async function vaultEarnings() {
  const [v, pnl] = [await vaultSummary(), pnlSummary()];
  const history = readHistory();
  const now = Date.now();
  const since = Date.parse(pnl.since);
  const days = Math.max((now - since) / DAY, 1 / 24);

  const fees = pnl.spreadEarnedUsd + pnl.serviceRevenueUsd - pnl.costsUsd;
  const book = v.bookValueUsd > 0 ? v.bookValueUsd : NaN;
  const feeApr = fees / book * (365 / days);

  const fills = pnl.fills; // most recent 50
  const windowStart = fills.length >= 50 ? Date.parse(fills[fills.length - 1]!.at) : since;
  const windowDays = Math.max((now - windowStart) / DAY, 1 / 24);
  const volumeUsd = fills.reduce((s, f) => s + f.notionalUsd, 0);
  const spreadUsd = fills.reduce((s, f) => s + f.spreadUsd, 0);

  const first = history[0];
  const weekAgo = [...history].reverse().find((p) => Date.parse(p.at) <= now - 7 * DAY) ?? first;
  const stocksUsd = v.positions.reduce((s, p) => s + p.valueUsd, 0);

  return {
    at: new Date(now).toISOString(),
    since: pnl.since,
    days: r(days, 2),
    navPerShare: v.navPerShare,
    bookValueUsd: v.bookValueUsd,
    sharesOutstanding: v.sharesOutstanding,
    fees: {
      spreadUsd: r(pnl.spreadEarnedUsd),
      serviceUsd: r(pnl.serviceRevenueUsd),
      costsUsd: r(pnl.costsUsd),
      netUsd: r(fees),
      apr: Number.isFinite(feeApr) ? r(feeApr) : null,
    },
    inventoryPnlUsd: r(pnl.inventoryPnlUsd),
    shareReturn: {
      sinceLaunch: first ? r(v.navPerShare / first.navPerShare - 1) : null,
      week: weekAgo ? r(v.navPerShare / weekAgo.navPerShare - 1) : null,
    },
    volume: {
      trades: fills.length,
      usd: r(volumeUsd, 2),
      perDayUsd: r(volumeUsd / windowDays, 2),
      avgSpreadBps: volumeUsd > 0 ? r(spreadUsd / volumeUsd * 10_000, 1) : null,
      windowDays: r(windowDays, 2),
    },
    exposure: { stocksUsd: r(stocksUsd, 2), cashUsd: r(v.cashUsd, 2), stockShare: book > 0 ? r(stocksUsd / book, 4) : null },
    exitFeeBps: v.exitFeeBps,
    minDepositUsd: v.minDepositUsd,
    history: history.map((p) => ({ at: p.at, navPerShare: r(p.navPerShare) })),
  };
}
