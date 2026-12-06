/**
 * Live testnet check of orders for the open, through the public API like the browser does: the alpha taker
 * signs in, approves the vault for $15 of cbUSD, places a buy for the next open (money moves to escrow),
 * sees it on /me, then cancels and gets the money back. Pass --keep to leave the order waiting for the open.
 */
import { AccountAllowanceApproveTransaction, AccountId, Client } from "@hashgraph/sdk";
import { Wallet } from "ethers";
import { env, networkConfig } from "../src/config.js";
import { MIRROR, parseKey } from "../src/hedera/client.js";

const BASE = process.env.CLOSEDBELL_URL ?? "https://closedbell.tail1be00b.ts.net";
const SIZE = Number(process.env.SIZE_USD ?? 15);
const SYMBOL = process.env.SYMBOL ?? "AAPL";
if (env.HEDERA_NETWORK !== "testnet") throw new Error("testnet only");
const cfg = networkConfig()!;
const alpha = cfg.takers?.alpha;
const raw = process.env.TAKER_ALPHA_PRIVATE_KEY;
if (!alpha || !raw || !cfg.escrow) throw new Error("alpha taker, its key and the escrow account are required");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;
async function json(path: string, init: { method?: string; body?: string; token?: string } = {}): Promise<{ status: number; body: Body }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  const res = await fetch(BASE + path, { method: init.method ?? "GET", body: init.body, headers });
  return { status: res.status, body: (await res.json()) as Body };
}
async function usdOf(account: string): Promise<number> {
  const r = await fetch(`${MIRROR.testnet}/api/v1/accounts/${account}/tokens?token.id=${cfg.tokens.usd.id}`);
  const t = ((await r.json()) as { tokens: { balance: number }[] }).tokens[0];
  return (t?.balance ?? 0) / 10 ** cfg.tokens.usd.decimals;
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const key = parseKey(raw);
const wallet = new Wallet("0x" + Buffer.from(key.toBytesRaw()).toString("hex"));
const ch = await json("/api/wallet/challenge", { method: "POST", body: JSON.stringify({ address: wallet.address }) });
const sig = await wallet.signMessage(ch.body.message);
const session = await json("/api/wallet/session", { method: "POST", body: JSON.stringify({ address: wallet.address, nonce: ch.body.nonce, signature: sig }) });
if (!session.body.token) throw new Error("sign-in failed: " + JSON.stringify(session.body));
const token = session.body.token as string;
console.log(`signed in as ${wallet.address} (${session.body.account})`);

const client = Client.forTestnet().setOperator(AccountId.fromString(alpha), key);
const units = Math.round(SIZE * 10 ** cfg.tokens.usd.decimals);
await (await new AccountAllowanceApproveTransaction().approveTokenAllowance(cfg.tokens.usd.id, alpha, cfg.vault, units).execute(client)).getReceipt(client);
console.log(`approved the vault for ${SIZE} cbUSD`);

const before = { alpha: await usdOf(alpha), escrow: await usdOf(cfg.escrow) };
const placed = await json("/api/wallet/open-orders", { method: "POST", token, body: JSON.stringify({ symbol: SYMBOL, side: "buy", sizeUsd: SIZE }) });
if (!placed.body.ok) throw new Error(`place failed (${placed.status}): ${placed.body.reason}`);
const order = placed.body.order;
console.log(`placed ${order.id}: buy $${SIZE} of m${SYMBOL} at the open ${order.forOpen}, status ${order.status}, hold ${placed.body.hashscan}`);
await pause(6000);
const held = { alpha: await usdOf(alpha), escrow: await usdOf(cfg.escrow) };
console.log(`cbUSD alpha ${before.alpha} -> ${held.alpha}, escrow ${before.escrow} -> ${held.escrow}`);
const me = await json("/api/wallet/me", { token });
console.log(`on /me: ${me.body.openOrders.filter((o: Body) => o.status === "waiting").length} waiting`);

if (!process.argv.includes("--keep")) {
  const cancelled = await json(`/api/wallet/open-orders/${order.id}/cancel`, { method: "POST", token });
  if (!cancelled.body.ok) throw new Error("cancel failed: " + cancelled.body.reason);
  console.log(`cancelled: status ${cancelled.body.order.status}, refund ${cancelled.body.hashscan}`);
  await pause(6000);
  console.log(`cbUSD alpha now ${await usdOf(alpha)}, escrow ${await usdOf(cfg.escrow)}`);
}
client.close();
process.exit(0);
