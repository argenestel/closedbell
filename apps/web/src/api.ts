export type ClockState = "open" | "closed" | "degraded";

export interface Clock {
  name: "token-transfer" | "dex-execution" | "cash-reference" | "issuer-mint-redeem";
  state: ClockState;
  detail: string;
  nextChange?: string;
}

export interface SessionReport {
  symbol: string;
  at: string;
  clocks: Clock[];
  reference: { price: number; ageSec: number; source: string; previousClose: number | null };
  cashOpen: boolean;
  referenceFresh: boolean;
  halfDay: boolean;
  nextCashChange: { at: string; opens: boolean } | null;
  week: { weekStart: string; weekEnd: string; windows: { start: string; end: string }[] };
  timezone: string;
  error?: string;
}

export interface Pool {
  id: number | string;
  token0: { symbol: string; id?: string; decimals?: number; priceUsd?: number | null };
  token1: { symbol: string; id?: string; decimals?: number; priceUsd?: number | null };
  fee: number;
  price?: number | null;
  tvlUsd?: number | null;
  volume24hUsd?: number | null;
}

export interface DealerQuote {
  ok: boolean;
  mode: "open" | "closed" | "paused" | "refused";
  symbol: string;
  side?: "buy" | "sell";
  fairValue?: number;
  mid?: number;
  bid?: number;
  ask?: number;
  price?: number;
  tokens?: number;
  notionalUsd?: number;
  expiresAt?: string;
  components?: { baseBps: number; stalenessBps: number; eventBps: number; sizeBps: number; skewBps: number; halfSpreadBps: number };
  referenceAgeSec?: number;
  reasons: string[];
  quoteId?: string;
  bookSource?: string;
}

export interface DealerStatus {
  bookSource: string;
  cashUsd: number;
  bookValueUsd?: number;
  dailyPnlUsd: number;
  dailyLossLimitUsd: number;
  symbols: { symbol: string; mode: string; riskMode: "quoting" | "widened" | "paused"; reason: string; bid: number | null; ask: number | null; fairValue: number | null; halfSpreadBps: number | null; reasons: string[]; inventoryTokens: number; inventoryValueUsd: number }[];
}

export interface FillResult {
  ok: boolean;
  reason?: string;
  hashscan?: string;
  fill?: { quoteId: string; symbol: string; side: string; tokens: number; price: number; notionalUsd: number; fairValue: number; taker: string; txId: string; consensusAt: string };
}

export interface NetworkInfo {
  network: string;
  vault: string;
  hcsTopic?: string;
  ledgerTopic?: string;
  identityTopic?: string;
  /** "off" when this server won't sign (mainnet before ALLOW_MAINNET_EXECUTION). */
  execution?: "on" | "off";
  testAccount?: string | null;
  tokens: { usd: { id: string; symbol: string }; lp: { id: string; symbol: string }; stocks: Record<string, { id: string; symbol: string; decimals: number }> };
}

export interface AccountView {
  account: string;
  hbar: number;
  usd: number;
  lpShares: number;
  stocks: Record<string, number>;
}

export interface VaultNav {
  bookValueUsd: number;
  sharesOutstanding: number;
  navPerShare: number;
  cashUsd: number;
  positions: { symbol: string; tokens: number; fairValue: number; valueUsd: number }[];
  at: string;
}

export interface PnlSummary {
  since: string;
  bookValueUsd: number;
  spreadEarnedUsd: number;
  inventoryPnlUsd: number;
  costsUsd: number;
  netPnlUsd: number;
  dailyPnlUsd: number;
  serviceRevenueUsd: number;
  serviceSales: number;
  costsByKind: { hedera: number; "issuer-fee": number; data: number; inference: number };
  revenue: { id: string; kind: string; usd: number; amount: string; payer: string; resource: string; at: string }[];
  fills: { quoteId: string; symbol: string; side: string; tokens: number; price: number; notionalUsd: number; fairValue: number; taker: string; txId: string; at?: string; consensusAt?: string; spreadUsd?: number }[];
  snapshots: { at: string; bookValueUsd: number }[];
}

