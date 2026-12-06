/**
 * Browser wallets (MetaMask, Rabby, Coinbase Wallet, HashPack's EVM mode, any EIP-1193 wallet) on
 * Hedera's EVM side. No SDK: wallets are found with EIP-6963, the chain is added on first use, and
 * the only on-chain call a user ever signs is an ERC-20 `approve` of exactly what the trade needs.
 * The desk then settles the whole swap in one Hedera transaction.
 */

export interface Eip1193 {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, fn: (...a: unknown[]) => void): void;
  removeListener?(event: string, fn: (...a: unknown[]) => void): void;
}
export interface WalletOption { id: string; name: string; icon?: string; provider: Eip1193 }

export interface WalletConfig {
  network: string;
  chainId: number;
  rpcUrl: string;
  explorer: string;
  vault: string;
  vaultEvm: string;
  executionBlocked: string | null;
  tokens: {
    usd: { id: string; symbol: string; decimals: number; evm: string };
    lp: { id: string; symbol: string; decimals: number; evm: string };
    stocks: Record<string, { id: string; symbol: string; decimals: number; evm: string }>;
  };
  fund: { usd: number; hbar: number } | null;
}

/** Every injected wallet that announces itself (EIP-6963), plus a bare window.ethereum as a fallback. */
export function discoverWallets(waitMs = 250): Promise<WalletOption[]> {
  return new Promise((resolve) => {
    const found = new Map<string, WalletOption>();
    const onAnnounce = (e: Event) => {
      const d = (e as CustomEvent<{ info: { uuid: string; name: string; icon: string; rdns: string }; provider: Eip1193 }>).detail;
      if (d?.provider && !found.has(d.info.rdns)) found.set(d.info.rdns, { id: d.info.rdns, name: d.info.name, icon: d.info.icon, provider: d.provider });
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    setTimeout(() => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      const injected = (window as unknown as { ethereum?: Eip1193 & { isMetaMask?: boolean } }).ethereum;
      if (!found.size && injected) found.set("injected", { id: "injected", name: injected.isMetaMask ? "MetaMask" : "Browser wallet", provider: injected });
      resolve([...found.values()]);
    }, waitMs);
  });
}

const hex = (n: number | bigint) => `0x${n.toString(16)}`;

export async function ensureChain(p: Eip1193, cfg: WalletConfig) {
  const want = hex(cfg.chainId);
  const current = (await p.request({ method: "eth_chainId" })) as string;
  if (current?.toLowerCase() === want) return;
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: want }] });
  } catch (e) {
    const code = (e as { code?: number; data?: { originalError?: { code?: number } } }).code ?? (e as { data?: { originalError?: { code?: number } } }).data?.originalError?.code;
    if (code !== 4902 && !/unrecognized|not added|unknown chain/i.test(String((e as Error).message))) throw e;
    await p.request({
      method: "wallet_addEthereumChain",
      params: [{
        chainId: want,
        chainName: cfg.network === "mainnet" ? "Hedera" : "Hedera Testnet",
        nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
        rpcUrls: [cfg.rpcUrl],
        blockExplorerUrls: [cfg.explorer],
      }],
    });
  }
}

export async function requestAddress(p: Eip1193): Promise<string> {
  const accounts = (await p.request({ method: "eth_requestAccounts" })) as string[];
  if (!accounts?.[0]) throw new Error("The wallet didn't share an address.");
  return accounts[0];
}

export async function personalSign(p: Eip1193, address: string, message: string): Promise<string> {
  const data = `0x${Array.from(new TextEncoder().encode(message), (b) => b.toString(16).padStart(2, "0")).join("")}`;
  return (await p.request({ method: "personal_sign", params: [data, address] })) as string;
}

