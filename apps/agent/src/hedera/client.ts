import { AccountId, Client, PrivateKey } from "@hashgraph/sdk";
import { deskAccountId, env } from "../config.js";

export const MIRROR = {
  testnet: "https://testnet.mirrornode.hedera.com",
  mainnet: "https://mainnet-public.mirrornode.hedera.com",
} as const;

export const HASHSCAN = (path: string) => `https://hashscan.io/${env.HEDERA_NETWORK}/${path}`;

let client: Client | null = null;

/** Returns a signing client, or null when the desk account isn't funded/configured yet. */
export function deskClient(): Client | null {
  if (client) return client;
  const id = deskAccountId();
  if (!id || !env.DESK_PRIVATE_KEY) return null;
  const c = env.HEDERA_NETWORK === "mainnet" ? Client.forMainnet() : Client.forTestnet();
  c.setOperator(AccountId.fromString(id), PrivateKey.fromStringECDSA(env.DESK_PRIVATE_KEY));
  client = c;
  return c;
}

export async function deskBalanceHbar(): Promise<number | null> {
  const id = deskAccountId() ?? env.DESK_EVM_ADDRESS;
  if (!id) return null;
  const res = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/accounts/${id}`);
  if (!res.ok) return null;
  const a = (await res.json()) as { balance: { balance: number } };
  return a.balance.balance / 1e8;
}

/** Canonical mirror-node form "0.0.x-SSSSSSSSSS-NNNNNNNNN" from either "0.0.x@S.N" or the dashed form. */
export function canonicalTxId(txId: string): string | null {
  const m = txId.trim().match(/^(\d+\.\d+\.\d+)[@-](\d+)[.-](\d+)$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

const MAX_PAYMENT_AGE_SEC = 15 * 60;

/**
 * Verifies a paid assessment on the mirror node. The payment must be a successful CRYPTOTRANSFER,
 * initiated by someone other than the desk, crediting the desk with at least the fee, carrying the
 * exact memo for this mandate, and no older than 15 minutes.
 */
export async function verifyPayment(
  txId: string,
  minHbar: number,
  expectedMemo: string,
): Promise<{ ok: boolean; canonical?: string; payer?: string; amount?: number; reason?: string }> {
  const id = deskAccountId();
  if (!id) return { ok: false, reason: "desk account not created yet" };
  const canonical = canonicalTxId(txId);
  if (!canonical) return { ok: false, reason: "malformed transaction id" };
  const res = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/transactions/${canonical}`);
  if (!res.ok) return { ok: false, canonical, reason: `transaction not found (${res.status})` };
  const body = (await res.json()) as {
    transactions: {
      name: string;
      result: string;
      memo_base64: string;
      consensus_timestamp: string;
      transaction_id: string;
      transfers: { account: string; amount: number }[];
    }[];
  };
  const tx = body.transactions[0];
  if (!tx || tx.result !== "SUCCESS") return { ok: false, canonical, reason: "transaction not successful" };
  if (tx.name !== "CRYPTOTRANSFER") return { ok: false, canonical, reason: "not an HBAR transfer" };
  const payer = tx.transaction_id.split("-")[0];
  if (payer === id) return { ok: false, canonical, reason: "self-payment does not count" };
  const memo = Buffer.from(tx.memo_base64 ?? "", "base64").toString("utf8");
  if (memo !== expectedMemo) return { ok: false, canonical, reason: `memo must be "${expectedMemo}"` };
  const ageSec = Date.now() / 1000 - Number(tx.consensus_timestamp.split(".")[0]);
  if (ageSec > MAX_PAYMENT_AGE_SEC) return { ok: false, canonical, reason: "payment is older than 15 minutes" };
  const credit = tx.transfers.filter((t) => t.account === id && t.amount > 0).reduce((a, t) => a + t.amount, 0);
  const amount = credit / 1e8;
  if (amount < minHbar) return { ok: false, canonical, reason: `paid ${amount} HBAR, need ${minHbar}` };
  return { ok: true, canonical, payer, amount };
}
