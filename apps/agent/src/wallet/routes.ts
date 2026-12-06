/**
 * Browser-wallet API (MetaMask, Rabby, any EIP-1193 wallet on Hedera's EVM side):
 *   GET  /api/wallet/config      chain, RPC, vault and token EVM addresses
 *   POST /api/wallet/challenge   {address} → message to sign (free, moves nothing)
 *   POST /api/wallet/session     {address, nonce, signature} → session token
 *   GET  /api/wallet/me          balances for the signed-in wallet
 *   POST /api/wallet/fund        testnet: 1,000 cbUSD + HBAR for fees (creates the Hedera account)
 *   POST /api/wallet/trade       {symbol, side, sizeUsd | units, minOut} after approving the vault
 *   POST /api/wallet/open-orders {symbol, side, sizeUsd | units, limitPrice?} after approving the vault: fills at the next open
 *   POST /api/wallet/open-orders/:id/cancel   refunds a waiting order
 *   POST /api/wallet/deposit     {usdUnits} after approving cbUSD
 *   POST /api/wallet/withdraw    {lpUnits} after approving cbLP
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { AccountId, Hbar, TokenId, TransferTransaction } from "@hashgraph/sdk";
import type { Hono } from "hono";
import { z } from "zod";
import { balancesOf, invalidateBalances } from "../chain/balances.js";
import { env, executionBlocked, networkConfig } from "../config.js";
import { liveQuote } from "../dealer/desk.js";
import { pullFill } from "../dealer/fill.js";
import { cancelOpenOrder, ordersFor, placeOpenOrder } from "../dealer/open-orders.js";
import { fillsFor } from "../dealer/pnl.js";
import { issuerClient, MIRROR } from "../hedera/client.js";
import { SYMBOLS } from "../market/reference.js";
import { pullDeposit, pullWithdraw } from "../vault/pull.js";
import { accountOf, challenge, openSession, sessionAddress } from "./session.js";

const CHAIN = { testnet: { chainId: 296, rpcUrl: "https://testnet.hashio.io/api" }, mainnet: { chainId: 295, rpcUrl: "https://mainnet.hashio.io/api" } } as const;
const FUND_USD = 1_000;
const FUND_HBAR = 20;
const FUND_WINDOW_MS = 24 * 3_600_000;
const fundFile = resolve(import.meta.dirname, "../../data/wallet-fund.json");

const tokenEvm = (id: string) => `0x${TokenId.fromString(id).toSolidityAddress()}`;
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

let vaultEvm: string | null = null;
async function vaultEvmAddress(vault: string): Promise<string> {
  if (vaultEvm) return vaultEvm;
  const res = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/accounts/${vault}?transactions=false`);
  if (!res.ok) throw new Error(`mirror node ${res.status}`);
  // Approvals must name the vault by its EVM alias; the account-number form is rejected as a spender.
  vaultEvm = ((await res.json()) as { evm_address: string }).evm_address;
  return vaultEvm;
}

/** Average-cost book of one account's trades with the desk: what its remaining tokens cost, and what selling realised. */
function positionsOf(account: string) {
  const book: Record<string, { tokens: number; costUsd: number; realizedUsd: number; trades: number }> = {};
  for (const f of fillsFor(account)) {
    const p = (book[f.symbol] ??= { tokens: 0, costUsd: 0, realizedUsd: 0, trades: 0 });
    p.trades++;
    if (f.side === "buy") { p.tokens += f.tokens; p.costUsd += f.notionalUsd; continue; }
    const avg = p.tokens > 0 ? p.costUsd / p.tokens : f.price;
    const sold = Math.min(f.tokens, p.tokens);
    p.realizedUsd += f.notionalUsd - avg * f.tokens;
    p.costUsd -= avg * sold;
    p.tokens -= sold;
  }
  const r = (x: number, d = 6) => Math.round(x * 10 ** d) / 10 ** d;
  return Object.entries(book).map(([symbol, p]) => ({
    symbol, tokens: r(p.tokens, 8), costUsd: r(p.costUsd), avgPrice: p.tokens > 1e-9 ? r(p.costUsd / p.tokens, 4) : null, realizedUsd: r(p.realizedUsd), trades: p.trades,
  }));
}

