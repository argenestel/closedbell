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

/** Verifies an incoming HBAR payment to the desk via the mirror node (used for paid assessments). */
export async function verifyPayment(txId: string, minHbar: number): Promise<{ ok: boolean; payer?: string; amount?: number; reason?: string }> {
  const id = deskAccountId();
  if (!id) return { ok: false, reason: "desk account not created yet" };
  // mirror node expects 0.0.x-SSSSSSSSSS-NNNNNNNNN
  const norm = txId.replace("@", "-").replace(/\.(\d+)$/, "-$1");
  const res = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/transactions/${norm}`);
  if (!res.ok) return { ok: false, reason: `transaction not found (${res.status})` };
  const body = (await res.json()) as {
    transactions: { result: string; transfers: { account: string; amount: number }[]; transaction_id: string }[];
  };
  const tx = body.transactions[0];
  if (!tx || tx.result !== "SUCCESS") return { ok: false, reason: "transaction not successful" };
  const credit = tx.transfers.find((t) => t.account === id && t.amount > 0);
  const payer = tx.transfers.find((t) => t.amount < 0)?.account;
  const amount = (credit?.amount ?? 0) / 1e8;
  if (amount < minHbar) return { ok: false, reason: `paid ${amount} HBAR, need ${minHbar}` };
  if (payer === id) return { ok: false, reason: "self-payment does not count" };
  return { ok: true, payer, amount };
}
