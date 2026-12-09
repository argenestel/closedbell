/**
 * OffStock HTTP API: quotes, fills, the LP vault, books, x402 signal, identity.
 *   GET  /api/dealer               live two-sided quotes per symbol, inventory, limits
 *   POST /api/quote                firm, signed, expiring quote (symbol, side, sizeUsd)
 *   POST /api/fill/prepare|submit  atomic settlement against the vault
 *   GET  /api/vault (+ deposit/withdraw)   LP vault at NAV
 *   GET  /api/pnl  /api/risk/events  /api/analyst   books, risk loop, AI event-risk analyst
 *   GET  /api/oracle  /api/oracle/:symbol/history   on-chain marks contract: latest marks and posts
 *   GET  /api/open-orders          orders waiting for the next open, recent results
 *   GET  /api/report-card          what the desk carries into the open, and how each open graded it
 *   GET  /api/market  /api/pools  /api/tape  /api/network  /llms.txt
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { deskAccountId, env, executionBlocked, networkConfig } from "./config.js";
import { addressUrl, CHAIN, operatorBalanceEth, permitRequest, provider, txUrl } from "./base/chain.js";
import { readTape, readTopic } from "./base/notes.js";
import { sessionReport } from "./market/clocks.js";
import { priceHistory, referenceStatus, SYMBOLS, type Symbol } from "./market/reference.js";
import { deskStatus, liveQuote, markedBook } from "./dealer/desk.js";
import { bookGas, pnlSummary } from "./dealer/pnl.js";
import { pullFill, type SignedPermit } from "./dealer/fill.js";
import { walletRoutes } from "./wallet/routes.js";
import { startNavHistory, vaultEarnings } from "./vault/earnings.js";
import { pullDeposit, vaultSummary } from "./vault/index.js";
import { lastRiskTick, riskEvents, startRiskLoop } from "./dealer/risk.js";
import { analystSummary, runAnalyst, startAnalystLoop } from "./dealer/analyst.js";
import { decideApproval, positionSummary, startPositionAgent } from "./dealer/position-agent.js";
import { markHistory, oracleContract, oracleView, startOracleLoop } from "./oracle/marks.js";
import { openOrdersSummary, startOpenOrders } from "./dealer/open-orders.js";
import { reportCardView, startReportCard } from "./dealer/report-card.js";
import { LLMS_TXT } from "./llms.js";
import { balancesOf } from "./chain/balances.js";
import { drip } from "./faucet.js";
import { z } from "zod";
import { signalPaywall, recentSales } from "./x402/sell.js";
import { recentSpends, spentToday } from "./x402/spend.js";
import { x402Settings, X402_NETWORK } from "./x402/config.js";
import { deskProfile } from "./identity.js";
import { lastLedgerEntry, startLedgerLoop } from "./dealer/ledger.js";

const app = new Hono();
app.use("/api/*", cors());

// Which RPC host is serving and how many calls each has taken (hosts only, never keys).
app.get("/api/health", (c) => c.json({ ok: true, rpc: provider.stats() }));

app.get("/api/desk", async (c) => {
  const accountId = deskAccountId() ?? null;
  return c.json({
    name: "OffStock",
    network: env.NETWORK,
    chainId: CHAIN.chainId,
    vault: accountId,
    accountId,
    operator: networkConfig()?.operator ?? null,
    gasEth: await operatorBalanceEth().catch(() => null),
    explorer: accountId ? addressUrl(accountId) : null,
    analyst: env.LLM_API_KEY ? env.LLM_MODEL : env.LLM_FALLBACK_API_KEY ? env.LLM_FALLBACK_MODEL ?? "off" : "off",
    referenceSource: referenceStatus().pythConfigured && referenceStatus().pythEquityEntitled ? "pyth" : "yahoo-unofficial",
    pyth: referenceStatus(),
  });
});

/**
 * Read-only views every visitor polls (8 stocks of prices, the dealer board, vault NAV): serve the last answer
 * for a few seconds and refresh it in the background, so a page full of visitors costs one upstream fetch.
 * Quotes and fills never go through this; they price fresh.
 */
const lastGoodReport = new Map<string, unknown>();
const views = new Map<string, { at: number; value: unknown; inflight?: Promise<unknown> }>();
function cachedView<T>(key: string, freshMs: number, load: () => Promise<T>): Promise<T> {
  const hit = views.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  const refresh = () => {
    const entry = views.get(key);
    if (entry?.inflight) return entry.inflight as Promise<T>;
    const p = load().then((value) => {
      views.set(key, { at: Date.now(), value });
      return value;
    }).finally(() => {
      const e = views.get(key);
      if (e?.inflight === p) delete e.inflight;
    });
    views.set(key, { at: entry?.at ?? 0, value: entry?.value, inflight: p });
    return p;
  };
  if (hit && age < freshMs) return Promise.resolve(hit.value as T);
  if (hit && hit.value !== undefined && age < freshMs * 6) {
    void refresh().catch(() => {});
    return Promise.resolve(hit.value as T);
  }
  return refresh();
}