function readFunded(): Record<string, number> {
  return existsSync(fundFile) ? (JSON.parse(readFileSync(fundFile, "utf8")) as Record<string, number>) : {};
}

const Trade = z.object({
  symbol: z.enum(SYMBOLS),
  side: z.enum(["buy", "sell"]),
  sizeUsd: z.number().positive().max(10_000).optional(),
  units: z.string().regex(/^\d{1,18}$/).optional(),
  minOut: z.number().nonnegative().optional(),
});

const OpenOrder = z.object({
  symbol: z.enum(SYMBOLS),
  side: z.enum(["buy", "sell"]),
  sizeUsd: z.number().positive().max(10_000).optional(),
  units: z.string().regex(/^\d{1,18}$/).optional(),
  limitPrice: z.number().positive().nullable().optional(),
});

export function walletRoutes(app: Hono) {
  async function signedIn(auth: string | undefined) {
    const address = sessionAddress(auth);
    if (!address) return { error: "sign in with your wallet first" as const };
    return { address, account: await accountOf(address) };
  }

  app.get("/api/wallet/config", async (c) => {
    const cfg = networkConfig();
    if (!cfg) return c.json({ error: "network config missing" }, 503);
    try {
      return c.json({
        network: env.HEDERA_NETWORK,
        ...CHAIN[env.HEDERA_NETWORK],
        explorer: `https://hashscan.io/${env.HEDERA_NETWORK}`,
        vault: cfg.vault,
        vaultEvm: await vaultEvmAddress(cfg.vault),
        executionBlocked: executionBlocked(cfg),
        tokens: {
          usd: { ...cfg.tokens.usd, evm: tokenEvm(cfg.tokens.usd.id) },
          lp: { ...cfg.tokens.lp, evm: tokenEvm(cfg.tokens.lp.id) },
          stocks: Object.fromEntries(Object.entries(cfg.tokens.stocks).map(([s, t]) => [s, { ...t, evm: tokenEvm(t.id) }])),
        },
        fund: env.HEDERA_NETWORK === "testnet" ? { usd: FUND_USD, hbar: FUND_HBAR } : null,
      });
    } catch (e) {
      return c.json({ error: reason(e) }, 502);
    }
  });

  app.post("/api/wallet/challenge", async (c) => {
    const { address } = ((await c.req.json().catch(() => ({}))) ?? {}) as { address?: string };
    try {
      const origin = c.req.header("origin") ?? process.env.PUBLIC_URL ?? "closedbell";
      return c.json(challenge(String(address ?? ""), origin));
    } catch (e) {
      return c.json({ error: reason(e) }, 400);
    }
  });

  app.post("/api/wallet/session", async (c) => {
    const b = ((await c.req.json().catch(() => ({}))) ?? {}) as { address?: string; nonce?: string; signature?: string };
    try {
      const s = openSession(String(b.address ?? ""), String(b.nonce ?? ""), String(b.signature ?? ""));
      return c.json({ ...s, account: await accountOf(s.address, { fresh: true }) });
    } catch (e) {
      return c.json({ error: reason(e) }, 401);
    }
  });

  app.get("/api/wallet/me", async (c) => {
    const who = await signedIn(c.req.header("authorization"));
    if ("error" in who) return c.json(who, 401);
    const account = who.account ?? (await accountOf(who.address, { fresh: true }));
    const funded = readFunded()[who.address.toLowerCase()] ?? 0;
    const cfg = networkConfig();
    return c.json({
      address: who.address,
      account,
      // The desk's own accounts can't trade or deposit against themselves; the app says so up front.
      deskAccount: account && cfg ? (account === cfg.vault ? "vault" : account === cfg.issuer ? "issuer" : null) : null,
      balances: account ? await balancesOf(account, { fresh: c.req.query("fresh") === "1" }) : null,
      positions: account ? positionsOf(account) : [],
      trades: account ? fillsFor(account).slice(-20).reverse() : [],
      openOrders: account ? ordersFor(account) : [],
      canFund: env.HEDERA_NETWORK === "testnet" && Date.now() - funded > FUND_WINDOW_MS,
    });
  });

  app.post("/api/wallet/fund", async (c) => {
    const who = await signedIn(c.req.header("authorization"));
    if ("error" in who) return c.json(who, 401);
    if (env.HEDERA_NETWORK !== "testnet") return c.json({ error: "test funds are testnet-only" }, 400);
    const cfg = networkConfig();
    if (cfg && (who.account === cfg.vault || who.account === cfg.issuer)) return c.json({ error: "this wallet is one of the desk's own accounts" }, 400);
    const client = issuerClient();
    if (!cfg || !client) return c.json({ error: "test funds are not configured" }, 503);
    const log = readFunded();
    const key = who.address.toLowerCase();
    if (Date.now() - (log[key] ?? 0) < FUND_WINDOW_MS) return c.json({ error: "this wallet already got test funds today" }, 429);
    log[key] = Date.now(); // claim before sending so concurrent requests can't double up
    mkdirSync(dirname(fundFile), { recursive: true });
    writeFileSync(fundFile, JSON.stringify(log, null, 1));
    try {
      // Sending to the EVM alias creates the Hedera account (with automatic token association) if needed.
      const to = who.account ? AccountId.fromString(who.account) : AccountId.fromEvmAddress(0, 0, who.address);
      const units = FUND_USD * 10 ** cfg.tokens.usd.decimals;
      const tx = await new TransferTransaction()
        .addHbarTransfer(cfg.issuer, new Hbar(-FUND_HBAR)).addHbarTransfer(to, new Hbar(FUND_HBAR))
        .addTokenTransfer(cfg.tokens.usd.id, cfg.issuer, -units).addTokenTransfer(cfg.tokens.usd.id, to, units)
        .setTransactionMemo("closedbell:faucet")
        .execute(client);
      await tx.getReceipt(client);
      if (who.account) invalidateBalances(who.account);
      const txId = tx.transactionId.toString();
      return c.json({ ok: true, usd: FUND_USD, hbar: FUND_HBAR, txId, hashscan: `https://hashscan.io/${env.HEDERA_NETWORK}/transaction/${txId}` });
    } catch (e) {
      delete log[key];
      writeFileSync(fundFile, JSON.stringify(log, null, 1));
      return c.json({ error: reason(e) }, 502);
    }
  });

  app.post("/api/wallet/trade", async (c) => {
    const who = await signedIn(c.req.header("authorization"));
    if ("error" in who) return c.json({ ok: false, reason: who.error }, 401);
    const account = who.account ?? (await accountOf(who.address, { fresh: true }));
    if (!account) return c.json({ ok: false, reason: "this wallet has no Hedera account yet; add test funds first" }, 400);
    const b = Trade.safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ ok: false, reason: "send {symbol, side, sizeUsd (buy) or units (sell)}" }, 400);
    const { symbol, side, minOut } = b.data;
    try {
      if (side === "buy") {
        if (!b.data.sizeUsd) return c.json({ ok: false, reason: "send sizeUsd" }, 400);
        const q = await liveQuote(symbol, "buy", b.data.sizeUsd);
        if (!q.ok || !q.quoteId) return c.json({ ok: false, reason: q.reasons.join("; ") || "no quote", quote: q }, 409);
        if (minOut !== undefined && q.tokens < minOut) return c.json({ ok: false, reason: "the price moved past your limit; review the new price", quote: q }, 409);
        const r = await pullFill(q.quoteId, account);
        return c.json(r.ok ? { ...r, quote: q } : { ...r, quote: q }, r.ok ? 200 : 409);
      }
      const decimals = networkConfig()!.tokens.stocks[symbol]!.decimals;
      const units = BigInt(b.data.units ?? "0");
      if (units <= 0n) return c.json({ ok: false, reason: "send units" }, 400);
      const tokens = Number(units) / 10 ** decimals;
      // Size the firm quote at roughly what the tokens fetch, then settle the exact units at its bid.
      const probe = await liveQuote(symbol, "sell", 1);
      const bid = probe.ok ? probe.price : null;
      if (!bid) return c.json({ ok: false, reason: probe.reasons.join("; ") || "no quote", quote: probe }, 409);
      const q = await liveQuote(symbol, "sell", Math.min(10_000, tokens * bid));
      if (!q.ok || !q.quoteId) return c.json({ ok: false, reason: q.reasons.join("; ") || "no quote", quote: q }, 409);
      if (minOut !== undefined && tokens * q.price < minOut) return c.json({ ok: false, reason: "the price moved past your limit; review the new price", quote: q }, 409);
      const r = await pullFill(q.quoteId, account, { sellUnits: units });
      return c.json({ ...r, quote: q }, r.ok ? 200 : 409);
    } catch (e) {
      return c.json({ ok: false, reason: reason(e) }, 502);
    }
  });

  app.post("/api/wallet/open-orders", async (c) => {
    const who = await signedIn(c.req.header("authorization"));
    if ("error" in who) return c.json({ ok: false, reason: who.error }, 401);
    const account = who.account ?? (await accountOf(who.address, { fresh: true }));
    if (!account) return c.json({ ok: false, reason: "this wallet has no Hedera account yet; add test funds first" }, 400);
    const b = OpenOrder.safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ ok: false, reason: "send {symbol, side, sizeUsd (buy) or units (sell), limitPrice?}" }, 400);
    const cfg = networkConfig();
    if (!cfg) return c.json({ ok: false, reason: "not configured" }, 503);
    const { symbol, side, sizeUsd, limitPrice } = b.data;
    const units = side === "buy" ? BigInt(Math.round((sizeUsd ?? 0) * 10 ** cfg.tokens.usd.decimals)) : BigInt(b.data.units ?? "0");
    if (units <= 0n) return c.json({ ok: false, reason: side === "buy" ? "send sizeUsd" : "send units" }, 400);
    try {
      const order = await placeOpenOrder({ account, symbol, side, units, limitPrice: limitPrice ?? null });
      return c.json({ ok: true, order, hashscan: `https://hashscan.io/${env.HEDERA_NETWORK}/transaction/${order.escrowTxId}` });
    } catch (e) {
      return c.json({ ok: false, reason: reason(e) }, 409);
    }
  });

  app.post("/api/wallet/open-orders/:id/cancel", async (c) => {
    const who = await signedIn(c.req.header("authorization"));
    if ("error" in who) return c.json({ ok: false, reason: who.error }, 401);
    const account = who.account ?? (await accountOf(who.address, { fresh: true }));
    if (!account) return c.json({ ok: false, reason: "no Hedera account" }, 400);
    try {
      const order = await cancelOpenOrder(c.req.param("id"), account);
      return c.json({ ok: true, order, hashscan: `https://hashscan.io/${env.HEDERA_NETWORK}/transaction/${order.refundTxId}` });
    } catch (e) {
      return c.json({ ok: false, reason: reason(e) }, 409);
    }
  });

  for (const kind of ["deposit", "withdraw"] as const) {
    app.post(`/api/wallet/${kind}`, async (c) => {
      const who = await signedIn(c.req.header("authorization"));
      if ("error" in who) return c.json({ ok: false, reason: who.error }, 401);
      const account = who.account ?? (await accountOf(who.address, { fresh: true }));
      if (!account) return c.json({ ok: false, reason: "this wallet has no Hedera account yet; add test funds first" }, 400);
      const b = ((await c.req.json().catch(() => ({}))) ?? {}) as { usdUnits?: number; lpUnits?: number };
      try {
        const r = kind === "deposit" ? await pullDeposit(account, Number(b.usdUnits)) : await pullWithdraw(account, Number(b.lpUnits));
        return c.json({ ok: true, ...r, hashscan: `https://hashscan.io/${env.HEDERA_NETWORK}/transaction/${r.txId}` });
      } catch (e) {
        return c.json({ ok: false, reason: reason(e) }, 409);
      }
    });
  }
}
