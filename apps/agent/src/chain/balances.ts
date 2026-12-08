/**
 * On-chain balances on Base, mapped onto OffStock's tokens.
 * Shared by the dealer, the vault (NAV) and the risk loop. For the vault, stock and cash held for open orders
 * are left out: they belong to the people who placed them.
 *
 * Stock tokens are created by the vault when someone buys and handed back when they sell, so for the vault
 * `outstanding` is what everyone else holds (total supply less what the vault holds outside open orders): the
 * vault owes each of those tokens at the stock's price.
 */
import { networkConfig } from "../config.js";
import { desk, provider, token } from "../base/chain.js";

export interface AccountBalances {
  account: string;
  eth: number;
  usd: number; // cbUSD in whole units
  lpShares: number; // cbLP in whole units
  stocks: Record<string, number>; // symbol → whole tokens
  /** Vault only: tokens of each stock held by everyone else, which the vault owes at the stock's price. */
  outstanding?: Record<string, number>;
  fetchedAt: string;
}

const cache = new Map<string, { at: number; v: AccountBalances }>();
const TTL_MS = 4_000;

export async function balancesOf(account: string, { fresh = false } = {}): Promise<AccountBalances> {
  const hit = cache.get(account);
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.v;
  const cfg = networkConfig();
  if (!cfg) throw new Error("network config missing: run scripts/base-deploy.ts");
  const isVault = account.toLowerCase() === cfg.vault.toLowerCase();
  const d = desk(provider);
  const held = async (address: string) => (isVault ? ((await d.available(address)) as bigint) : ((await token(address).balanceOf(account)) as bigint));

  const stockEntries = Object.entries(cfg.tokens.stocks);
  const [eth, usd, lp, stockUnits, supplies] = await Promise.all([
    provider.getBalance(account),
    held(cfg.tokens.usd.id),
    token(cfg.tokens.lp.id).balanceOf(account) as Promise<bigint>,
    Promise.all(stockEntries.map(([, t]) => held(t.id))),
    isVault ? Promise.all(stockEntries.map(([, t]) => token(t.id).totalSupply() as Promise<bigint>)) : Promise.resolve(null),
  ]);
  const whole = (units: bigint, decimals: number) => Number(units) / 10 ** decimals;
  const stocks: Record<string, number> = {};
  stockEntries.forEach(([sym, t], i) => (stocks[sym] = whole(stockUnits[i]!, t.decimals)));
  const outstanding = supplies
    ? Object.fromEntries(stockEntries.map(([sym, t], i) => [sym, whole(supplies[i]! - stockUnits[i]!, t.decimals)]))
    : undefined;

  const v: AccountBalances = {
    account,
    eth: Number(eth) / 1e18,
    usd: whole(usd, cfg.tokens.usd.decimals),
    lpShares: whole(lp, cfg.tokens.lp.decimals),
    stocks,
    ...(outstanding ? { outstanding } : {}),
    fetchedAt: new Date().toISOString(),
  };
  cache.set(account, { at: Date.now(), v });
  return v;
}

export function invalidateBalances(account?: string) {
  if (account) cache.delete(account);
  else cache.clear();
}
