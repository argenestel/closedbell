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
  /** The exchange itself (23 hours a day on weekdays); cashOpen is when the desk can see live prices. */
  venue?: { open: boolean; hours: string; nextChange: { at: string; opens: boolean } | null };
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
  /** 1 s.d. of the move before the next real print, and the half-spread once the exchange is open again. */
  outlook?: { moveSdPct: number; openHalfSpreadBps: number };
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
  symbols: { symbol: string; mode: string; riskMode: "quoting" | "widened" | "paused"; reason: string; bid: number | null; ask: number | null; fairValue: number | null; halfSpreadBps: number | null; reasons: string[]; inventoryTokens: number; inventoryValueUsd: number; targetUsd?: number; maxBuyUsd?: number; maxSellUsd?: number }[];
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
  /** Test traders the team runs on testnet; their trades are labeled. */
  bots?: string[];
  tokens: { usd: { id: string; symbol: string }; lp: { id: string; symbol: string }; stocks: Record<string, { id: string; symbol: string; decimals: number }> };
}

export interface AccountView {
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

export interface VaultEarnings {
  at: string;
  since: string;
  days: number;
  navPerShare: number;
  bookValueUsd: number;
  sharesOutstanding: number;
  fees: { spreadUsd: number; serviceUsd: number; costsUsd: number; netUsd: number; apr: number | null };
  inventoryPnlUsd: number;
  shareReturn: { sinceLaunch: number | null; week: number | null };
  volume: { trades: number; usd: number; perDayUsd: number; avgSpreadBps: number | null; windowDays: number };
  exposure: { stocksUsd: number; cashUsd: number; stockShare: number | null };
  exitFeeBps: number;
  minDepositUsd: number;
  history: { at: string; navPerShare: number }[];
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

export type RiskLevel = "none" | "low" | "elevated" | "high";
export interface Vote { model: string; label: string; risk: RiskLevel; extraBps: number; pause: boolean; reason: string }
export interface AnalystView { symbol: string; risk: RiskLevel; extraBps: number; pause: boolean; reason: string; at?: string; expiresAt?: string; model?: string; live: boolean; votes?: Vote[]; agree?: number; of?: number }
export interface AnalystRun {
  at: string; ok: boolean; model: string; latencyMs: number; error?: string; inputs?: { headlines: number; earnings: number };
  panel?: { model: string; label: string; ok: boolean; latencyMs: number; error?: string }[];
}
export interface AnalystSummary {
  configured: boolean;
  model: string;
  provider: string;
  panel?: { model: string; label: string; provider: string }[];
  intervalMin: number;
  views: AnalystView[];
  lastRun: AnalystRun | null;
  timeline?: { at: string; ok: boolean }[];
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

export interface HederaStocks {
  at: string;
  tokens: { symbol: string; id: string; name: string; supply: number; holders: number; valueUsd: number | null }[];
  pool: { id: string; pair: string; venue: string; hbar: number; nvda: number; liquidityUsd: number | null; priceUsd: number | null; offFairPct: number | null };
}

export type Stance = "flat" | "light" | "normal" | "heavy";
export interface PositionAgent {
  configured: boolean;
  intervalMin: number;
  autoLimitUsd: number;
  dailyLimitUsd: number;
  usedTodayUsd: number;
  stances: { symbol: string; pct?: number; previousPct?: number; stance: Stance; previous: Stance; reason: string; at: string | null; model: string | null; hcsTxId?: string | null }[];
  approvals: { id: string; symbol: string; side: "mint" | "redeem"; tokens: number; usd: number; reason: string; fromPct?: number; toPct?: number; createdAt: string; status: "pending" | "approved" | "rejected" | "used" | "expired"; decidedAt?: string }[];
  executions: { at: string; symbol: string; side: "mint" | "redeem"; tokens: number; usd: number; txId: string; hashscan: string; reason: string }[];
  lastRun: { at: string; ok: boolean; model: string; latencyMs: number; error?: string; changes: number } | null;
  timeline?: { at: string; ok: boolean; changes: number }[];
}

export interface OnchainMark { symbol: string; price: number; bandBps: number; status: "none" | "open" | "closed" | "paused"; priceTime: string | null; postedAt: string | null; nextOpen: string | null }
export interface Oracle {
  network: string;
  contract: { contractId: string; evmAddress: string } | null;
  signer: string | null;
  decimals: number;
  rules: { checkEverySec: number; heartbeatOpenMin: number; heartbeatClosedMin: number; priceMoveBps: number; bandChangeShare: number };
  marks: OnchainMark[] | null;
  lastCheck: string | null;
  lastError: { at: string; message: string } | null;
  posts: { at: string; txId: string; symbols: string[]; reason: string; feeHbar: number | null; gasUsed: number | null }[];
  postTimes?: string[];
  postCount: number;
  avgFeeHbar: number | null;
}

export type Risk = "none" | "low" | "elevated" | "high";
export interface Carry {
  symbol: string; forOpen: string; closePrice: number; halfSpreadBps: number | null; bandBps: number;
  stance: Stance; heldTokens: number; normalTokens: number; analystRisk: Risk; at: string;
}
export interface OpenGrade {
  symbol: string; closePrice: number; openPrice: number; gapPct: number; halfSpreadPct: number | null; spreadCovered: boolean | null;
  bandPct: number; bands: number; stance: Stance; heldTokens: number; normalTokens: number; holdingEffectUsd: number;
  analystRisk: Risk; analystCall: "called it" | "cautious, quiet open" | "missed" | "right, quiet open";
}
export interface ReportCard {
  carrying: Carry[];
  cards: {
    open: string; gradedAt: string; hcsTxId?: string | null; grades: OpenGrade[];
    summary: { stocks: number; spreadCovered: number; spreadQuoted: number; withinTwoBands: number; holdingEffectUsd: number; analystCalled: number; analystMissed: number; biggestGap: string | null };
  }[];
}

export interface OpenOrdersInfo {
  enabled: boolean;
  escrow: string | null;
  feeBps: number;
  minUsd: number;
  maxUsd: number;
  cutoffMin: number;
  waiting: { symbol: string; buys: number; sells: number }[];
  recent: { symbol: string; side: "buy" | "sell"; status: string; openPrice: number | null; price: number | null; usd: number | null; tokens: number | null; at: string | null; txId: string | null }[];
}

export interface PricePoint { t: number; p: number }

export const api = {
  history: (symbol: string) => get<{ symbol: string; points: PricePoint[] }>(`/api/history/${symbol}`).then((r) => r.points),
  market: () => get<SessionReport[]>("/api/market"),
  tape: () => get<{ hcs: { sequence: number; at: string; message: unknown }[] }>("/api/tape"),
  pools: () => get<Pool[]>("/api/pools"),
  dealer: () => get<DealerStatus>("/api/dealer"),
  network: () => get<NetworkInfo>("/api/network"),
  quote: (symbol: string, side: "buy" | "sell", sizeUsd: number) => post<DealerQuote>("/api/quote", { symbol, side, sizeUsd }),
  vault: () => get<VaultNav>("/api/vault"),
  earnings: () => get<VaultEarnings>("/api/vault/earnings"),
  pnl: () => get<PnlSummary>("/api/pnl"),
  riskEvents: () => get<{ events: RiskEvent[] }>("/api/risk/events").then((r) => r.events ?? []),
  analyst: () => get<AnalystSummary>("/api/analyst"),
  ledger: () => get<{ topic: string | null; entries: LedgerEntry[] }>("/api/ledger"),
  identity: () => get<Identity>("/api/identity"),
  x402: () => get<X402Status>("/api/x402"),
  hederaStocks: () => get<HederaStocks>("/api/hedera-stocks"),
  agent: () => get<PositionAgent>("/api/agent"),
  oracle: () => get<Oracle>("/api/oracle"),
  openOrders: () => get<OpenOrdersInfo>("/api/open-orders"),
  reportCard: () => get<ReportCard>("/api/report-card"),
  decideApproval: async (id: string, approve: boolean, token: string) => {
    const res = await fetch(`/api/agent/approvals/${id}`, { method: "POST", headers: { "content-type": "application/json", "x-admin-token": token }, body: JSON.stringify({ approve }) });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(body.error ?? `request failed (${res.status})`);
    return body;
  },
};
