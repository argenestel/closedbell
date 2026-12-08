/**
 * Browser-wallet API (MetaMask, Rabby, Coinbase Wallet, any EIP-1193 wallet on Base):
 *   GET  /api/wallet/config      chain, RPC, vault and token addresses
 *   POST /api/wallet/challenge   {address} → message to sign (free, moves nothing)
 *   POST /api/wallet/session     {address, nonce, signature} → session token
 *   GET  /api/wallet/me          balances for the signed-in wallet
 *   POST /api/wallet/fund        testnet: 1,000 cbUSD once a day
 *   POST /api/wallet/permit      {token: "usd" | "lp" | SYMBOL, units} → EIP-712 permit to sign (free, moves nothing)
 *   POST /api/wallet/trade       {symbol, side, sizeUsd | units, minOut, permit}
 *   POST /api/wallet/open-orders {symbol, side, sizeUsd | units, limitPrice?, permit}: fills at the next open
 *   POST /api/wallet/open-orders/:id/cancel   refunds a waiting order
 *   POST /api/wallet/deposit     {usdUnits, permit}
 *   POST /api/wallet/withdraw    {lpUnits, permit}
 * A permit is {signature, value, deadline}: the holder lets the desk contract pull exactly `value` units once.
 * The desk sends every transaction and pays the gas, so a wallet needs no ETH.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Hono } from "hono";
import { z } from "zod";
import { balancesOf, invalidateBalances } from "../chain/balances.js";
import { env, executionBlocked, networkConfig } from "../config.js";
import { CHAIN, operator, permitRequest, send, token, txUrl } from "../base/chain.js";
import { liveQuote } from "../dealer/desk.js";
import { pullFill, type SignedPermit } from "../dealer/fill.js";
import { cancelOpenOrder, ordersFor, placeOpenOrder } from "../dealer/open-orders.js";
import { fillsFor } from "../dealer/pnl.js";
import { SYMBOLS } from "../market/reference.js";
import { pullDeposit, pullWithdraw } from "../vault/flows.js";
import { accountOf, challenge, openSession, sessionAddress } from "./session.js";

const FUND_USD = 1_000;
const FUND_WINDOW_MS = 24 * 3_600_000;
const PERMIT_TTL_SEC = 20 * 60;
const fundFile = resolve(import.meta.dirname, `../../data/wallet-fund-${env.NETWORK}.json`);
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
const testnet = () => env.NETWORK === "base-sepolia";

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

const Permit = z.object({
  signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/),
  value: z.string().regex(/^\d{1,40}$/),
  deadline: z.number().int().positive(),
});

const Trade = z.object({
  symbol: z.enum(SYMBOLS),
  side: z.enum(["buy", "sell"]),
  sizeUsd: z.number().positive().max(10_000).optional(),
  units: z.string().regex(/^\d{1,18}$/).optional(),
  minOut: z.number().nonnegative().optional(),
  permit: Permit.optional(),
});

const OpenOrder = z.object({
  symbol: z.enum(SYMBOLS),
  side: z.enum(["buy", "sell"]),
  sizeUsd: z.number().positive().max(10_000).optional(),
  units: z.string().regex(/^\d{1,18}$/).optional(),
  limitPrice: z.number().positive().nullable().optional(),
  permit: Permit.optional(),
});

const PermitAsk = z.object({ token: z.string().min(2).max(8), units: z.string().regex(/^\d{1,40}$/) });
const Flow = z.object({ usdUnits: z.number().int().positive().optional(), lpUnits: z.number().int().positive().optional(), permit: Permit.optional() });

export function walletRoutes(app: Hono) {
  async function signedIn(auth: string | undefined) {
    const address = sessionAddress(auth);
    if (!address) return { error: "sign in with your wallet first" as const };
    return { address, account: await accountOf(address) };
  }

  app.get("/api/wallet/config", async (c) => {
    const cfg = networkConfig();
    if (!cfg) return c.json({ error: "network config missing" }, 503);
    const withEvm = <T extends { id: string }>(t: T) => ({ ...t, evm: t.id });
    return c.json({
      network: env.NETWORK,
      chainId: CHAIN.chainId,
      chainName: CHAIN.name,
      rpcUrl: CHAIN.rpc, // the public endpoint; the desk's own provider stays private
      explorer: CHAIN.explorer,
      vault: cfg.vault,
      vaultEvm: cfg.vault,
      operator: cfg.operator,
      executionBlocked: executionBlocked(cfg),
      tokens: {
        usd: withEvm(cfg.tokens.usd),
        lp: withEvm(cfg.tokens.lp),
        stocks: Object.fromEntries(Object.entries(cfg.tokens.stocks).map(([s, t]) => [s, withEvm(t)])),
      },
      fund: testnet() ? { usd: FUND_USD } : null,
      gasless: true,
    });
  });

  app.post("/api/wallet/permit", async (c) => {
    const who = await signedIn(c.req.header("authorization"));
    if ("error" in who) return c.json(who, 401);
    const cfg = networkConfig();
    if (!cfg) return c.json({ error: "network config missing" }, 503);
    const b = PermitAsk.safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ error: "send {token: \"usd\" | \"lp\" | SYMBOL, units}" }, 400);
    const t = b.data.token === "usd" ? cfg.tokens.usd : b.data.token === "lp" ? cfg.tokens.lp : cfg.tokens.stocks[b.data.token.toUpperCase()];
    if (!t) return c.json({ error: "unknown token" }, 400);
    const deadline = Math.floor(Date.now() / 1000) + PERMIT_TTL_SEC;
    try {
      return c.json({ token: t.symbol, value: b.data.units, deadline, typedData: await permitRequest(t.id, who.address, BigInt(b.data.units), deadline) });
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
      deskAccount: account && cfg ? (account.toLowerCase() === cfg.vault.toLowerCase() ? "vault" : account.toLowerCase() === cfg.operator.toLowerCase() ? "operator" : null) : null,
      balances: account ? await balancesOf(account, { fresh: c.req.query("fresh") === "1" }) : null,
      positions: account ? positionsOf(account) : [],
      trades: account ? fillsFor(account).slice(-20).reverse() : [],
      openOrders: account ? ordersFor(account) : [],
      canFund: testnet() && Date.now() - funded > FUND_WINDOW_MS,
    });
  });

  app.post("/api/wallet/fund", async (c) => {
    const who = await signedIn(c.req.header("authorization"));
    if ("error" in who) return c.json(who, 401);
    if (!testnet()) return c.json({ error: "test funds are testnet-only" }, 400);
    const cfg = networkConfig();
    if (!cfg || !operator()) return c.json({ error: "test funds are not configured" }, 503);
    if ([cfg.vault, cfg.operator].some((a) => a.toLowerCase() === who.address.toLowerCase())) return c.json({ error: "this wallet is one of the desk's own addresses" }, 400);
    const log = readFunded();
    const key = who.address.toLowerCase();
    if (Date.now() - (log[key] ?? 0) < FUND_WINDOW_MS) return c.json({ error: "this wallet already got test funds today" }, 429);
    log[key] = Date.now(); // claim before sending so concurrent requests can't double up
    mkdirSync(dirname(fundFile), { recursive: true });
    writeFileSync(fundFile, JSON.stringify(log, null, 1));
    try {
      const units = BigInt(FUND_USD) * 10n ** BigInt(cfg.tokens.usd.decimals);
      const sent = await send(`faucet ${who.address}`, (o) => token(cfg.tokens.usd.id, operator()!).mint(who.address, units, o));
      invalidateBalances(who.address);
      return c.json({ ok: true, usd: FUND_USD, txId: sent.hash, txUrl: txUrl(sent.hash) });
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
    if (!account) return c.json({ ok: false, reason: "invalid wallet address" }, 400);
    const b = Trade.safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ ok: false, reason: "send {symbol, side, sizeUsd (buy) or units (sell)}" }, 400);
    const { symbol, side, minOut } = b.data;
    const permit = b.data.permit as SignedPermit | undefined;
    try {
      if (side === "buy") {
        if (!b.data.sizeUsd) return c.json({ ok: false, reason: "send sizeUsd" }, 400);
        const q = await liveQuote(symbol, "buy", b.data.sizeUsd);
        if (!q.ok || !q.quoteId) return c.json({ ok: false, reason: q.reasons.join("; ") || "no quote", quote: q }, 409);
        if (minOut !== undefined && q.tokens < minOut) return c.json({ ok: false, reason: "the price moved past your limit; review the new price", quote: q }, 409);
        const r = await pullFill(q.quoteId, account, { permit });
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
      const r = await pullFill(q.quoteId, account, { sellUnits: units, permit });
      return c.json({ ...r, quote: q }, r.ok ? 200 : 409);
    } catch (e) {
      return c.json({ ok: false, reason: reason(e) }, 502);
    }
  });

  app.post("/api/wallet/open-orders", async (c) => {
    const who = await signedIn(c.req.header("authorization"));
    if ("error" in who) return c.json({ ok: false, reason: who.error }, 401);
    const account = who.account ?? (await accountOf(who.address, { fresh: true }));
    if (!account) return c.json({ ok: false, reason: "invalid wallet address" }, 400);
    const b = OpenOrder.safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ ok: false, reason: "send {symbol, side, sizeUsd (buy) or units (sell), limitPrice?}" }, 400);
    const cfg = networkConfig();
    if (!cfg) return c.json({ ok: false, reason: "not configured" }, 503);
    const { symbol, side, sizeUsd, limitPrice } = b.data;
    const units = side === "buy" ? BigInt(Math.round((sizeUsd ?? 0) * 10 ** cfg.tokens.usd.decimals)) : BigInt(b.data.units ?? "0");
    if (units <= 0n) return c.json({ ok: false, reason: side === "buy" ? "send sizeUsd" : "send units" }, 400);
    try {
      const order = await placeOpenOrder({ account, symbol, side, units, limitPrice: limitPrice ?? null, permit: b.data.permit as SignedPermit | undefined });
      return c.json({ ok: true, order, txUrl: order.escrowTxId ? txUrl(order.escrowTxId) : null });
    } catch (e) {
      return c.json({ ok: false, reason: reason(e) }, 409);
    }
  });

  app.post("/api/wallet/open-orders/:id/cancel", async (c) => {
    const who = await signedIn(c.req.header("authorization"));
    if ("error" in who) return c.json({ ok: false, reason: who.error }, 401);
    const account = who.account ?? (await accountOf(who.address, { fresh: true }));
    if (!account) return c.json({ ok: false, reason: "invalid wallet address" }, 400);
    try {
      const order = await cancelOpenOrder(c.req.param("id"), account);
      return c.json({ ok: true, order, txUrl: order.refundTxId ? txUrl(order.refundTxId) : null });
    } catch (e) {
      return c.json({ ok: false, reason: reason(e) }, 409);
    }
  });

  for (const kind of ["deposit", "withdraw"] as const) {
    app.post(`/api/wallet/${kind}`, async (c) => {
      const who = await signedIn(c.req.header("authorization"));
      if ("error" in who) return c.json({ ok: false, reason: who.error }, 401);
      const b = Flow.safeParse(await c.req.json().catch(() => null));
      if (!b.success) return c.json({ ok: false, reason: kind === "deposit" ? "send {usdUnits, permit}" : "send {lpUnits, permit}" }, 400);
      const permit = b.data.permit as SignedPermit | undefined;
      try {
        const r = kind === "deposit" ? await pullDeposit(who.address, Number(b.data.usdUnits), permit) : await pullWithdraw(who.address, Number(b.data.lpUnits), permit);
        return c.json({ ok: true, ...r, txUrl: txUrl(r.txId) });
      } catch (e) {
        return c.json({ ok: false, reason: reason(e) }, 409);
      }
    });
  }
}
