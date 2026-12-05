import type { PnlSummary } from "./api";

export type Fill = PnlSummary["fills"][number];

export const hashscanTx = (network: string, txId: string) => {
  const [acct, rest] = txId.split("@");
  return rest ? `https://hashscan.io/${network}/transaction/${acct}-${rest.replace(".", "-")}` : `https://hashscan.io/${network}/transaction/${txId}`;
};

/** What the vault kept on a fill: the distance from fair value, times the tokens. */
export const fillEdge = (f: Fill) => f.spreadUsd ?? Math.abs(f.price - f.fairValue) * f.tokens;
