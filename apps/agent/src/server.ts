/**
 * ClosedBell HTTP API.
 *   GET  /api/desk              identity, network, balance, fee, topic
 *   GET  /api/market            four-clock session report for every symbol
 *   GET  /api/market/:symbol
 *   GET  /api/tape              HCS decision tape (mirror node) + recent local jobs
 *   GET  /api/books             operating book (real) and strategy book (simulated)
 *   GET  /api/scenarios         staged demo scenarios
 *   POST /api/scenarios/:id     run a scenario through the full pipeline (labelled replay, free)
 *   GET  /api/dealer            live two-sided quotes per symbol, inventory, limits
 *   POST /api/quote             firm, signed, expiring quote for a taker (buy/sell, size in USD)
 *   POST /api/preview           free: what the desk would do now (rule policy, nothing recorded)
 *   POST /api/assess            paid: 402 with payment instructions until X-Payment-Tx verifies
 */
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { deskAccountId, env, networkConfig } from "./config.js";
import { canonicalTxId, deskBalanceHbar, HASHSCAN, verifyPayment } from "./hedera/client.js";
import { readTape } from "./hedera/hcs.js";
import { hasTx, recordOperating, summary } from "./ledger/books.js";
import { sessionReport } from "./market/clocks.js";
import { referenceStatus, SYMBOLS, type Symbol } from "./market/reference.js";
import { SCENARIOS, scenarioMandate, type ScenarioId } from "./desk/scenarios.js";
import { recentJobs, runJob } from "./desk/service.js";
import { Mandate } from "./desk/types.js";
import { decideByPolicy } from "./desk/policy.js";
import { buildView, syntheticDepth } from "./desk/view.js";
import { listPools } from "./saucerswap/index.js";
import { deskStatus, liveQuote } from "./dealer/desk.js";
import { pnlSummary } from "./dealer/pnl.js";
import { confirmFill, prepareFill, submitFill } from "./dealer/fill.js";
import { demoTrade } from "./demo.js";
import { confirmDeposit, confirmWithdraw, depositInstructions, vaultSummary, withdrawInstructions } from "./vault/index.js";
import { lastRiskTick, riskEvents, startRiskLoop } from "./dealer/risk.js";
import { balancesOf } from "./chain/balances.js";
import { drip } from "./faucet.js";
import { z } from "zod";

const app = new Hono();
app.use("/api/*", cors());

const inFlight = new Set<string>();

app.get("/api/health", (c) => c.json({ ok: true }));

app.get("/api/desk", async (c) => {
  const accountId = deskAccountId() ?? null;
  return c.json({
    name: "ClosedBell",
    network: env.HEDERA_NETWORK,
    evmAddress: env.DESK_EVM_ADDRESS ?? null,
    accountId,
    balanceHbar: await deskBalanceHbar(),
    assessmentFeeHbar: env.ASSESSMENT_FEE_HBAR,
    hcsTopicId: env.HCS_TOPIC_ID ?? null,
    hashscan: accountId ? HASHSCAN(`account/${accountId}`) : null,
    llm: env.ANTHROPIC_API_KEY ? "claude-opus-5-5" : "policy-only",
    referenceSource: referenceStatus().pythConfigured && referenceStatus().pythEquityEntitled ? "pyth" : "yahoo-unofficial",
    pyth: referenceStatus(),
  });
});

app.get("/api/market", async (c) => {
  const reports = await Promise.allSettled(SYMBOLS.map((s) => sessionReport(s)));
  return c.json(reports.map((r, i) => (r.status === "fulfilled" ? r.value : { symbol: SYMBOLS[i], error: String(r.reason) })));
});

app.get("/api/market/:symbol", async (c) => {
  const s = c.req.param("symbol").toUpperCase() as Symbol;
  if (!SYMBOLS.includes(s)) return c.json({ error: "unknown symbol" }, 404);
  return c.json(await sessionReport(s));
});

app.get("/api/tape", async (c) => c.json({ hcs: await readTape(50), jobs: recentJobs() }));

app.get("/api/books", (c) => c.json(summary()));

/** Public network config: token and account ids (no secrets). */
app.get("/api/network", (c) => {
  const cfg = networkConfig();
  if (!cfg) return c.json({ error: "network not set up" }, 503);
  return c.json({ network: cfg.network, vault: cfg.vault, hcsTopic: cfg.hcsTopic, tokens: cfg.tokens });
});

app.get("/api/account/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^0\.0\.\d+$/.test(id)) return c.json({ error: "enter an account id like 0.0.12345" }, 400);
  try {
    return c.json(await balancesOf(id));
  } catch (err) {
    return c.json({ error: "account unavailable", reason: err instanceof Error ? err.message : String(err) }, 502);
  }
});

app.post("/api/faucet", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { account?: string };
  const res = await drip(String(body.account ?? ""));
  return c.json(res, res.ok ? 200 : 400);
});

app.get("/api/pnl", (c) => {
  try {
    return c.json(pnlSummary());
  } catch (err) {
    return c.json({ error: "pnl unavailable", reason: err instanceof Error ? err.message : String(err) }, 502);
  }
});

