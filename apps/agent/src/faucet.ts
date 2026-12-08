/**
 * Testnet faucet: mints test cbUSD so new users and agents can trade. One drip per address per 24h,
 * persisted. Base Sepolia only. Trading needs no ETH: the desk sends every transaction.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { env, networkConfig } from "./config.js";
import { invalidateBalances } from "./chain/balances.js";
import { normalize, operator, send, token, txUrl } from "./base/chain.js";

const DRIP_USD = 1_000;
const WINDOW_MS = 24 * 3_600_000;
const file = resolve(import.meta.dirname, `../data/faucet-${env.NETWORK}.json`);

function load(): Record<string, number> {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, number>) : {};
}
function save(d: Record<string, number>) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(d, null, 2));
}

export async function drip(address: string): Promise<{ ok: true; usd: number; txId: string; txUrl: string } | { ok: false; reason: string }> {
  if (env.NETWORK !== "base-sepolia") return { ok: false, reason: "the faucet only runs on Base Sepolia" };
  const account = normalize(address);
  if (!account) return { ok: false, reason: "enter an address like 0x1234…" };
  const cfg = networkConfig();
  const w = operator();
  if (!cfg || !w) return { ok: false, reason: "faucet is not configured" };
  if ([cfg.vault, cfg.operator].some((a) => a.toLowerCase() === account.toLowerCase())) return { ok: false, reason: "that is one of the desk's own addresses" };

  const log = load();
  const key = account.toLowerCase();
  const last = log[key] ?? 0;
  if (Date.now() - last < WINDOW_MS) {
    const hours = Math.ceil((WINDOW_MS - (Date.now() - last)) / 3_600_000);
    return { ok: false, reason: `already sent test funds to this address; try again in about ${hours}h` };
  }
  log[key] = Date.now();
  save(log);
  try {
    const units = BigInt(DRIP_USD) * 10n ** BigInt(cfg.tokens.usd.decimals);
    const sent = await send(`faucet ${account}`, (o) => token(cfg.tokens.usd.id, w).mint(account, units, o));
    invalidateBalances(account);
    return { ok: true, usd: DRIP_USD, txId: sent.hash, txUrl: txUrl(sent.hash) };
  } catch (e) {
    delete log[key];
    save(log);
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}
