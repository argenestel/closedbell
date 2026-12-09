/**
 * OffStock MCP server (stdio).
 *
 * Exposes the desk's HTTP API to any MCP client (Claude Desktop, Claude Code,
 * opencode, Cursor). Read-only market/vault data plus quote, faucet and — when a
 * testnet taker key is configured — signed trades.
 *
 *   OFFSTOCK_URL           desk base URL (default http://localhost:8787)
 *   OFFSTOCK_ACCOUNT_ID    testnet taker account for offstock_trade
 *   OFFSTOCK_PRIVATE_KEY   testnet taker ECDSA key for offstock_trade
 *   OFFSTOCK_RPC_URL       optional Base Sepolia RPC, or several comma-separated in order of preference; defaults to the public endpoint
 *
 * stdout carries the MCP protocol; all logging goes to stderr.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { SYMBOLS } from "./market/reference.js";
import { OffStockClient, type Side } from "./sdk/client.js";

const DEFAULT_URL = "http://localhost:8787";

export interface ToolResult {
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface QuoteArgs {
  symbol: string;
  side: Side;
  sizeUsd: number;
}

const SymbolSchema = z.enum(SYMBOLS).describe("Stock token ticker, e.g. AAPL or NVDA.");
const SideSchema = z.enum(["buy", "sell"]).describe("buy to receive stock tokens, sell to deliver them.");
const SizeSchema = z.number().positive().max(10_000).describe("Order size in cbUSD (test dollars), up to 10,000.");

function deskUrl(): string {
  return ((process.env.OFFSTOCK_URL ?? process.env.CLOSEDBELL_URL)?.trim() || DEFAULT_URL).replace(/\/+$/, "");
}

function text(data: unknown, isError = false): ToolResult {
  const body = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  return { content: [{ type: "text", text: body }], ...(isError ? { isError: true } : {}) };
}

function unreachable(): ToolResult {
  return text(
    {
      error: "could not reach the OffStock desk",
      url: deskUrl(),
      hint: "Start it with `pnpm --filter @closedbell/agent start`, or set OFFSTOCK_URL to a running desk.",
    },
    true,
  );
}

/** One HTTP round trip; non-2xx becomes a graceful error result with the desk body. */
async function request(path: string, init?: RequestInit): Promise<{ result: ToolResult; status: number }> {
  let res: Response;
  try {
    res = await fetch(deskUrl() + path, {
      ...init,
      redirect: "error",
      headers: { accept: "application/json", ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
    });
  } catch {
    return { result: unreachable(), status: 0 };
  }
  const raw = await res.text().catch(() => "");
  let data: unknown = raw;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    // Keep the raw body when the desk did not answer with JSON.
  }
  if (!res.ok) {
    const detail = data && typeof data === "object" ? data : { body: raw };
    return {
      result: text({ error: `the desk returned HTTP ${res.status}`, details: detail }, true),
      status: res.status,
    };
  }
  return { result: text(data), status: res.status };
}

export async function offstockMarkets(): Promise<ToolResult> {
  return (await request("/api/dealer")).result;
}

export async function offstockQuote(args: QuoteArgs): Promise<ToolResult> {
  return (
    await request("/api/quote", {
      method: "POST",
      body: JSON.stringify({ symbol: args.symbol, side: args.side, sizeUsd: args.sizeUsd }),
    })
  ).result;
}