const FillPrepare = z.object({ quoteId: z.string().uuid(), taker: z.string().regex(/^0\.0\.\d+$/) });
const FillSubmit = z.object({ quoteId: z.string().uuid(), signedTx: z.string().min(16) });
const FillConfirm = z.object({ quoteId: z.string().uuid(), transactionId: z.string().min(8) });

app.post("/api/fill/prepare", async (c) => {
  const b = FillPrepare.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ ok: false, reason: "send {quoteId, taker}" }, 400);
  const r = await prepareFill(b.data.quoteId, b.data.taker);
  return c.json(r, r.ok ? 200 : 400);
});

app.post("/api/fill/submit", async (c) => {
  const b = FillSubmit.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ ok: false, reason: "send {quoteId, signedTx}" }, 400);
  const r = await submitFill(b.data.quoteId, b.data.signedTx);
  return c.json(r, r.ok ? 200 : 400);
});

app.post("/api/fill/confirm", async (c) => {
  const b = FillConfirm.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ ok: false, reason: "send {quoteId, transactionId}" }, 400);
  const r = await confirmFill(b.data.quoteId, b.data.transactionId);
  return c.json(r, r.ok ? 200 : 400);
});

/** Testnet demo agent: the web app's fallback when no browser wallet is configured. */
app.post("/api/demo/trade", async (c) => {
  const b = QuoteBody.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ ok: false, reason: "send {symbol, side, sizeUsd}" }, 400);
  try {
    const r = await demoTrade(b.data.symbol, b.data.side, b.data.sizeUsd);
    return c.json(r, r.ok ? 200 : 400);
  } catch (err) {
    return c.json({ ok: false, reason: err instanceof Error ? err.message : String(err) }, 500);
  }
});

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

app.get("/api/vault", async (c) => {
  try {
    return c.json(await vaultSummary());
  } catch (e) {
    return c.json({ ok: false, reason: reason(e) }, 502);
  }
});

app.get("/api/vault/deposit", (c) => {
  try {
    return c.json(depositInstructions(c.req.query("account") ?? ""));
  } catch (e) {
    return c.json({ ok: false, reason: reason(e) }, 400);
  }
});

app.get("/api/vault/withdraw", (c) => {
  try {
    return c.json(withdrawInstructions(c.req.query("account") ?? ""));
  } catch (e) {
    return c.json({ ok: false, reason: reason(e) }, 400);
  }
});

app.post("/api/vault/deposit/confirm", async (c) => {
  const { txId } = ((await c.req.json().catch(() => ({}))) ?? {}) as { txId?: unknown };
  if (typeof txId !== "string") return c.json({ ok: false, reason: "send {txId}" }, 400);
  try {
    return c.json({ ok: true, ...(await confirmDeposit(txId)) });
  } catch (e) {
    return c.json({ ok: false, reason: reason(e) }, 400);
  }
});

app.post("/api/vault/withdraw/confirm", async (c) => {
  const { txId } = ((await c.req.json().catch(() => ({}))) ?? {}) as { txId?: unknown };
  if (typeof txId !== "string") return c.json({ ok: false, reason: "send {txId}" }, 400);
  try {
    return c.json({ ok: true, ...(await confirmWithdraw(txId)) });
  } catch (e) {
    return c.json({ ok: false, reason: reason(e) }, 400);
  }
});

app.get("/api/risk/events", (c) => c.json({ events: riskEvents(), last: lastRiskTick() }));

app.get("/api/dealer", async (c) => {
  try {
    return c.json({ ...(await deskStatus()), risk: lastRiskTick()?.symbols ?? null });
  } catch (err) {
    return c.json({ error: "dealer unavailable", reason: err instanceof Error ? err.message : String(err) }, 502);
  }
});

const QuoteBody = z.object({
  symbol: z.enum(SYMBOLS),
  side: z.enum(["buy", "sell"]),
  sizeUsd: z.number().positive().max(10_000),
});

app.post("/api/quote", async (c) => {
  const parsed = QuoteBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid quote request", issues: parsed.error.issues }, 400);
  try {
    const q = await liveQuote(parsed.data.symbol, parsed.data.side, parsed.data.sizeUsd);
    return c.json(q, q.ok ? 200 : 409);
  } catch (err) {
    return c.json({ error: "quote unavailable", reason: err instanceof Error ? err.message : String(err) }, 502);
  }
});

/**
 * Free preview of what the desk would do with an order right now: live market view + rule
 * policy only. No Claude, no HCS, no signature, nothing recorded. Paying gets the real job.
 */
