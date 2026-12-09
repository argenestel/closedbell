/**
 * The desk's connection to Base: one RPC provider, the operator's signer, contract handles and the explorer.
 *
 * Every transaction the desk sends goes through `send`, one at a time, so the operator's nonces never collide.
 * The gas each one costs is booked to the ledger, at the ETH price of the moment.
 */
import {
  Contract, Interface, JsonRpcProvider, Signature, Wallet, ZeroHash, getAddress, isAddress, id as keccakId,
  type ContractTransactionResponse, type TransactionReceipt,
} from "ethers";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { env, networkConfig, operatorKey } from "../config.js";
import { FailoverProvider, endpointsFromEnv } from "./rpc.js";

const abi = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `abi/${name}.json`), "utf8"));
export const TOKEN_ABI = new Interface(abi("CBToken"));
export const DESK_ABI = new Interface(abi("ClosedBellDesk"));
export const MARKS_ABI = new Interface(abi("ClosedBellMarks"));

export const CHAINS = {
  "base-sepolia": { chainId: 84532, name: "Base Sepolia", rpc: "https://sepolia.base.org", explorer: "https://sepolia.basescan.org" },
  base: { chainId: 8453, name: "Base", rpc: "https://mainnet.base.org", explorer: "https://basescan.org" },
} as const;
export const CHAIN = CHAINS[env.NETWORK];

// Endpoints in order of preference; a metered one (BASE_RPC_FALLBACK_URL) is used only when the others fail.
export const provider = new FailoverProvider(endpointsFromEnv(process.env, CHAIN.rpc), CHAIN.chainId, { staticNetwork: true, batchMaxCount: 20 });

export const txUrl = (hash: string) => `${CHAIN.explorer}/tx/${hash}`;
export const addressUrl = (address: string) => `${CHAIN.explorer}/address/${address}`;
export const tokenUrl = (token: string, holder?: string) => `${CHAIN.explorer}/token/${token}${holder ? `?a=${holder}` : ""}`;

let wallet: Wallet | null = null;
/** The operator's signer, or null when no key is configured (the desk then quotes but can't settle). */
export function operator(): Wallet | null {
  if (wallet) return wallet;
  const k = operatorKey();
  if (!k) return null;
  wallet = new Wallet(k.trim(), provider);
  return wallet;
}

export function desk(runner: Wallet | JsonRpcProvider = operator() ?? provider): Contract {
  const cfg = networkConfig();
  if (!cfg) throw new Error("network config missing: run scripts/base-deploy.ts");
  return new Contract(cfg.vault, DESK_ABI, runner);
}

export function token(address: string, runner: Wallet | JsonRpcProvider = provider): Contract {
  return new Contract(address, TOKEN_ABI, runner);
}

/** A quote, order or flow id as the bytes32 the contract keys on. */
export const idHash = (s: string) => (/^0x[0-9a-fA-F]{64}$/.test(s) ? s : keccakId(s));

export function normalize(address: string): string | null {
  const a = String(address ?? "").trim();
  return isAddress(a) ? getAddress(a) : null;
}

// ---- sending ----

export class TxFailed extends Error {
  constructor(message: string, readonly hash: string | null, readonly final: boolean) {
    super(message);
  }
}

export interface Sent { hash: string; receipt: TransactionReceipt; at: string; gasUsd: number }
type GasListener = (s: { hash: string; label: string; usd: number; at: string }) => void;
const gasListeners: GasListener[] = [];
/** Called with every confirmed transaction's gas cost in USD; the P&L ledger books it. */
export function onGas(fn: GasListener) {
  gasListeners.push(fn);
}

let queue: Promise<unknown> = Promise.resolve();
let nextNonce: number | null = null;

/**
 * Sends one operator transaction and waits for it to land. `build` receives the nonce to use. A revert is final
 * (the quote or order is free again); a timeout is not (the transaction may still land, so the caller holds it).
 */
