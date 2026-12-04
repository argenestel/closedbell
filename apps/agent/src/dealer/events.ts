/**
 * In-process event bus so modules stay decoupled:
 *   fill.ts emits "fill" after a swap settles; the risk loop / P&L ledger / HCS tape subscribe.
 *   vault/*.ts emits "deposit" and "withdraw".
 */
import { EventEmitter } from "node:events";

export interface FillEvent {
  quoteId: string;
  symbol: string;
  side: "buy" | "sell"; // taker side
  tokens: number; // stock tokens moved
  price: number; // cbUSD per token
  notionalUsd: number;
  fairValue: number; // at quote time
  taker: string; // account id
  txId: string;
  consensusAt: string;
}

export interface VaultEvent {
  kind: "deposit" | "withdraw";
  account: string;
  usd: number;
  shares: number;
  navPerShare: number;
  txId: string;
  payoutTxId?: string;
}

type Events = { fill: [FillEvent]; deposit: [VaultEvent]; withdraw: [VaultEvent] };

class Bus extends EventEmitter {
  emitTyped<K extends keyof Events>(event: K, ...args: Events[K]) {
    return this.emit(event, ...args);
  }
  onTyped<K extends keyof Events>(event: K, fn: (...args: Events[K]) => void) {
    return this.on(event, fn as (...a: unknown[]) => void);
  }
}

export const bus = new Bus();
