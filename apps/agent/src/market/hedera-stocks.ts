/**
 * The real Robinhood stock tokens on Hedera mainnet (issued through SODAX), read from the mainnet
 * mirror node: how many exist, how many accounts hold them, and what the only DEX pool for any of
 * them (SaucerSwap V1 HBAR/NVDA) actually holds. Read-only; this is the market ClosedBell is built for.
 */
const MAINNET = "https://mainnet.mirrornode.hedera.com/api/v1";
const TOKENS = [
  { symbol: "NVDA", id: "0.0.10839711" },
  { symbol: "AAPL", id: "0.0.10840033" },
  { symbol: "TSLA", id: "0.0.10840034" },
  { symbol: "SPY", id: "0.0.10840039" },
];
const POOL = { id: "0.0.10908275", stock: "0.0.10839711", whbar: "0.0.1456986" };

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${MAINNET}${path}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`mainnet mirror ${res.status} for ${path}`);
  return res.json() as Promise<T>;
}

export async function hederaStocks(prices: Record<string, number>, hbarUsd: number | null) {
  const tokens = await Promise.all(TOKENS.map(async (t) => {
    const info = await get<{ total_supply: string; decimals: string; name: string }>(`/tokens/${t.id}`);
    const holders = await get<{ balances: unknown[] }>(`/tokens/${t.id}/balances?account.balance=gt:0&limit=100`);
    const supply = Number(info.total_supply) / 10 ** Number(info.decimals);
    return { symbol: t.symbol, id: t.id, name: info.name, supply, holders: holders.balances.length, valueUsd: prices[t.symbol] ? supply * prices[t.symbol]! : null, decimals: Number(info.decimals) };
  }));
  const acct = await get<{ balance: { balance: number; tokens: { token_id: string; balance: number }[] } }>(`/accounts/${POOL.id}?transactions=false`);
  const nvdaDec = tokens.find((t) => t.id === POOL.stock)?.decimals ?? 8;
  const whbar = (acct.balance.tokens.find((t) => t.token_id === POOL.whbar)?.balance ?? 0) / 1e8;
  const stock = (acct.balance.tokens.find((t) => t.token_id === POOL.stock)?.balance ?? 0) / 10 ** nvdaDec;
  const stockUsd = prices.NVDA ? stock * prices.NVDA : null;
  const hbarSide = hbarUsd != null ? whbar * hbarUsd : null;
  // The pool's own NVDA price, in dollars: HBAR per NVDA times the HBAR price.
  const poolPriceUsd = stock > 0 && hbarUsd != null ? (whbar / stock) * hbarUsd : null;
  return {
    at: new Date().toISOString(),
    tokens: tokens.map(({ decimals: _d, ...t }) => t),
    pool: {
      id: POOL.id, pair: "HBAR/NVDA", venue: "SaucerSwap V1",
      hbar: whbar, nvda: stock,
      liquidityUsd: stockUsd != null && hbarSide != null ? stockUsd + hbarSide : null,
      priceUsd: poolPriceUsd,
      offFairPct: poolPriceUsd != null && prices.NVDA ? (poolPriceUsd / prices.NVDA - 1) * 100 : null,
    },
  };
}