export function send(label: string, build: (overrides: { nonce: number }) => Promise<ContractTransactionResponse>): Promise<Sent> {
  const run = async (): Promise<Sent> => {
    const w = operator();
    if (!w) throw new TxFailed("the desk's operator key is not configured", null, true);
    if (nextNonce === null) nextNonce = await provider.getTransactionCount(w.address, "pending");
    let tx: ContractTransactionResponse;
    try {
      tx = await build({ nonce: nextNonce });
    } catch (e) {
      nextNonce = null; // re-read from the chain next time
      throw new TxFailed(revertReason(e), null, true);
    }
    nextNonce++;
    let receipt: TransactionReceipt | null;
    try {
      receipt = await tx.wait(1, 60_000);
    } catch (e) {
      const r = (e as { receipt?: TransactionReceipt }).receipt;
      if (r && r.status === 0) throw new TxFailed(`${label} reverted`, tx.hash, true);
      nextNonce = null;
      throw new TxFailed(`${label}: no confirmation yet (${tx.hash})`, tx.hash, false);
    }
    if (!receipt || receipt.status !== 1) throw new TxFailed(`${label} reverted`, tx.hash, true);
    const at = new Date().toISOString();
    const eth = Number(receipt.gasUsed * (receipt.gasPrice ?? 0n)) / 1e18;
    const usd = eth * (await ethUsd());
    for (const fn of gasListeners) {
      try { fn({ hash: tx.hash, label, usd, at }); } catch (e) { console.error("gas listener failed:", (e as Error).message); }
    }
    return { hash: tx.hash, receipt, at, gasUsd: usd };
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}

/** Plain reason for a failed call: the contract's custom error when there is one. */
export function revertReason(e: unknown): string {
  const err = e as { data?: string; info?: { error?: { data?: string } }; shortMessage?: string; message?: string };
  const data = err.data ?? err.info?.error?.data;
  if (typeof data === "string" && data.startsWith("0x") && data.length >= 10) {
    for (const iface of [DESK_ABI, TOKEN_ABI]) {
      try {
        const parsed = iface.parseError(data);
        if (parsed) return parsed.args.length ? `${parsed.name}(${parsed.args.map(String).join(", ")})` : parsed.name;
      } catch {}
    }
  }
  return err.shortMessage ?? err.message ?? String(e);
}

// ---- permits ----

export interface PermitArgs { value: bigint; deadline: bigint; v: number; r: string; s: string }
export const NO_PERMIT: PermitArgs = { value: 0n, deadline: 0n, v: 0, r: ZeroHash, s: ZeroHash };

const names = new Map<string, string>();
async function tokenName(address: string) {
  const hit = names.get(address);
  if (hit) return hit;
  const n = String(await token(address).name());
  names.set(address, n);
  return n;
}

/** The EIP-712 message a holder signs to let the desk pull `value` of `tokenAddress` until `deadline`. */
export async function permitRequest(tokenAddress: string, owner: string, value: bigint, deadline: number) {
  const cfg = networkConfig()!;
  const nonce = (await token(tokenAddress).nonces(owner)) as bigint;
  return {
    domain: { name: await tokenName(tokenAddress), version: "1", chainId: CHAIN.chainId, verifyingContract: tokenAddress },
    types: {
      Permit: [
        { name: "owner", type: "address" },
        { name: "spender", type: "address" },
        { name: "value", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "Permit" as const,
    message: { owner, spender: cfg.vault, value: value.toString(), nonce: nonce.toString(), deadline: String(deadline) },
  };
}

/** A permit the holder signed, checked against the message we asked for. */
export function permitFrom(signature: string, value: bigint, deadline: number): PermitArgs {
  const sig = Signature.from(signature);
  return { value, deadline: BigInt(deadline), v: sig.v, r: sig.r, s: sig.s };
}

// ---- ETH price (for gas in the books) ----

let eth = { at: 0, usd: 0 };
export async function ethUsd(): Promise<number> {
  if (eth.usd && Date.now() - eth.at < 10 * 60_000) return eth.usd;
  try {
    const r = await fetch("https://api.coinbase.com/v2/prices/ETH-USD/spot", { signal: AbortSignal.timeout(5_000) });
    const j = (await r.json()) as { data?: { amount?: string } };
    const usd = Number(j.data?.amount);
    if (usd > 0) eth = { at: Date.now(), usd };
  } catch {}
  return eth.usd || 3_000;
}

export async function operatorBalanceEth(): Promise<number | null> {
  const w = operator();
  if (!w) return null;
  return Number(await provider.getBalance(w.address)) / 1e18;
}
