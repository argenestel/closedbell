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

export interface Desk {
  name: string;
  network: string;
  evmAddress: string | null;
  accountId: string | null;
  balanceHbar: number | null;
  assessmentFeeHbar: number;
  hcsTopicId: string | null;
  hashscan: string | null;
  llm: string;
  referenceSource: string;
}

export interface Candidate {
  kind: "execute" | "partial" | "defer" | "refuse" | "buy_evidence";
  fraction: number;
  premiumBps: number | null;
  allowed: boolean;
  reason: string;
  plan?: { trigger: string; slices: { fraction: number; condition: string }[]; abortIf: string; refundUnfilled: boolean };
  evidence?: { what: string; costHbar: number; couldFlipTo: string };
}

export interface Decision {
  mandateId: string;
  chosen: Candidate;
  considered: Candidate[];
  fairValuePerToken: number;
  rationale: string;
  decidedBy: "policy" | "llm";
  at: string;
  replay?: string;
}

export interface Job {
  mandate: { id: string; customer: string; symbol: string; side: string; notionalUsd: number; maxPremiumBps: number };
  decisions: Decision[];
  final: Decision;
  hcs: { sequence: number | null; txId: string | null; topicId: string; offline: boolean }[];
  signature: string | null;
  digest: string;
  paidBy?: { payer?: string; amount?: number; txId: string };
  execution?: { status: "none" | "not_sent" | "sent"; reason?: string; txId?: string };
}

export interface Books {
  operating: {
    revenueHbar: number;
    costsHbar: number;
    profitHbar: number;
    capitalInHbar: number;
    independentPayers: number;
    entries: { id: string; at: string; kind: string; hbar: number; counterparty: string; memo: string; txId?: string }[];
  };
  strategy: { simulated: true; pnlUsd: number; fills: { id: string; at: string; symbol: string; side: string; tokens: number; avgPriceUsd: number; fairValueUsd: number }[] };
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

export interface Scenario {
  id: string;
  title: string;
  symbol: string;
}

export interface OrderInput {
  id?: string;
  customer?: string;
  symbol: string;
  side: "buy" | "sell";
  notionalUsd: number;
  maxPremiumBps: number;
}

export interface Preview {
  decision: Decision;
  market: {
    cashOpen: boolean;
    referenceFresh: boolean;
    referencePrice: number;
    referenceAgeSec: number;
    referenceSource: string;
    nextCashOpen: string | null;
    tokenPrice: number;
    depthSource: string;
  };
  tokensOut: number | null;
  feeHbar: number;
  capBps: number;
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
  symbols: { symbol: string; mode: string; bid: number | null; ask: number | null; fairValue: number | null; halfSpreadBps: number | null; reasons: string[]; inventoryTokens: number }[];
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
  fills: { quoteId: string; symbol: string; side: string; tokens: number; price: number; notionalUsd: number; fairValue: number; taker: string; txId: string; at?: string; consensusAt?: string; spreadUsd?: number }[];
  snapshots: { at: string; bookValueUsd: number }[];
}

export interface RiskEvent { at: string; kind: "state" | "rebalance" | "error"; symbol?: string; mode?: string; reason?: string; side?: string; tokens?: number; cashUsd?: number; txId?: string; hcsTxId?: string }

export class ApiError extends Error {
  constructor(message: string, public status: number, public body: unknown) {
    super(message);
  }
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

export const api = {
  desk: () => get<Desk>("/api/desk"),
  market: () => get<SessionReport[]>("/api/market"),
  tape: () => get<{ hcs: { sequence: number; at: string; message: unknown }[]; jobs: Job[] }>("/api/tape"),
  books: () => get<Books>("/api/books"),
  pools: () => get<Pool[]>("/api/pools"),
  scenarios: () => get<Scenario[]>("/api/scenarios"),
  preview: async (o: OrderInput) => {
    const res = await fetch("/api/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(o) });
    if (!res.ok) throw new Error(`preview returned ${res.status}`);
    return (await res.json()) as Preview;
  },
  /** Paid assessment. Throws ApiError with the server's reason when payment isn't verified. */
  assess: async (o: OrderInput & { id: string; customer: string }, txId: string) => {
    const res = await fetch("/api/assess", {
      method: "POST",
      headers: { "content-type": "application/json", "X-Payment-Tx": txId },
      body: JSON.stringify(o),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const b = body as { error?: string; reason?: string } | null;
      throw new ApiError(b?.reason ?? b?.error ?? `assess returned ${res.status}`, res.status, body);
    }
    return body as Job;
  },
  dealer: () => get<DealerStatus>("/api/dealer"),
  network: () => get<NetworkInfo>("/api/network"),
  account: (id: string) => get<AccountView>(`/api/account/${id}`),
  quote: (symbol: string, side: "buy" | "sell", sizeUsd: number) => post<DealerQuote>("/api/quote", { symbol, side, sizeUsd }),
  prepareFill: (quoteId: string, taker: string) => post<{ ok: boolean; txBase64?: string; expiresAt?: string; reason?: string }>("/api/fill/prepare", { quoteId, taker }),
  submitFill: (quoteId: string, signedTx: string) => post<FillResult>("/api/fill/submit", { quoteId, signedTx }),
  demoTrade: (symbol: string, side: "buy" | "sell", sizeUsd: number) => post<FillResult & { quote?: DealerQuote }>("/api/demo/trade", { symbol, side, sizeUsd }),
  faucet: (account: string) => post<{ ok: boolean; usd?: number; hashscan?: string; reason?: string }>("/api/faucet", { account }),
  vault: () => get<VaultNav>("/api/vault"),
  depositInstructions: (account: string) => get<{ payTo: string; tokenId: string; memo: string; minUsd: number }>(`/api/vault/deposit?account=${account}`),
  confirmDeposit: (txId: string) => post<{ ok: boolean; shares?: number; navPerShare?: number; reason?: string; hashscan?: string }>("/api/vault/deposit/confirm", { txId }),
  withdrawInstructions: (account: string) => get<{ payTo: string; tokenId: string; memo: string }>(`/api/vault/withdraw?account=${account}`),
  confirmWithdraw: (txId: string) => post<{ ok: boolean; usd?: number; feeUsd?: number; reason?: string }>("/api/vault/withdraw/confirm", { txId }),
  pnl: () => get<PnlSummary>("/api/pnl"),
  riskEvents: () => get<{ events: RiskEvent[] }>("/api/risk/events").then((r) => r.events ?? []),
  runScenario: async (id: string) => {
    const res = await fetch(`/api/scenarios/${id}`, { method: "POST" });
    if (!res.ok) throw new Error(`scenario returned ${res.status}`);
    return (await res.json()) as Job;
  },
};