app.get("/api/market", async (c) => {
  const out = await cachedView("market", 10_000, async () => {
    const reports = await Promise.allSettled(SYMBOLS.map((s) => sessionReport(s)));
    return reports.map((r, i) => {
      if (r.status === "fulfilled") {
        lastGoodReport.set(SYMBOLS[i], r.value);
        return r.value;
      }
      // One upstream hiccup shouldn't blank a stock: serve its last good report (it carries its own timestamp).
      return lastGoodReport.get(SYMBOLS[i]) ?? { symbol: SYMBOLS[i], error: String(r.reason) };
    });
  });
  return c.json(out);
});

app.get("/api/market/:symbol", async (c) => {
  const s = c.req.param("symbol").toUpperCase() as Symbol;
  if (!SYMBOLS.includes(s)) return c.json({ error: "unknown symbol" }, 404);
  return c.json(await sessionReport(s));
});

app.get("/api/history/:symbol", async (c) => {
  const s = c.req.param("symbol").toUpperCase() as Symbol;
  if (!SYMBOLS.includes(s)) return c.json({ error: "unknown symbol" }, 404);
  try {
    return c.json({ symbol: s, points: await priceHistory(s) });
  } catch (err) {
    return c.json({ error: "history unavailable", reason: err instanceof Error ? err.message : String(err) }, 502);
  }
});

app.get("/api/tape", async (c) => c.json({ notes: await readTape(50) }));

/** Public network config: token and account ids (no secrets). */
app.get("/api/network", (c) => {
  const cfg = networkConfig();
  if (!cfg) return c.json({ error: "network not set up" }, 503);
  return c.json({
    network: cfg.network, chainId: cfg.chainId, explorer: CHAIN.explorer, vault: cfg.vault, operator: cfg.operator, oracle: cfg.oracle ?? null, tokens: cfg.tokens,
    bots: cfg.bots ?? [],
    execution: executionBlocked(cfg) ? "off" : "on",
  });
});

app.get("/api/account/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^0x[0-9a-fA-F]{40}$/.test(id)) return c.json({ error: "enter an address like 0x1234…" }, 400);
  try {
    return c.json(await balancesOf(id));
  } catch (err) {
    return c.json({ error: "account unavailable", reason: err instanceof Error ? err.message : String(err) }, 502);
  }
});

app.post("/api/faucet", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { account?: string; address?: string };
  const res = await drip(String(body.address ?? body.account ?? ""));
  return c.json(res, res.ok ? 200 : 400);
});

app.get("/api/pnl", (c) => {
  try {
    return c.json(pnlSummary());
  } catch (err) {
    return c.json({ error: "pnl unavailable", reason: err instanceof Error ? err.message : String(err) }, 502);
  }
});

const Address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const PermitAsk = z.object({ owner: Address, token: z.string().min(2).max(8), units: z.string().regex(/^\d{1,40}$/) });
const FillBody = z.object({
  quoteId: z.string().uuid(),
  taker: Address,
  sellUnits: z.string().regex(/^\d{1,30}$/).optional(),
  permit: z.object({ signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/), value: z.string().regex(/^\d{1,40}$/), deadline: z.number().int().positive() }),
});

/** The EIP-712 permit an agent signs so the desk can pull exactly `units` of a token for one trade. */
app.post("/api/permit", async (c) => {
  const b = PermitAsk.safeParse(await c.req.json().catch(() => null));
  const cfg = networkConfig();
  if (!b.success || !cfg) return c.json({ error: "send {owner, token: \"usd\" | SYMBOL, units}" }, 400);
  const t = b.data.token === "usd" ? cfg.tokens.usd : cfg.tokens.stocks[b.data.token.toUpperCase()];
  if (!t) return c.json({ error: "unknown token" }, 400);
  const deadline = Math.floor(Date.now() / 1000) + 20 * 60;
  return c.json({ value: b.data.units, deadline, typedData: await permitRequest(t.id, b.data.owner, BigInt(b.data.units), deadline) });
});

/** Settle a firm quote for an agent that signed a permit for what it pays. The desk pays the gas. */
app.post("/api/fill", async (c) => {
  const b = FillBody.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ ok: false, reason: "send {quoteId, taker, permit: {signature, value, deadline}, sellUnits?}" }, 400);
  const r = await pullFill(b.data.quoteId, b.data.taker, { sellUnits: b.data.sellUnits ? BigInt(b.data.sellUnits) : undefined, permit: b.data.permit as SignedPermit });
  return c.json(r, r.ok ? 200 : 400);
});