app.post("/api/preview", async (c) => {
  const parsed = Mandate.safeParse({ customer: "preview", ...(await c.req.json().catch(() => ({}))) });
  if (!parsed.success) return c.json({ error: "invalid order", issues: parsed.error.issues }, 400);
  const m = parsed.data;
  try {
    const view = await buildView(m.symbol, m.notionalUsd, syntheticDepth(), m.side);
    const d = decideByPolicy(m, view, Math.max((await deskBalanceHbar()) ?? 0, env.MIN_CASH_RESERVE_HBAR));
    const full = view.depth.at(-1)!;
    return c.json({
      decision: d,
      market: {
        cashOpen: view.cashOpen,
        referenceFresh: view.referenceFresh,
        referencePrice: view.referencePrice,
        referenceAgeSec: view.referenceAgeSec,
        referenceSource: view.referenceSource,
        nextCashOpen: view.nextCashOpen,
        tokenPrice: full.avgPriceUsd,
        depthSource: view.depthSource,
      },
      tokensOut: m.side === "buy" ? m.notionalUsd / full.avgPriceUsd : null,
      feeHbar: env.ASSESSMENT_FEE_HBAR,
      capBps: Math.min(m.maxPremiumBps, env.MAX_PREMIUM_BPS),
    });
  } catch (err) {
    return c.json({ error: "preview unavailable", reason: err instanceof Error ? err.message : String(err) }, 502);
  }
});

/** Mainnet SaucerSwap V2 pools, largest first (read-only, cached in the module). */
app.get("/api/pools", async (c) => {
  try {
    const list = await listPools();
    const pools = [...list.pools]
      .sort((a, b) => (b.tvlUsd ?? 0) - (a.tvlUsd ?? 0))
      .map((p) => ({
        id: p.id,
        contractId: p.contractId,
        token0: { symbol: p.token0.symbol, id: p.token0.id, decimals: p.token0.decimals, priceUsd: p.token0.priceUsd ?? null },
        token1: { symbol: p.token1.symbol, id: p.token1.id, decimals: p.token1.decimals, priceUsd: p.token1.priceUsd ?? null },
        fee: p.fee,
        price: p.spotPrice ?? null,
        tvlUsd: p.tvlUsd ?? null,
        volume24hUsd: p.volume24hUsd ?? null,
      }));
    return c.json(pools);
  } catch (err) {
    return c.json({ error: "pool data unavailable", reason: err instanceof Error ? err.message : String(err) }, 502);
  }
});

app.get("/api/scenarios", (c) =>
  c.json(Object.entries(SCENARIOS).map(([id, s]) => ({ id, title: s.title, symbol: s.view().symbol }))),
);

app.post("/api/scenarios/:id", async (c) => {
  const id = c.req.param("id") as ScenarioId;
  const s = SCENARIOS[id];
  if (!s) return c.json({ error: "unknown scenario" }, 404);
  return c.json(await runJob(scenarioMandate(id), { ...s.view(), depthSource: "staged replay" }));
});

app.post("/api/assess", async (c) => {
  const parsed = Mandate.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid mandate", issues: parsed.error.issues }, 400);
  const mandate = parsed.data;
  const memo = `closedbell:${mandate.id}`;

  const rawTx = c.req.header("X-Payment-Tx");
  const accountId = deskAccountId();
  if (!rawTx) {
    return c.json(
      {
        error: "payment required",
        payTo: accountId ?? env.DESK_EVM_ADDRESS,
        network: env.HEDERA_NETWORK,
        amountHbar: env.ASSESSMENT_FEE_HBAR,
        memo,
        mandateId: mandate.id,
        retryWith: "Resend the same mandate (including this mandateId) with header X-Payment-Tx: <hedera transaction id>",
      },
      402,
    );
  }
  const txId = canonicalTxId(rawTx);
  if (!txId) return c.json({ error: "malformed X-Payment-Tx" }, 400);
  // Lock on the canonical id before any await so concurrent duplicates cannot both pass.
  if (inFlight.has(txId) || hasTx(txId)) return c.json({ error: "payment already used" }, 409);
  inFlight.add(txId);
  try {
    const pay = await verifyPayment(txId, env.ASSESSMENT_FEE_HBAR, memo);
    if (!pay.ok) return c.json({ error: "payment not verified", reason: pay.reason }, 402);

    const view = await buildView(mandate.symbol, mandate.notionalUsd, syntheticDepth(), mandate.side);
    const job = await runJob(mandate, view, { payer: pay.payer, amount: pay.amount, txId });

    // Book the fee only once a decision was delivered; a failed job leaves the payment reusable.
    recordOperating({
      kind: "fee_revenue",
      hbar: pay.amount!,
      usd: null,
      counterparty: pay.payer ?? "unknown",
      memo: `assessment ${mandate.id} ${mandate.symbol}`,
      txId,
    });
    return c.json(job);
  } catch (err) {
    return c.json({ error: "assessment failed; the payment was not consumed, retry with the same transaction", reason: err instanceof Error ? err.message : String(err) }, 500);
  } finally {
    inFlight.delete(txId);
  }
});

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`ClosedBell desk on http://localhost:${info.port} (${env.HEDERA_NETWORK})`);
  if (networkConfig()?.network === "testnet" && process.env.RISK_LOOP !== "0") {
    startRiskLoop({ intervalMs: 30_000 });
    console.log("risk loop started (30s)");
  }
});