export async function offstockTrade(args: QuoteArgs): Promise<ToolResult> {
  const privateKey = (process.env.OFFSTOCK_PRIVATE_KEY ?? process.env.CLOSEDBELL_PRIVATE_KEY)?.trim();
  if (!privateKey) {
    return text(
      {
        error: "trading is not configured on this MCP server",
        missing: ["OFFSTOCK_PRIVATE_KEY"],
        howToGetAnAccount: [
          "Make a fresh Base Sepolia key for this agent (for example `cast wallet new`). It needs no ETH: the desk pays the gas.",
          "Fund its address with test cbUSD using offstock_faucet (or POST /api/faucet).",
          "Set OFFSTOCK_PRIVATE_KEY=<that key> in the MCP server's environment, then restart it.",
        ],
        note: "Testnet only. The key never leaves this process and is never logged.",
      },
      true,
    );
  }
  try {
    const client = new OffStockClient({ baseUrl: deskUrl(), privateKey, rpcUrl: process.env.OFFSTOCK_RPC_URL });
    const result = await client.trade(args.symbol, args.side, args.sizeUsd);
    return text(result, !result.ok);
  } catch (err) {
    return text(
      { error: "trade failed before it reached the desk", reason: err instanceof Error ? err.message : String(err) },
      true,
    );
  }
}

export async function offstockVault(): Promise<ToolResult> {
  return (await request("/api/vault")).result;
}

export async function offstockAnalyst(): Promise<ToolResult> {
  const { result, status } = await request("/api/analyst");
  if (status === 404) {
    return text({
      available: false,
      reason: "this desk build does not expose /api/analyst (older server); use offstock_markets for quotes and reasons",
    });
  }
  return result;
}

export async function offstockFaucet(args: { address: string }): Promise<ToolResult> {
  return (
    await request("/api/faucet", {
      method: "POST",
      body: JSON.stringify({ address: args.address }),
    })
  ).result;
}

export function createServer(): McpServer {
  const server = new McpServer({ name: "offstock", version: "0.1.0" });

  server.registerTool(
    "offstock_markets",
    {
      title: "OffStock markets",
      description:
        "Live two-sided OffStock quotes for every stock token: bid, ask, fair value, quoting mode, reasons, " +
        "inventory and the dealer book value. Read-only; use offstock_quote for an executable price.",
      inputSchema: {},
    },
    async () => offstockMarkets(),
  );

  server.registerTool(
    "offstock_quote",
    {
      title: "OffStock firm quote",
      description:
        "Request a firm, signed quote from the OffStock desk for a symbol, side and cbUSD size. " +
        "Returns price, tokens, notional, expiry (15-30s) and quoteId. This does not trade.",
      inputSchema: { symbol: SymbolSchema, side: SideSchema, sizeUsd: SizeSchema },
    },
    async (args) => offstockQuote(args),
  );

  server.registerTool(
    "offstock_trade",
    {
      title: "OffStock trade",
      description:
        "Quote, sign a permit for exactly what the quote charges, and settle the trade in one transaction on Base " +
        "Sepolia with the configured key (the desk pays the gas). Requires OFFSTOCK_PRIVATE_KEY. Testnet only.",
      inputSchema: { symbol: SymbolSchema, side: SideSchema, sizeUsd: SizeSchema },
    },
    async (args) => offstockTrade(args),
  );

  server.registerTool(
    "offstock_vault",
    {
      title: "OffStock vault",
      description: "The OffStock dealer vault: NAV per cbLP share, cash, holdings and book value. Read-only.",
      inputSchema: {},
    },
    async () => offstockVault(),
  );

  server.registerTool(
    "offstock_analyst",
    {
      title: "OffStock analyst",
      description:
        "The desk's AI event-risk view per symbol: upcoming events, risk level and how they widen quotes. " +
        "Returns a note instead of an error when an older desk build has no analyst endpoint.",
      inputSchema: {},
    },
    async () => offstockAnalyst(),
  );

  server.registerTool(
    "offstock_faucet",
    {
      title: "OffStock test faucet",
      description:
        "Send a daily test drip of 1,000 cbUSD (test dollars) to a Base Sepolia address so it can trade. Testnet only.",
      inputSchema: {
        address: z.string().regex(/^0x[0-9a-fA-F]{40}$/).describe("Address to fund, e.g. 0x1234…"),
      },
    },
    async (args) => offstockFaucet(args),
  );

  return server;
}

async function main(): Promise<void> {
  const server = createServer();
  await server.connect(new StdioServerTransport());
  console.error(`OffStock MCP server on stdio -> ${deskUrl()}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error("offstock mcp failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
