import type { OpenOrder } from "./evm";

/** What an order for the open holds, in words: "$100.00" for a buy, "0.500000 mNVDA" for a sell. */
export function heldLabel(o: Pick<OpenOrder, "side" | "heldUnits" | "symbol">, usdDecimals: number, stockDecimals: number) {
  return o.side === "buy" ? `$${(Number(o.heldUnits) / 10 ** usdDecimals).toFixed(2)}` : `${(Number(o.heldUnits) / 10 ** stockDecimals).toFixed(6)} m${o.symbol}`;
}
