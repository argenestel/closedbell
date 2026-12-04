/**
 * ClosedBell MCP server (stdio).
 *
 * Exposes the desk's HTTP API to any MCP client (Claude Desktop, Claude Code,
 * opencode, Cursor). Read-only market/vault data plus quote, faucet and — when a
 * testnet taker key is configured — signed trades.
 *
 *   CLOSEDBELL_URL           desk base URL (default http://localhost:8787)
 *   CLOSEDBELL_ACCOUNT_ID    testnet taker account for closedbell_trade
 *   CLOSEDBELL_PRIVATE_KEY   testnet taker ECDSA key for closedbell_trade
 *
 * stdout carries the MCP protocol; all logging goes to stderr.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { SYMBOLS } from "./market/reference.js";
import { ClosedBellClient, type Side } from "./sdk/client.js";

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
  return (process.env.CLOSEDBELL_URL?.trim() || DEFAULT_URL).replace(/\/+$/, "");
}

function text(data: unknown, isError = false): ToolResult {
  const body = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  return { content: [{ type: "text", text: body }], ...(isError ? { isError: true } : {}) };
}

function unreachable(): ToolResult {
  return text(
    {
      error: "could not reach the ClosedBell desk",
      url: deskUrl(),
      hint: "Start it with `pnpm --filter @closedbell/agent start`, or set CLOSEDBELL_URL to a running desk.",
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

export async function closedbellMarkets(): Promise<ToolResult> {
  return (await request("/api/dealer")).result;
}

export async function closedbellQuote(args: QuoteArgs): Promise<ToolResult> {
  return (
    await request("/api/quote", {
      method: "POST",
      body: JSON.stringify({ symbol: args.symbol, side: args.side, sizeUsd: args.sizeUsd }),
    })
  ).result;
}

export async function closedbellTrade(args: QuoteArgs): Promise<ToolResult> {
  const accountId = process.env.CLOSEDBELL_ACCOUNT_ID?.trim();
  const privateKey = process.env.CLOSEDBELL_PRIVATE_KEY?.trim();
  if (!accountId || !privateKey) {
    return text(
      {
        error: "trading is not configured on this MCP server",
        missing: [!accountId && "CLOSEDBELL_ACCOUNT_ID", !privateKey && "CLOSEDBELL_PRIVATE_KEY"].filter(Boolean),
        howToGetAnAccount: [
          "Create a testnet taker account: pnpm --filter @closedbell/agent account:create",
          "Fund it with test cbUSD using closedbell_faucet (or POST /api/faucet) with the new account id.",
          "Set CLOSEDBELL_ACCOUNT_ID=0.0.x and CLOSEDBELL_PRIVATE_KEY=<its testnet ECDSA key> in the MCP server's environment, then restart it.",
        ],
        note: "Testnet only. The key never leaves this process and is never logged.",
      },
      true,
    );
  }
  try {
    const client = new ClosedBellClient({ baseUrl: deskUrl(), accountId, privateKey });
    const result = await client.trade(args.symbol, args.side, args.sizeUsd);
    return text(result, !result.ok);
  } catch (err) {
    return text(
      { error: "trade failed before it reached the desk", reason: err instanceof Error ? err.message : String(err) },
      true,
    );
  }
}

export async function closedbellVault(): Promise<ToolResult> {
  return (await request("/api/vault")).result;
}

export async function closedbellAnalyst(): Promise<ToolResult> {
  const { result, status } = await request("/api/analyst");
  if (status === 404) {
    return text({
      available: false,
      reason: "this desk build does not expose /api/analyst (older server); use closedbell_markets for quotes and reasons",
    });
  }
  return result;
}

export async function closedbellFaucet(args: { accountId: string }): Promise<ToolResult> {
  return (
    await request("/api/faucet", {
      method: "POST",
      body: JSON.stringify({ account: args.accountId }),
    })
  ).result;
}

export function createServer(): McpServer {
  const server = new McpServer({ name: "closedbell", version: "0.1.0" });

  server.registerTool(
    "closedbell_markets",
    {
      title: "ClosedBell markets",
      description:
        "Live two-sided ClosedBell quotes for every stock token: bid, ask, fair value, quoting mode, reasons, " +
        "inventory and the dealer book value. Read-only; use closedbell_quote for an executable price.",
      inputSchema: {},
    },
    async () => closedbellMarkets(),
  );

  server.registerTool(
    "closedbell_quote",
    {
      title: "ClosedBell firm quote",
      description:
        "Request a firm, signed quote from the ClosedBell desk for a symbol, side and cbUSD size. " +
        "Returns price, tokens, notional, expiry (15-30s) and quoteId. This does not trade.",
      inputSchema: { symbol: SymbolSchema, side: SideSchema, sizeUsd: SizeSchema },
    },
    async (args) => closedbellQuote(args),
  );

  server.registerTool(
    "closedbell_trade",
    {
      title: "ClosedBell trade",
      description:
        "Quote, prepare, verify and sign a fill, then settle it atomically on Hedera testnet with the configured " +
        "taker account. Requires CLOSEDBELL_ACCOUNT_ID and CLOSEDBELL_PRIVATE_KEY. Testnet only.",
      inputSchema: { symbol: SymbolSchema, side: SideSchema, sizeUsd: SizeSchema },
    },
    async (args) => closedbellTrade(args),
  );

  server.registerTool(
    "closedbell_vault",
    {
      title: "ClosedBell vault",
      description: "The ClosedBell dealer vault: NAV per cbLP share, cash, holdings and book value. Read-only.",
      inputSchema: {},
    },
    async () => closedbellVault(),
  );

  server.registerTool(
    "closedbell_analyst",
    {
      title: "ClosedBell analyst",
      description:
        "The desk's AI event-risk view per symbol: upcoming events, risk level and how they widen quotes. " +
        "Returns a note instead of an error when an older desk build has no analyst endpoint.",
      inputSchema: {},
    },
    async () => closedbellAnalyst(),
  );

  server.registerTool(
    "closedbell_faucet",
    {
      title: "ClosedBell test faucet",
      description:
        "Send a one-time test drip of cbUSD (test dollars) to a Hedera testnet account so it can trade. Testnet only.",
      inputSchema: {
        accountId: z.string().regex(/^0\.0\.\d+$/).describe("Hedera account id to fund, e.g. 0.0.12345."),
      },
    },
    async (args) => closedbellFaucet(args),
  );

  return server;
}

async function main(): Promise<void> {
  const server = createServer();
  await server.connect(new StdioServerTransport());
  console.error(`ClosedBell MCP server on stdio -> ${deskUrl()}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error("closedbell mcp failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
