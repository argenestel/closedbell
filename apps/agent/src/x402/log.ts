/**
 * Persisted x402 activity: sales (other agents paying the desk) and spends (the desk paying for
 * data). Survives restarts so the daily spending cap can't be reset by restarting the process.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { env } from "../config.js";

export interface Sale { at: string; payer: string; tinybars: string; txId: string; resource: string }
export interface Spend { at: string; url: string; tinybars: string; txId: string | null; ok: boolean; reason?: string }
interface Log { sales: Sale[]; spends: Spend[] }

const KEEP = 500;
const path = resolve(import.meta.dirname, `../../data/x402-${env.HEDERA_NETWORK}.json`);
let log: Log | null = null;

function load(): Log {
  if (log) return log;
  try {
    log = JSON.parse(readFileSync(path, "utf8")) as Log;
  } catch {
    log = { sales: [], spends: [] };
  }
  return log;
}

function save() {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(load()));
  renameSync(`${path}.tmp`, path);
}

export function addSale(s: Sale) {
  const l = load();
  if (l.sales.some((x) => x.txId === s.txId)) return;
  l.sales.push(s);
  if (l.sales.length > KEEP) l.sales.splice(0, l.sales.length - KEEP);
  save();
}

export function addSpend(s: Spend) {
  const l = load();
  l.spends.push(s);
  if (l.spends.length > KEEP) l.spends.splice(0, l.spends.length - KEEP);
  save();
}

export const recentSales = () => load().sales.slice(-20).reverse();
export const recentSpends = () => load().spends.slice(-20).reverse();
const today = () => new Date().toISOString().slice(0, 10);
export const spentToday = () =>
  load().spends.filter((s) => s.ok && s.at.startsWith(today())).reduce((a, s) => a + BigInt(s.tinybars), 0n);
