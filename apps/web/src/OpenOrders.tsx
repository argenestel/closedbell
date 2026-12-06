import { useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { walletApi, type OpenOrder } from "./evm";
import { etTime, localDateTime } from "./format";
import { ExtLink, Section } from "./kit";
import { hashscanTx } from "./Oracle";

const STATUS: Record<OpenOrder["status"], { label: string; tone: string }> = {
  placing: { label: "Placing", tone: "text-muted-foreground" },
  waiting: { label: "Waiting for the open", tone: "text-night" },
  filling: { label: "Filling", tone: "text-night" },
  filled: { label: "Filled", tone: "text-up" },
  refunding: { label: "Refunding", tone: "text-muted-foreground" },
  refunded: { label: "Refunded", tone: "text-muted-foreground" },
  cancelled: { label: "Cancelled", tone: "text-muted-foreground" },
  failed: { label: "Didn’t go through", tone: "text-down" },
};

/** What an order holds, in words: "$100" for a buy, "0.5 mNVDA" for a sell. */
export function heldLabel(o: Pick<OpenOrder, "side" | "heldUnits" | "symbol">, usdDecimals: number, stockDecimals: number) {
  return o.side === "buy" ? `$${(Number(o.heldUnits) / 10 ** usdDecimals).toFixed(2)}` : `${(Number(o.heldUnits) / 10 ** stockDecimals).toFixed(6)} m${o.symbol}`;
}

function detail(o: OpenOrder) {
  if (o.status === "filled" && o.tokens != null && o.price != null) {
    return `${o.side === "buy" ? "Bought" : "Sold"} ${o.tokens.toFixed(6)} at $${o.price.toFixed(2)} (opened at $${o.openPrice?.toFixed(2)})`;
  }
  if (o.status === "waiting") return `Fills at ${etTime(o.forOpen)}${o.limitPrice != null ? `, ${o.side === "buy" ? "up to" : "at least"} $${o.limitPrice.toFixed(2)}` : ""}`;
  if (o.reason) return o.reason.charAt(0).toUpperCase() + o.reason.slice(1);
  return localDateTime(o.createdAt);
}

/** The signed-in wallet's orders for the open, newest first, with a cancel button while they wait. */
export function OpenOrdersList({ orders, symbol, token, network, usdDecimals, stockDecimals, onChanged }: {
  orders: OpenOrder[];
  symbol: string;
  token: string | null;
  network: string;
  usdDecimals: number;
  stockDecimals: number;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const mine = orders.filter((o) => o.symbol === symbol && o.status !== "failed").slice(0, 6);
  if (!mine.length) return null;
  async function cancel(o: OpenOrder) {
    if (!token) return;
    setBusy(o.id);
    try {
      const r = await walletApi.cancelOpenOrder(token, o.id);
      if (!r.ok) throw new Error(r.reason ?? "Not cancelled");
      toast.success("Order cancelled", { description: `${heldLabel(o, usdDecimals, stockDecimals)} is back in your wallet.` });
      onChanged();
    } catch (e) {
      toast.error("Not cancelled", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }
  return (
    <Section title="Orders for the open">
      <ul className="divide-y">
        {mine.map((o) => {
          const tx = o.fillTxId ?? o.refundTxId ?? o.escrowTxId;
          return (
            <li key={o.id} className="flex items-start justify-between gap-4 py-3.5">
              <span className="min-w-0">
                <span className="block font-semibold">{o.side === "buy" ? "Buy" : "Sell"} {heldLabel(o, usdDecimals, stockDecimals)} at the open</span>
                <span className="block text-sm text-muted-foreground">{detail(o)}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className={cn("text-sm font-bold", STATUS[o.status].tone)}>{STATUS[o.status].label}</span>
                {o.status === "waiting" ? (
                  <button disabled={busy === o.id} onClick={() => void cancel(o)} className="text-sm font-semibold text-muted-foreground hover:text-foreground disabled:opacity-50">{busy === o.id ? "Cancelling" : "Cancel"}</button>
                ) : tx ? <ExtLink href={hashscanTx(network, tx)} className="text-sm">HashScan</ExtLink> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
