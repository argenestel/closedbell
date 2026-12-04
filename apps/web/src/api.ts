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
  runScenario: async (id: string) => {
    const res = await fetch(`/api/scenarios/${id}`, { method: "POST" });
    if (!res.ok) throw new Error(`scenario returned ${res.status}`);
    return (await res.json()) as Job;
  },
};
