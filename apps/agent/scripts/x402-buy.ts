/**
 * Pays for one ClosedBell desk signal over x402, as any outside agent would.
 *   BUYER_ACCOUNT_ID / BUYER_PRIVATE_KEY   the paying account (defaults to the taker-alpha test account)
 *   CLOSEDBELL_URL                         the desk (default http://localhost:8787)
 *   pnpm --filter @closedbell/agent x402:buy AAPL
 */
import { x402Client } from "@x402/core/client";
import { decodePaymentResponseHeader } from "@x402/core/http";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import "../src/config.js";

const symbol = (process.argv[2] ?? "AAPL").toUpperCase();
const base = process.env.CLOSEDBELL_URL ?? "http://localhost:8787";
const account = process.env.BUYER_ACCOUNT_ID ?? process.env.TAKER_ALPHA_ACCOUNT_ID;
const raw = process.env.BUYER_PRIVATE_KEY ?? process.env.TAKER_ALPHA_PRIVATE_KEY;
if (!account || !raw) throw new Error("set BUYER_ACCOUNT_ID and BUYER_PRIVATE_KEY");
const key = raw.startsWith("30") && raw.length > 70 ? PrivateKey.fromStringDer(raw) : PrivateKey.fromStringECDSA(raw);
const network = process.env.HEDERA_NETWORK === "mainnet" ? "hedera:mainnet" : "hedera:testnet";

const client = x402Client.fromConfig({
  schemes: [{ network, client: new ExactHederaScheme(createClientHederaSigner(account, key, { network })) }],
  spendControls: { allowedAssets: [{ network, asset: "0.0.0", maxAmountPerPayment: "10000000" }] }, // 0.1 HBAR cap
});
const pay = wrapFetchWithPayment(fetch, client);

const res = await pay(`${base}/api/x402/signal/${symbol}`);
const header = res.headers.get("payment-response");
const settle = header ? decodePaymentResponseHeader(header) : null;
console.log(res.status, JSON.stringify(await res.json(), null, 1));
if (settle) console.log(`paid, tx ${settle.transaction} (https://hashscan.io/${network.split(":")[1]}/transaction/${settle.transaction})`);