const DepositBody = z.object({
  lp: Address,
  usdUnits: z.number().int().positive(),
  permit: z.object({ signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/), value: z.string().regex(/^\d{1,40}$/), deadline: z.number().int().positive() }),
});

/** Deposit for an agent that signed a cbUSD permit; it gets cbLP at the current value per share. */
app.post("/api/vault/deposit", async (c) => {
  const b = DepositBody.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ ok: false, reason: "send {lp, usdUnits, permit: {signature, value, deadline}}" }, 400);
  try {
    const r = await pullDeposit(b.data.lp, b.data.usdUnits, b.data.permit as SignedPermit);
    return c.json({ ...r, ok: true, txUrl: txUrl(r.txId) });
  } catch (e) {
    return c.json({ ok: false, reason: e instanceof Error ? e.message : String(e) }, 409);
  }
});

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

app.get("/api/vault", async (c) => {
  try {
    return c.json(await cachedView("vault", 10_000, vaultSummary));
  } catch (e) {
    return c.json({ ok: false, reason: reason(e) }, 502);
  }
});

app.get("/api/vault/earnings", async (c) => {
  try {
    return c.json(await cachedView("earnings", 30_000, vaultEarnings));
  } catch (e) {
    return c.json({ ok: false, reason: reason(e) }, 502);
  }
});

app.get("/api/risk/events", (c) => c.json({ events: riskEvents(), last: lastRiskTick() }));

