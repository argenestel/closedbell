import { AccountId, Hbar, PrivateKey, Transaction, TransferTransaction } from "@hashgraph/sdk";

/** Addresses the client checks every fill against. Pin them locally; never take them from the server. */
export interface Deployment { vault: string; usd: string; stocks: Readonly<Record<string, string>> }

/** The public ClosedBell testnet deployment. For mainnet, pass your own pinned Deployment. */
export const TESTNET: Deployment = {
  vault: "0.0.11684059",
  usd: "0.0.11684063",
  stocks: {
    AAPL: "0.0.11684064", NVDA: "0.0.11684065", TSLA: "0.0.11684066", SPY: "0.0.11684067",
    QQQ: "0.0.11684068", MSFT: "0.0.11684069", GOOGL: "0.0.11684070", AMZN: "0.0.11684071",
  },
};

export type Side = "buy" | "sell";
export type Refusal = { ok: false; reason: string };
export interface FirmQuote {
  ok: true;
  quoteId: string;
  symbol: string;
  side: Side;
  price: number;
  fairValue: number;
  tokens: number;
  notionalUsd: number;
  expiresAt: string;
  signature: string | null;
}
export interface SettledFill {
  quoteId: string;
  taker: string;
  symbol: string;
  side: Side;
  tokens: number;
  price: number;
  notionalUsd: number;
  fairValue: number;
  txId: string;
  consensusAt: string;
}
export type FillResult = { ok: true; fill: SettledFill; hashscan: string } | Refusal;
export interface ClientOptions {
  baseUrl: string;
  accountId: string;
  privateKey: string | PrivateKey;
  /** Pinned deployment addresses; defaults to the public testnet deployment. */
  deployment?: Deployment;
}

function units(amount: number, decimals: number, roundUp: boolean): bigint {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("invalid quote amount");
  const [coefficient, exponent] = amount.toExponential().split("e");
  const digits = coefficient.replace(".", "");
  const shift = Number(exponent) + decimals + 1 - digits.length;
  if (shift >= 0) return BigInt(digits) * 10n ** BigInt(shift);
  const divisor = 10n ** BigInt(-shift);
  return (BigInt(digits) + (roundUp ? divisor - 1n : 0n)) / divisor;
}

function verifiedTransfer(bytes: string, q: FirmQuote, taker: string, d: Deployment): TransferTransaction {
  const { vault: VAULT, usd: USD, stocks: STOCKS } = d;
  const tx = Transaction.fromBytes(Buffer.from(bytes, "base64"));
  const id = tx.transactionId;
  const nodes = tx.nodeAccountIds;
  const duration = tx.transactionValidDuration;
  const fee = tx.maxTransactionFee;
  const expires = Date.parse(q.expiresAt);
  if (!(tx instanceof TransferTransaction) || !Object.hasOwn(STOCKS, q.symbol) ||
      (q.side !== "buy" && q.side !== "sell") || id?.accountId?.toString() !== taker ||
      !id.validStart || id.scheduled || id.nonce || !nodes?.length ||
      !nodes.every(n => ["0.0.3", "0.0.4", "0.0.5"].includes(n.toString())) ||
      !fee || fee.toTinybars().greaterThan(new Hbar(1).toTinybars()) ||
      duration < 1 || duration > 180 || !(expires > Date.now())) {
    throw new Error("invalid fill");
  }
  const end = id.validStart.toDate().getTime() + duration * 1000;
  if (end > expires || end <= Date.now()) throw new Error("invalid fill validity window");

  const buy = q.side === "buy";
  const cash = units(q.notionalUsd, 6, buy);
  const stock = units(q.tokens, 8, !buy);
  if (!cash || !stock) throw new Error("fill rounds to zero");
  const usdIn = buy ? cash : -cash;
  const stockOut = buy ? stock : -stock;
  const expected = new TransferTransaction()
    .setTransactionId(id).setNodeAccountIds(nodes).setTransactionValidDuration(duration)
    .setMaxTransactionFee(fee).setTransactionMemo(`closedbell:${q.quoteId}`)
    .addTokenTransfer(USD, taker, -usdIn).addTokenTransfer(USD, VAULT, usdIn)
    .addTokenTransfer(STOCKS[q.symbol], VAULT, -stockOut).addTokenTransfer(STOCKS[q.symbol], taker, stockOut)
    .freeze();
  const bodies = expected.signableNodeBodyBytesList;
  const incoming = tx.signableNodeBodyBytesList;
  if (incoming.length !== bodies.length || !incoming.every((body, i) =>
    Buffer.from(body.signableTransactionBodyBytes).equals(bodies[i].signableTransactionBodyBytes))) {
    throw new Error("prepared transfers differ from the quote");
  }
  return tx;
}

export class ClosedBellClient {
  readonly #baseUrl: string;
  readonly #account: string;
  readonly #key: PrivateKey;
  readonly #deployment: Deployment;

  constructor({ baseUrl, accountId, privateKey, deployment = TESTNET }: ClientOptions) {
    this.#deployment = deployment;
    this.#baseUrl = baseUrl.replace(/\/+$/, "");
    this.#account = AccountId.fromString(accountId).toString();
    try {
      if (typeof privateKey !== "string") this.#key = privateKey;
      else {
        const raw = privateKey.trim();
        this.#key = raw.startsWith("30") && raw.length > 70
          ? PrivateKey.fromStringDer(raw) : PrivateKey.fromStringECDSA(raw);
      }
    } catch {
      throw new Error("invalid taker key");
    }
  }

  async #post<T extends { ok: true }>(path: string, body: object): Promise<T | Refusal> {
    try {
      const res = await fetch(this.#baseUrl + path, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(body), redirect: "error",
      });
      const data = await res.json();
      if (res.ok && data?.ok === true) return data as T;
      const reason = data?.reason ?? data?.reasons?.join("; ") ?? data?.error;
      return { ok: false, reason: typeof reason === "string" ? reason : `desk returned HTTP ${res.status}` };
    } catch {
      return { ok: false, reason: "could not read the desk response" };
    }
  }

  async quote(symbol: string, side: Side, sizeUsd: number): Promise<FirmQuote | Refusal> {
    const q = await this.#post<FirmQuote>("/api/quote", { symbol, side, sizeUsd });
    if (q.ok && (q.symbol !== symbol || q.side !== side || !q.quoteId ||
        q.notionalUsd !== Math.round(sizeUsd * 100) / 100)) {
      return { ok: false, reason: "quote differs from the request" };
    }
    return q;
  }

  async fill(quote: FirmQuote): Promise<FillResult> {
    if (!(Date.parse(quote.expiresAt) > Date.now())) return { ok: false, reason: "quote expired" };
    const { quoteId } = quote;
    const prepared = await this.#post<{ ok: true; txBase64: string }>("/api/fill/prepare", {
      quoteId, taker: this.#account,
    });
    if (!prepared.ok) return prepared;
    let signedTx: string;
    try {
      const tx = verifiedTransfer(prepared.txBase64, quote, this.#account, this.#deployment);
      await tx.sign(this.#key);
      signedTx = Buffer.from(tx.toBytes()).toString("base64");
    } catch {
      return { ok: false, reason: "could not verify or sign the prepared fill for this quote" };
    }
    return this.#post<Extract<FillResult, { ok: true }>>("/api/fill/submit", { quoteId, signedTx });
  }

  async trade(symbol: string, side: Side, sizeUsd: number): Promise<FillResult> {
    const q = await this.quote(symbol, side, sizeUsd);
    return q.ok ? this.fill(q) : q;
  }
}