export interface LedgerEntry {
  sequence: number;
  at: string;
  message: {
    kind?: string; from: string | null; to: string;
    revenue: { spreadUsd: number; x402Usd: number; x402Sales: number };
    costs: { hederaUsd: number; dataUsd: number; inferenceUsd: number; issuerFeeUsd: number };
    periodNetUsd: number;
    total: { revenueUsd: number; costsUsd: number; netPnlUsd: number };
  };
}
export interface Identity { uaid: string; nativeId: string; account: string; topics: { decisions: string | null; ledger: string | null; profile: string | null } }
export interface X402Status {
  enabled: boolean;
  signal: { path: string; priceTinybars: string };
  hbarUsd: { usd: number; source: "x402-oracle" | "network-rate"; at: string; txId?: string | null } | null;
  sales: { at: string; payer: string; tinybars: string; txId: string; resource: string }[];
  spending: {
    oracle: string | null; spentTodayTinybars: string; maxDailyTinybars: string; maxPerPaymentTinybars: string;
    recent: { at: string; url: string; tinybars: string; txId: string | null; ok: boolean; reason?: string }[];
  };
}

export interface RiskEvent { at: string; kind: "state" | "rebalance" | "error"; symbol?: string; mode?: string; reason?: string; side?: string; tokens?: number; cashUsd?: number; txId?: string; hcsTxId?: string }

export interface AnalystView { symbol: string; risk: "none" | "low" | "elevated" | "high"; extraBps: number; pause: boolean; reason: string; at?: string; expiresAt?: string; model?: string; live: boolean }
export interface AnalystSummary {
  configured: boolean;
  model: string;
  provider: string;
  intervalMin: number;
  views: AnalystView[];
  lastRun: { at: string; ok: boolean; model: string; latencyMs: number; error?: string; inputs?: { headlines: number; earnings: number } } | null;
}

/** POST that returns the JSON body even for 4xx (the desk explains refusals in the body). */
async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (json === null) throw new Error(`${path} returned ${res.status}`);
  return json as T;
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return res.json() as Promise<T>;
}

export interface PricePoint { t: number; p: number }

export const api = {
  history: (symbol: string) => get<{ symbol: string; points: PricePoint[] }>(`/api/history/${symbol}`).then((r) => r.points),
  market: () => get<SessionReport[]>("/api/market"),
  tape: () => get<{ hcs: { sequence: number; at: string; message: unknown }[] }>("/api/tape"),
  pools: () => get<Pool[]>("/api/pools"),
  dealer: () => get<DealerStatus>("/api/dealer"),
  network: () => get<NetworkInfo>("/api/network"),
  account: (id: string) => get<AccountView>(`/api/account/${id}`),
  quote: (symbol: string, side: "buy" | "sell", sizeUsd: number) => post<DealerQuote>("/api/quote", { symbol, side, sizeUsd }),
  prepareFill: (quoteId: string, taker: string) => post<{ ok: boolean; txBase64?: string; expiresAt?: string; reason?: string }>("/api/fill/prepare", { quoteId, taker }),
  submitFill: (quoteId: string, signedTx: string) => post<FillResult>("/api/fill/submit", { quoteId, signedTx }),
  testAccountTrade: (symbol: string, side: "buy" | "sell", sizeUsd: number) => post<FillResult & { quote?: DealerQuote }>("/api/test-account/trade", { symbol, side, sizeUsd }),
  faucet: (account: string) => post<{ ok: boolean; usd?: number; hashscan?: string; reason?: string }>("/api/faucet", { account }),
  vault: () => get<VaultNav>("/api/vault"),
  depositInstructions: (account: string) => get<{ payTo: string; tokenId: string; memo: string; minUsd: number }>(`/api/vault/deposit?account=${account}`),
  confirmDeposit: (txId: string) => post<{ ok: boolean; shares?: number; navPerShare?: number; reason?: string; hashscan?: string }>("/api/vault/deposit/confirm", { txId }),
  withdrawInstructions: (account: string) => get<{ payTo: string; tokenId: string; memo: string }>(`/api/vault/withdraw?account=${account}`),
  confirmWithdraw: (txId: string) => post<{ ok: boolean; usd?: number; feeUsd?: number; reason?: string }>("/api/vault/withdraw/confirm", { txId }),
  pnl: () => get<PnlSummary>("/api/pnl"),
  riskEvents: () => get<{ events: RiskEvent[] }>("/api/risk/events").then((r) => r.events ?? []),
  analyst: () => get<AnalystSummary>("/api/analyst"),
  ledger: () => get<{ topic: string | null; entries: LedgerEntry[] }>("/api/ledger"),
  identity: () => get<Identity>("/api/identity"),
  x402: () => get<X402Status>("/api/x402"),
};
