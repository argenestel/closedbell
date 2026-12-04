/**
 * Builds the MarketView the decision engine sees.
 * Depth (executable token prices by fill size) comes from a DepthProvider:
 *  - "synthetic": constant-product model around a token mid, clearly labelled. Used until the
 *    mock mAAPL/mNVDA testnet pools exist.
 *  - later: SaucerSwap QuoterV2 quotes on the mock pools (see src/saucerswap).
 */
import { sessionReport } from "../market/clocks.js";
import type { Symbol } from "../market/reference.js";
import { corporateState } from "./corporate.js";
import type { DepthPoint, MarketView } from "./types.js";

export type DepthProvider = (
  symbol: Symbol,
  notionalUsd: number,
  fairPerToken: number,
  side: "buy" | "sell",
) => Promise<{ depth: DepthPoint[]; label: string }>;

/** x*y=k pool with `liquidityUsd` per side and the token mid offset from fair by `midOffsetBps`. */
export function syntheticDepth(liquidityUsd = 25_000, midOffsetBps = 0, feeBps = 30): DepthProvider {
  return async (_s, notionalUsd, fair, side) => {
    const mid = fair * (1 + midOffsetBps / 10_000);
    const tokenReserve = liquidityUsd / mid;
    const depth = [0.25, 0.5, 0.75, 1].map((fraction) => {
      if (side === "buy") {
        // USD in, tokens out; fee taken on the input.
        const spend = notionalUsd * fraction * (1 - feeBps / 10_000);
        const tokensOut = tokenReserve * (spend / (liquidityUsd + spend));
        return { fraction, avgPriceUsd: (notionalUsd * fraction) / tokensOut };
      }
      // Tokens in (sized at mid for the notional), USD out; fee taken on the input.
      const tokensIn = (notionalUsd * fraction) / mid;
      const effIn = tokensIn * (1 - feeBps / 10_000);
      const usdOut = liquidityUsd * (effIn / (tokenReserve + effIn));
      return { fraction, avgPriceUsd: usdOut / tokensIn };
    });
    return { depth, label: `synthetic pool ($${liquidityUsd}/side, mid ${midOffsetBps}bps vs fair)` };
  };
}

export type View = MarketView & { depthSource: string };

export async function buildView(
  symbol: Symbol,
  notionalUsd: number,
  depthProvider: DepthProvider,
  side: "buy" | "sell" = "buy",
  now = new Date(),
): Promise<View> {
  const r = await sessionReport(symbol, true, now);
  const corp = corporateState(symbol, now);
  const fair = corp.sharesPerToken * r.reference.price;
  const { depth, label } = await depthProvider(symbol, notionalUsd, fair, side);
  return {
    symbol,
    now: now.toISOString(),
    cashOpen: r.cashOpen,
    referenceFresh: r.referenceFresh,
    referencePrice: r.reference.price,
    referenceAgeSec: r.reference.ageSec,
    referenceSource: r.reference.source,
    previousClose: r.reference.previousClose,
    sharesPerToken: corp.sharesPerToken,
    depth,
    nextCashOpen: r.nextCashChange?.opens ? r.nextCashChange.at : null,
    pendingCorporateAction: corp.pending,
    depthSource: label,
  };
}