/** ERC-20 approve(spender, units) calldata. */
export function approveData(spender: string, units: bigint): string {
  const addr = spender.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  return `0x095ea7b3${addr}${units.toString(16).padStart(64, "0")}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rpcError = (e: unknown) => {
  const x = e as { message?: string; data?: unknown; error?: { message?: string; data?: unknown } };
  return `${x.message ?? ""} ${JSON.stringify(x.data ?? x.error ?? "")}`;
};

/**
 * Approves the vault to move exactly `units` of `token`, and waits until the approval is final.
 * The relay estimates gas from mirror-node state, which trails a brand-new token association by a
 * few seconds, so an "account not associated" estimate is retried briefly before giving up.
 */
export async function approve(p: Eip1193, from: string, token: string, spender: string, units: bigint, onStage?: (s: "estimating" | "wallet" | "confirming") => void): Promise<string> {
  const tx = { from, to: token, data: approveData(spender, units) };
  onStage?.("estimating");
  let gas: bigint | null = null;
  for (let i = 0; i < 10 && gas === null; i++) {
    try {
      gas = BigInt((await p.request({ method: "eth_estimateGas", params: [tx] })) as string);
    } catch (e) {
      const m = rpcError(e);
      if (/0x0*b8\b|NOT_ASSOCIATED/i.test(m) && i < 9) { await sleep(2_500); continue; }
      if (/INSUFFICIENT_PAYER_BALANCE|insufficient funds/i.test(m)) throw new Error("Your wallet needs a little HBAR to pay the network fee.");
      if (/0x0*b8\b|NOT_ASSOCIATED/i.test(m)) throw new Error("Your account doesn't hold this token yet.");
      gas = 1_000_000n; // let the wallet show the call anyway; it reverts cleanly if something is wrong
    }
  }
  onStage?.("wallet");
  const hash = (await p.request({ method: "eth_sendTransaction", params: [{ ...tx, gas: hex(((gas ?? 1_000_000n) * 12n) / 10n) }] })) as string;
  onStage?.("confirming");
  for (let i = 0; i < 60; i++) {
    const r = (await p.request({ method: "eth_getTransactionReceipt", params: [hash] }).catch(() => null)) as { status?: string } | null;
    if (r?.status) {
      if (r.status !== "0x1") throw new Error("The approval was rejected on-chain.");
      return hash;
    }
    await sleep(1_000);
  }
  throw new Error("The approval is taking longer than usual. Check your wallet, then try again.");
}

export const isUserRejection = (e: unknown) => (e as { code?: number }).code === 4001 || /reject|denied|cancel/i.test(String((e as Error)?.message));

// ---------------------------------------------------------------- desk API with the session token

async function call<T>(path: string, init: RequestInit = {}, token?: string | null): Promise<{ status: number; body: T }> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) },
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as T };
}

export interface WalletMe {
  address: string;
  account: string | null;
  /** Set when the connected wallet is one of the desk's own accounts, which can't trade with itself. */
  deskAccount?: "vault" | "issuer" | null;
  balances: { hbar: number; usd: number; lpShares: number; stocks: Record<string, number> } | null;
  /** Average-cost book of this wallet's trades with the desk. */
  positions?: { symbol: string; tokens: number; costUsd: number; avgPrice: number | null; realizedUsd: number; trades: number }[];
  trades?: { txId: string; symbol: string; side: "buy" | "sell"; tokens: number; price: number; fairValue: number; notionalUsd: number; at: string }[];
  canFund: boolean;
  openOrders?: OpenOrder[];
}
export interface OpenOrder {
  id: string;
  symbol: string;
  side: "buy" | "sell";
  heldUnits: string;
  limitPrice: number | null;
  forOpen: string;
  priceAtPlacing: number;
  status: "placing" | "waiting" | "filling" | "filled" | "refunding" | "refunded" | "cancelled" | "failed";
  createdAt: string;
  escrowTxId?: string;
  fillTxId?: string;
  refundTxId?: string;
  openPrice?: number;
  price?: number;
  tokens?: number;
  usd?: number;
  reason?: string;
  doneAt?: string;
}
export interface Settled {
  ok: boolean;
  reason?: string;
  hashscan?: string;
  fill?: { tokens: number; price: number; notionalUsd: number; symbol: string; side: string; txId: string };
  shares?: number;
  usd?: number;
  navPerShare?: number;
  feeUsd?: number;
}

export const walletApi = {
  config: () => call<WalletConfig>("/api/wallet/config").then((r) => r.body),
  challenge: (address: string) => call<{ nonce: string; message: string; error?: string }>("/api/wallet/challenge", { method: "POST", body: JSON.stringify({ address }) }).then((r) => r.body),
  session: (address: string, nonce: string, signature: string) =>
    call<{ token?: string; account?: string | null; expiresAt?: string; error?: string }>("/api/wallet/session", { method: "POST", body: JSON.stringify({ address, nonce, signature }) }).then((r) => r.body),
  me: (token: string, fresh = false) => call<WalletMe & { error?: string }>(`/api/wallet/me${fresh ? "?fresh=1" : ""}`, {}, token),
  fund: (token: string) => call<{ ok?: boolean; error?: string; usd?: number; hbar?: number; hashscan?: string }>("/api/wallet/fund", { method: "POST" }, token).then((r) => r.body),
  trade: (token: string, body: { symbol: string; side: "buy" | "sell"; sizeUsd?: number; units?: string; minOut?: number }) =>
    call<Settled>("/api/wallet/trade", { method: "POST", body: JSON.stringify(body) }, token).then((r) => r.body),
  openOrder: (token: string, body: { symbol: string; side: "buy" | "sell"; sizeUsd?: number; units?: string; limitPrice?: number | null }) =>
    call<{ ok: boolean; reason?: string; order?: OpenOrder; hashscan?: string }>("/api/wallet/open-orders", { method: "POST", body: JSON.stringify(body) }, token).then((r) => r.body),
  cancelOpenOrder: (token: string, id: string) =>
    call<{ ok: boolean; reason?: string; order?: OpenOrder; hashscan?: string }>(`/api/wallet/open-orders/${id}/cancel`, { method: "POST" }, token).then((r) => r.body),
  deposit: (token: string, usdUnits: number) => call<Settled>("/api/wallet/deposit", { method: "POST", body: JSON.stringify({ usdUnits }) }, token).then((r) => r.body),
  withdraw: (token: string, lpUnits: number) => call<Settled>("/api/wallet/withdraw", { method: "POST", body: JSON.stringify({ lpUnits }) }, token).then((r) => r.body),
};