app.get("/api/dealer", async (c) => {
  try {
    return c.json({ ...(await cachedView("dealer", 5_000, deskStatus)), risk: lastRiskTick()?.symbols ?? null });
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

/** The position agent: per-stock stance, approvals waiting for a human, and the trades it made. */
app.get("/api/agent", (c) => c.json(positionSummary()));
app.post("/api/agent/approvals/:id", async (c) => {
  if (!env.ADMIN_TOKEN || c.req.header("x-admin-token") !== env.ADMIN_TOKEN) return c.json({ error: "operator token required" }, 401);
  const body = (await c.req.json().catch(() => ({}))) as { approve?: boolean };
  try {
    return c.json(await decideApproval(c.req.param("id"), body.approve === true));
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 409);
  }
});

/** The AI event-risk analyst: per-symbol view the quote engine applies, and recent runs. */
app.get("/api/analyst", (c) => c.json(analystSummary()));

let lastManualRun = 0;
app.post("/api/analyst/run", async (c) => {
  // Manual runs cost an LLM call: at most one every 5 minutes, unless the admin token is sent.
  const admin = env.ADMIN_TOKEN && c.req.header("x-admin-token") === env.ADMIN_TOKEN;
  if (!admin && Date.now() - lastManualRun < 5 * 60_000) return c.json({ error: "the analyst ran recently; try again in a few minutes" }, 429);
  lastManualRun = Date.now();
  const run = await runAnalyst();
  return c.json({ run, summary: analystSummary() }, run.ok ? 200 : 502);
});

// ---- x402: the desk's paid signal, and what it has earned and spent over x402 ----
const paywall = signalPaywall();
if (paywall) app.use("/api/x402/signal/*", paywall);

app.get("/api/x402/signal/:symbol", async (c) => {
  const s = c.req.param("symbol").toUpperCase() as Symbol;
  if (!SYMBOLS.includes(s)) return c.json({ error: "unknown symbol" }, 404);
  const [desk, session] = await Promise.all([deskStatus(), sessionReport(s)]);
  const row = desk.symbols.find((r) => r.symbol === s);
  const view = analystSummary().views.find((v) => v.symbol === s);
  return c.json({
    symbol: s,
    at: new Date().toISOString(),
    session: { cashOpen: session.cashOpen, nextChange: session.nextCashChange },
    reference: { price: session.reference.price, ageSec: session.reference.ageSec, source: session.reference.source },
    desk: row ? { bid: row.bid, ask: row.ask, fairValue: row.fairValue, halfSpreadBps: row.halfSpreadBps, mode: row.riskMode, inventoryTokens: row.inventoryTokens } : null,
    analyst: view?.live ? { risk: view.risk, extraBps: view.extraBps, pause: view.pause, reason: view.reason } : null,
    onchain: oracleContract() ? { ...oracleContract(), read: `latestOf("${s}")`, abi: "/api/oracle" } : null,
  });
});

// ---- orders that fill at the next open ----
app.get("/api/open-orders", (c) => c.json(openOrdersSummary()));
app.get("/api/report-card", (c) => c.json(reportCardView()));

// ---- on-chain marks: what the desk has posted to the ClosedBellMarks contract ----
app.get("/api/oracle", async (c) => c.json(await cachedView("oracle", 20_000, oracleView)));
app.get("/api/oracle/:symbol/history", async (c) => {
  const s = c.req.param("symbol").toUpperCase() as Symbol;
  if (!SYMBOLS.includes(s)) return c.json({ error: "unknown symbol" }, 404);
  return c.json({ symbol: s, marks: await cachedView(`oracle-${s}`, 60_000, () => markHistory(s, 100)) });
});

app.get("/api/x402", async (c) => {
  const { signalUnits, facilitatorUrl, ethOracleUrl, maxDailyUnits, maxPerPaymentUnits } = x402Settings();
  return c.json({
    enabled: Boolean(paywall),
    network: X402_NETWORK,
    facilitator: facilitatorUrl || null,
    signal: { path: "/api/x402/signal/{symbol}", priceUnits: signalUnits.toString(), priceUsd: Number(signalUnits) / 1e6, asset: "USDC" },
    sales: recentSales(),
    spending: {
      oracle: ethOracleUrl === "off" ? null : ethOracleUrl,
      spentTodayUnits: spentToday().toString(),
      maxDailyUnits: maxDailyUnits.toString(),
      maxPerPaymentUnits: maxPerPaymentUnits.toString(),
      recent: recentSpends(),
    },
  });
});

// ---- identity and the on-chain revenue/cost ledger ----
const origin = (url: string) => new URL(url).origin;

app.get("/api/identity", (c) => {
  const p = deskProfile(process.env.PUBLIC_URL ?? origin(c.req.url));
  return p ? c.json(p) : c.json({ error: "desk account not configured" }, 503);
});

/** Agent card for A2A-style discovery; `did` carries the agent's UAID. */
app.get("/.well-known/agent.json", (c) => {
  const base = process.env.PUBLIC_URL ?? origin(c.req.url);
  const p = deskProfile(base);
  if (!p) return c.json({ error: "desk account not configured" }, 503);
  return c.json({
    name: p.display_name,
    description: p.bio,
    did: p.uaid,
    url: base,
    version: "1.0.0",
    provider: { organization: "OffStock" },
    capabilities: { streaming: false },
    skills: p.services.map((s) => ({ id: s.name, name: s.name, description: `${s.description} (${s.payment})` })),
    base: { chainId: CHAIN.chainId, desk: p.account, operator: p.operator, nativeId: p.nativeId, records: p.records },
  });
});

walletRoutes(app);

app.get("/api/ledger", async (c) => {
  return c.json({ contract: networkConfig()?.vault ?? null, event: "Note(\"ledger\", data)", last: lastLedgerEntry(), entries: await readTopic("ledger", 48) });
});

/** Agent discovery: a plain-text description of the desk for LLM agents. */
app.get("/llms.txt", (c) => c.text(LLMS_TXT));

// The built web app, served from the same origin (production). API routes above win.
const webDist = env.WEB_DIST ?? resolve(dirname(fileURLToPath(import.meta.url)), "../../web/dist");
if (existsSync(webDist)) {
  app.use("/*", serveStatic({ root: relative(process.cwd(), webDist) }));
  const indexHtml = readFileSync(resolve(webDist, "index.html"), "utf8");
  app.get("*", (c) => (c.req.path.startsWith("/api/") ? c.json({ error: "not found" }, 404) : c.html(indexHtml)));
}

// HOST=127.0.0.1 in production: only the local proxy (Caddy or Tailscale Funnel) should reach the agent.
serve({ fetch: app.fetch, port: env.PORT, hostname: process.env.HOST || undefined }, (info) => {
  console.log(`OffStock desk on http://localhost:${info.port} (${env.NETWORK})`);
  bookGas();
  const blocked = executionBlocked();
  if (blocked) console.log(`risk loop off: ${blocked}`);
  if (!blocked && process.env.RISK_LOOP !== "0") {
    startRiskLoop({ intervalMs: 30_000 });
    setInterval(() => {
      const { serving, endpoints } = provider.stats();
      console.log(`rpc: serving ${serving}; calls ${endpoints.map((e) => `${e.host} ${e.calls}${e.failures ? ` (${e.failures} failed)` : ""}`).join(", ")}`);
    }, 60 * 60_000).unref();
    console.log("risk loop started (30s)");
    const account = deskAccountId();
    if (account) startLedgerLoop(account);
    startNavHistory();
    if (startOracleLoop()) console.log("on-chain marks loop started");
    if (startOpenOrders()) console.log("orders for the open: executor started");
    startReportCard();
  }
  if ((env.LLM_API_KEY || env.LLM_FALLBACK_API_KEY) && process.env.ANALYST_LOOP !== "0") {
    startAnalystLoop();
    startPositionAgent(() => markedBook({ fresh: true }));
    console.log(`AI analyst started (${env.LLM_MODEL}, every ${env.ANALYST_INTERVAL_MIN} min)`);
  }
});
