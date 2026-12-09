/**
 * OffStock client for agents on Base. A trade is: ask for a firm quote, sign an EIP-2612 permit for exactly
 * what you pay, and hand both to the desk, which settles them in one transaction and pays the gas.
 *
 * The permit is built here from pinned addresses (never from the server's answer), for the exact amount the
 * quote implies, so a desk that misbehaved could at most refuse to trade, not take more than the quote.
 */
import { Contract, JsonRpcProvider, Wallet } from "ethers";
import { FailoverProvider } from "../base/rpc.js";

/** Addresses the client signs against. Pin them locally; never take them from the server. */
export interface Deployment { chainId: number; rpcUrl: string; vault: string; usd: string; stocks: Readonly<Record<string, string>> }

/** The public OffStock deployment on Base Sepolia. */
export const BASE_SEPOLIA: Deployment = {
  chainId: 84532,
  rpcUrl: "https://sepolia.base.org",
  vault: "0xc32DbFa869Eb6B9490362B52e583c06A43aCAaF4",
  usd: "0xC19dBbd1C4372f2E67753411607e0934403b9B30",
  stocks: {
    AAPL: "0x214D63ec0ab46bea449f283Bd068890a32de9c32", NVDA: "0xEFC9d31B3387C166ef0ccDe7F812599ea828190e",
    TSLA: "0x275161e8188B03A7EA3555f41688F2ADA5cC272e", SPY: "0xaf9bB572dDDf148912d9D5421d138DA39e65B9d8",
    QQQ: "0x4dd20e117c88d94dCE0DAA3a7c83880A23012497", MSFT: "0x178EBabb4f240633859BCB3d17162a2f00C5418c",
    GOOGL: "0x15698A6d8136041677B1c9822DDae3873D4f6200", AMZN: "0x0F47CbbCa2Ce196c67D094C7c11aBF229b508265",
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
export type FillResult = { ok: true; fill: SettledFill; txUrl: string } | Refusal;
export interface ClientOptions {
  baseUrl: string;
  privateKey: string;
  /** Pinned deployment; defaults to the public Base Sepolia deployment. */
  deployment?: Deployment;
  /** Your own RPC endpoint for the deployment's chain, or several in order of preference (the next is used while one
   *  fails); defaults to the deployment's public one. */
  rpcUrl?: string | string[];
}

const TOKEN_ABI = ["function name() view returns (string)", "function nonces(address) view returns (uint256)", "function balanceOf(address) view returns (uint256)"];
const PERMIT_TYPES = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};

/** Exact decimal → integer units, rounding up or down (same rule as the desk). */
export function toUnits(amount: number, decimals: number, roundUp: boolean): bigint {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("invalid amount");
  const [coefficient, exponent] = amount.toExponential().split("e");
  const digits = coefficient.replace(".", "");
  const shift = Number(exponent) + decimals + 1 - digits.length;
  if (shift >= 0) return BigInt(digits) * 10n ** BigInt(shift);
  const divisor = 10n ** BigInt(-shift);
  return (BigInt(digits) + (roundUp ? divisor - 1n : 0n)) / divisor;
}

function rpcProvider(rpcUrl: string | string[] | undefined, d: Deployment): JsonRpcProvider {
  const urls = (Array.isArray(rpcUrl) ? rpcUrl : (rpcUrl ?? "").split(",")).map((u) => u.trim()).filter(Boolean);
  if (urls.length > 1) return new FailoverProvider(urls, d.chainId, { staticNetwork: true });
  return new JsonRpcProvider(urls[0] || d.rpcUrl, d.chainId, { staticNetwork: true });
}

export class OffStockClient {
  readonly #baseUrl: string;
  readonly #wallet: Wallet;
  readonly #d: Deployment;
  readonly #names = new Map<string, string>();

  constructor({ baseUrl, privateKey, deployment = BASE_SEPOLIA, rpcUrl }: ClientOptions) {
    this.#d = deployment;
    this.#baseUrl = baseUrl.replace(/\/+$/, "");
    try {
      this.#wallet = new Wallet(privateKey.trim(), rpcProvider(rpcUrl, deployment));
    } catch {
      throw new Error("invalid key");
    }
  }

  get address() {
    return this.#wallet.address;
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

  /** A permit letting the pinned vault pull exactly `value` of `token` once, valid for 20 minutes. */
  async permit(token: string, value: bigint) {
    const t = new Contract(token, TOKEN_ABI, this.#wallet.provider);
    if (!this.#names.has(token)) this.#names.set(token, String(await t.name()));
    const nonce = (await t.nonces(this.#wallet.address)) as bigint;
    const deadline = Math.floor(Date.now() / 1000) + 20 * 60;
    const signature = await this.#wallet.signTypedData(
      { name: this.#names.get(token)!, version: "1", chainId: this.#d.chainId, verifyingContract: token },
      PERMIT_TYPES,
      { owner: this.#wallet.address, spender: this.#d.vault, value, nonce, deadline },
    );
    return { signature, value: value.toString(), deadline };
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
    const stock = this.#d.stocks[quote.symbol];
    if (!stock) return { ok: false, reason: `no pinned token for ${quote.symbol}` };
    let permit;
    try {
      // What the desk will pull: a buy's dollars rounded up, a sell's stock rounded up (both in the desk's favour).
      permit = quote.side === "buy"
        ? await this.permit(this.#d.usd, toUnits(quote.notionalUsd, 6, true))
        : await this.permit(stock, toUnits(quote.tokens, 8, true));
    } catch {
      return { ok: false, reason: "could not sign the permit for this quote" };
    }
    return this.#post<Extract<FillResult, { ok: true }>>("/api/fill", { quoteId: quote.quoteId, taker: this.#wallet.address, permit });
  }

  async trade(symbol: string, side: Side, sizeUsd: number): Promise<FillResult> {
    const q = await this.quote(symbol, side, sizeUsd);
    return q.ok ? this.fill(q) : q;
  }

  /** Deposit cbUSD into the LP vault for cbLP shares at the current value per share. */
  async deposit(usd: number) {
    const units = toUnits(usd, 6, false);
    const permit = await this.permit(this.#d.usd, units);
    return this.#post<{ ok: true; shares: number; navPerShare: number; txId: string; txUrl: string }>("/api/vault/deposit", { lp: this.#wallet.address, usdUnits: Number(units), permit });
  }
}

/** @deprecated The project was renamed; use OffStockClient. */
export const ClosedBellClient = OffStockClient;
