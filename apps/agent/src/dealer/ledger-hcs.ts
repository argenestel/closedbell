/**
 * Revenue and cost ledger on HCS. Every hour the desk publishes what it earned (trade spread, x402
 * sales) and spent (Hedera fees, x402 data, inference, issuer fees) since its last entry, with the
 * running totals, to its own ledger topic. Anyone can audit the books from the mirror node.
 *
 * An entry is skipped when nothing but network fees moved, except for one heartbeat per day: the
 * publish fee itself is a cost, so publishing on every fee would never stop.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { env, networkConfig } from "../config.js";
import { publishTo } from "../hedera/hcs.js";
import { pnlSummary, type PnlSummary } from "./pnl.js";

export interface LedgerTotals { spreadUsd: number; x402Usd: number; x402Count: number; hederaUsd: number; dataUsd: number; inferenceUsd: number; issuerFeeUsd: number; netPnlUsd: number; fills: number }
export interface LedgerCursor { at: string; totals: LedgerTotals; sequence?: number | null; txId?: string | null }

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const DAY = 24 * 3_600_000;

export function totalsOf(s: PnlSummary): LedgerTotals {
  return {
    spreadUsd: s.spreadEarnedUsd,
    x402Usd: s.serviceRevenueUsd,
    x402Count: s.serviceSales,
    hederaUsd: s.costsByKind.hedera,
    dataUsd: s.costsByKind.data,
    inferenceUsd: s.costsByKind.inference,
    issuerFeeUsd: s.costsByKind["issuer-fee"],
    netPnlUsd: s.netPnlUsd,
    fills: s.fills.length,
  };
}

/** The entry to publish for the period since `prev`, or null when there is nothing worth a message. */
export function ledgerEntry(prev: LedgerCursor | null, now: LedgerTotals, at: Date, account: string) {
  const p = prev?.totals;
  const d = (k: keyof LedgerTotals) => r6(now[k] - (p?.[k] ?? 0));
  const moved = d("spreadUsd") !== 0 || d("x402Usd") !== 0 || d("dataUsd") !== 0 || d("inferenceUsd") !== 0 || d("issuerFeeUsd") !== 0;
  const heartbeat = !prev || at.getTime() - Date.parse(prev.at) >= DAY;
  if (!moved && !heartbeat) return null;
  const revenue = r6(d("spreadUsd") + d("x402Usd"));
  const costs = r6(d("hederaUsd") + d("dataUsd") + d("inferenceUsd") + d("issuerFeeUsd"));
  return {
    account,
    from: prev?.at ?? null,
    to: at.toISOString(),
    revenue: { spreadUsd: d("spreadUsd"), x402Usd: d("x402Usd"), x402Sales: now.x402Count - (p?.x402Count ?? 0) },
    costs: { hederaUsd: d("hederaUsd"), dataUsd: d("dataUsd"), inferenceUsd: d("inferenceUsd"), issuerFeeUsd: d("issuerFeeUsd") },
    periodNetUsd: r6(revenue - costs),
    total: { revenueUsd: r6(now.spreadUsd + now.x402Usd), costsUsd: r6(now.hederaUsd + now.dataUsd + now.inferenceUsd + now.issuerFeeUsd), netPnlUsd: r6(now.netPnlUsd) },
    note: "net P&L also includes inventory marked to market",
  };
}

const cursorPath = resolve(import.meta.dirname, `../../data/ledger-hcs-${env.HEDERA_NETWORK}.json`);
const readCursor = (): LedgerCursor | null => {
  try {
    return JSON.parse(readFileSync(cursorPath, "utf8")) as LedgerCursor;
  } catch {
    return null;
  }
};
const writeCursor = (c: LedgerCursor) => {
  mkdirSync(dirname(cursorPath), { recursive: true });
  writeFileSync(`${cursorPath}.tmp`, JSON.stringify(c, null, 1));
  renameSync(`${cursorPath}.tmp`, cursorPath);
};

export const lastLedgerEntry = readCursor;

export async function publishLedger(account: string, now = new Date()) {
  const topic = networkConfig()?.ledgerTopic;
  if (!topic) return { published: false, reason: "no ledger topic configured (pnpm setup:identity)" };
  const s = pnlSummary();
  const totals = totalsOf(s);
  const entry = ledgerEntry(readCursor(), totals, now, account);
  if (!entry) return { published: false, reason: "nothing new" };
  const res = await publishTo(topic, "ledger", entry);
  writeCursor({ at: entry.to, totals, sequence: res.sequence, txId: res.txId });
  return { published: true, sequence: res.sequence, txId: res.txId, entry };
}

let started = false;
export function startLedgerLoop(account: string, everyMin = Number(process.env.LEDGER_INTERVAL_MIN ?? 60)) {
  if (started) return;
  started = true;
  const run = () => void publishLedger(account).then((r) => r.published && console.log(`ledger entry #${r.sequence} on HCS`)).catch((e) => console.error(`[ledger] ${e instanceof Error ? e.message : e}`));
  // A restart doesn't publish early: the next entry is due one interval after the last one
  // (at least a minute after start, once fees have been read), then every interval.
  const last = readCursor();
  const due = last ? Date.parse(last.at) + everyMin * 60_000 - Date.now() : 0;
  setTimeout(() => {
    run();
    setInterval(run, everyMin * 60_000).unref();
  }, Math.max(60_000, due)).unref();
}
