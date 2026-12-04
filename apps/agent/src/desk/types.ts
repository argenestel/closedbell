import { z } from "zod";
import { SYMBOLS } from "../market/reference.js";

export const Mandate = z.object({
  id: z.string().default(() => `m_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`),
  customer: z.string().min(1), // Hedera account or agent identifier of the payer
  symbol: z.enum(SYMBOLS),
  side: z.enum(["buy", "sell"]),
  notionalUsd: z.number().positive().max(10_000),
  maxPremiumBps: z.number().int().min(0).max(1_000).default(100),
  expiresAt: z.string().datetime().optional(),
  evidenceBudgetHbar: z.number().min(0).max(50).default(1),
  /** Customer may accept wider limits outside the cash session; never relaxes evidence checks. */
  afterHours: z.object({ allowed: z.boolean(), maxPremiumBps: z.number().int().min(0).max(1_000) }).optional(),
});
export type Mandate = z.infer<typeof Mandate>;

/** Executable token price at a given fill size, from a DEX quote. */
export interface DepthPoint {
  fraction: number; // share of the mandate notional
  avgPriceUsd: number; // per token, all-in incl. pool fee
}

export interface CorporateAction {
  kind: "split" | "dividend";
  ratio?: number; // split: new shares per old share
  cashPerShare?: number;
  effective: string; // ISO date
  source: string;
}

export interface MarketView {
  symbol: Mandate["symbol"];
  now: string;
  cashOpen: boolean;
  referenceFresh: boolean;
  referencePrice: number;
  referenceAgeSec: number;
  referenceSource: string;
  previousClose: number | null;
  sharesPerToken: number; // issuer multiplier
  depth: DepthPoint[]; // ascending fraction, last = 1.0
  nextCashOpen: string | null;
  pendingCorporateAction: CorporateAction | null;
  replay?: string; // label when this view is a staged scenario
}

export type ActionKind = "execute" | "partial" | "defer" | "refuse" | "buy_evidence";

export interface Candidate {
  kind: ActionKind;
  fraction: number; // of notional to fill now
  premiumBps: number | null;
  allowed: boolean;
  reason: string;
  plan?: ContingentPlan;
  evidence?: { what: string; costHbar: number; couldFlipTo: ActionKind };
}

export interface ContingentPlan {
  trigger: string;
  slices: { fraction: number; condition: string }[];
  abortIf: string;
  refundUnfilled: boolean;
}

export interface Decision {
  mandateId: string;
  chosen: Candidate;
  considered: Candidate[];
  fairValuePerToken: number;
  rationale: string;
  decidedBy: "policy" | "llm";
  railsChecked: string[];
  at: string;
  replay?: string;
}
