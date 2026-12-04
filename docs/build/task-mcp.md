# Task: MCP server + agent skill for ClosedBell (opencode/DeepSeek)

Repo: /home/arg/projects/agenticfi (pnpm monorepo). Agent API lives in apps/agent (Hono, TypeScript, ESM, tsx).
Read first: README.md, apps/agent/src/sdk/client.ts (ClosedBellClient: quote/fill/trade), apps/agent/src/server.ts (routes).

Goal: let any AI agent (Claude Desktop, Claude Code, opencode, Cursor) discover and trade with the ClosedBell desk.

Deliverables
1. apps/agent/src/mcp.ts — an MCP stdio server using @modelcontextprotocol/sdk (add it with
   `pnpm --filter @closedbell/agent add @modelcontextprotocol/sdk`). It talks to the HTTP API at
   CLOSEDBELL_URL (default http://localhost:8787). Tools (zod input schemas, clear descriptions):
   - closedbell_markets: GET /api/dealer -> per-symbol bid/ask/fair/mode/reasons, book value.
   - closedbell_quote {symbol, side: buy|sell, sizeUsd}: POST /api/quote -> firm quote (does not trade).
   - closedbell_trade {symbol, side, sizeUsd}: needs CLOSEDBELL_ACCOUNT_ID + CLOSEDBELL_PRIVATE_KEY env
     (a testnet taker account). Uses ClosedBellClient.trade from src/sdk/client.ts. If env missing, return
     a helpful error saying how to get a testnet account. Never log the key.
   - closedbell_vault: GET /api/vault -> NAV per share, holdings.
   - closedbell_analyst: GET /api/analyst -> the desk's AI event-risk view per symbol (may 404 on older servers; handle).
   - closedbell_faucet {accountId}: POST /api/faucet body {account} -> test cbUSD drip.
   Return results as JSON text content. Handle HTTP errors gracefully.
2. package.json script "mcp": "tsx src/mcp.ts".
3. docs/agent-skill/SKILL.md — an agent skill (frontmatter: name: closedbell-dealer, description: one line on
   when to use it). Body: what the desk is, how pricing works in 5 lines, the HTTP API (quote -> prepare -> sign
   -> submit) with curl examples, the SDK snippet, MCP config JSON snippet for Claude Desktop/Claude Code, safety
   notes (testnet only, quotes expire in 15-30s, verify the prepared tx before signing — the SDK does this).
4. apps/agent/src/mcp.test.ts — node:test unit tests for the tool handlers with a mocked fetch (no network).

Rules
- Do NOT run git. Do NOT read or edit any .env file. Do NOT edit server.ts, quote.ts, desk.ts, risk.ts.
- Keep the code style of the repo (2-space, double quotes, ESM .js import suffixes).
- When done run: cd apps/agent && pnpm test && pnpm typecheck  — fix anything you broke.
- Finish by printing a short summary of files changed.
