/**
 * On-chain balances via the mirror node, mapped onto ClosedBell's tokens.
 * Shared by the dealer (inventory), the vault (NAV) and the risk loop.
 */
import { env, networkConfig } from "../config.js";
import { MIRROR } from "../hedera/client.js";

export interface AccountBalances {
  account: string;
  hbar: number;
  usd: number; // cbUSD in whole units
  lpShares: number; // cbLP in whole units
  stocks: Record<string, number>; // symbol → whole tokens
  fetchedAt: string;
}

const cache = new Map<string, { at: number; v: AccountBalances }>();
const TTL_MS = 4_000;

export async function balancesOf(account: string, { fresh = false } = {}): Promise<AccountBalances> {
  const hit = cache.get(account);
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.v;
  const cfg = networkConfig();
  if (!cfg) throw new Error("network config missing: run pnpm setup:testnet");

  const res = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/accounts/${account}?limit=100`);
  if (!res.ok) throw new Error(`mirror node ${res.status} for ${account}`);
  const a = (await res.json()) as { balance: { balance: number; tokens: { token_id: string; balance: number }[] } };
  const byId = new Map(a.balance.tokens.map((t) => [t.token_id, t.balance]));

  // The account endpoint lists at most 100 tokens; fetch any missing ones explicitly.
  const want = [cfg.tokens.usd.id, cfg.tokens.lp.id, ...Object.values(cfg.tokens.stocks).map((s) => s.id)];
  for (const id of want.filter((id) => !byId.has(id))) {
    const r = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/accounts/${account}/tokens?token.id=${id}`);
    if (r.ok) {
      const j = (await r.json()) as { tokens: { token_id: string; balance: number }[] };
      if (j.tokens[0]) byId.set(id, j.tokens[0].balance);
    }
  }

  const whole = (id: string, decimals: number) => (byId.get(id) ?? 0) / 10 ** decimals;
  const stocks: Record<string, number> = {};
  for (const [sym, t] of Object.entries(cfg.tokens.stocks)) stocks[sym] = whole(t.id, t.decimals);

  const v: AccountBalances = {
    account,
    hbar: a.balance.balance / 1e8,
    usd: whole(cfg.tokens.usd.id, cfg.tokens.usd.decimals),
    lpShares: whole(cfg.tokens.lp.id, cfg.tokens.lp.decimals),
    stocks,
    fetchedAt: new Date().toISOString(),
  };
  cache.set(account, { at: Date.now(), v });
  return v;
}

export function invalidateBalances(account?: string) {
  if (account) cache.delete(account);
  else cache.clear();
}
