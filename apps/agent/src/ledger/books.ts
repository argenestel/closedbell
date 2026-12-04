/**
 * Two books, never mixed:
 *  - operating: real money in (fees from non-builder counterparties) and out (data, inference, tx, hosting)
 *  - strategy:  simulated P&L of fills on mock stock tokens — labelled, never counted as revenue
 * Founder top-ups are recorded as capital, not revenue.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type OperatingKind = "fee_revenue" | "refund" | "data_cost" | "inference_cost" | "network_fee" | "hosting_cost" | "capital_in";

export interface OperatingEntry {
  id: string;
  at: string;
  kind: OperatingKind;
  hbar: number; // positive = in, negative = out
  usd: number | null;
  counterparty: string;
  memo: string;
  txId?: string;
  hcsSeq?: number | null;
}

export interface StrategyEntry {
  id: string;
  at: string;
  mandateId: string;
  symbol: string;
  side: "buy" | "sell";
  tokens: number;
  avgPriceUsd: number;
  fairValueUsd: number;
  network: "testnet" | "mainnet";
  txId?: string;
}

interface Books {
  operating: OperatingEntry[];
  strategy: StrategyEntry[];
}

const file = resolve(import.meta.dirname, "../../data/books.json");

function load(): Books {
  if (!existsSync(file)) return { operating: [], strategy: [] };
  return JSON.parse(readFileSync(file, "utf8")) as Books;
}

function save(b: Books) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(b, null, 2));
}

const id = () => `e_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function recordOperating(e: Omit<OperatingEntry, "id" | "at"> & { at?: string }): OperatingEntry {
  const b = load();
  const entry = { id: id(), at: e.at ?? new Date().toISOString(), ...e };
  b.operating.push(entry);
  save(b);
  return entry;
}

export function recordStrategy(e: Omit<StrategyEntry, "id" | "at"> & { at?: string }): StrategyEntry {
  const b = load();
  const entry = { id: id(), at: e.at ?? new Date().toISOString(), ...e };
  b.strategy.push(entry);
  save(b);
  return entry;
}

export function summary() {
  const b = load();
  const sum = (k: OperatingKind[]) => b.operating.filter((e) => k.includes(e.kind)).reduce((a, e) => a + e.hbar, 0);
  const revenue = sum(["fee_revenue"]) + sum(["refund"]);
  const costs = sum(["data_cost", "inference_cost", "network_fee", "hosting_cost"]);
  const payers = new Set(b.operating.filter((e) => e.kind === "fee_revenue").map((e) => e.counterparty));
  const strategyPnlUsd = b.strategy.reduce(
    (a, s) => a + (s.side === "buy" ? s.fairValueUsd - s.avgPriceUsd : s.avgPriceUsd - s.fairValueUsd) * s.tokens,
    0,
  );
  return {
    operating: {
      revenueHbar: revenue,
      costsHbar: costs,
      profitHbar: revenue + costs,
      capitalInHbar: sum(["capital_in"]),
      independentPayers: payers.size,
      entries: b.operating.slice(-100).reverse(),
    },
    strategy: { simulated: true, pnlUsd: strategyPnlUsd, fills: b.strategy.slice(-100).reverse() },
  };
}

/** True if a payment transaction was already credited (survives restarts, unlike memory). */
export function hasTx(canonicalTxId: string): boolean {
  return load().operating.some((e) => e.txId === canonicalTxId);
}
