import { config as loadEnv } from "dotenv";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

// Repo-root .env (shared secrets: PYTH_API_KEY) first, then apps/agent/.env overrides. In a checkout, the Base
// deployer key in contracts/.env.base is the operator unless OPERATOR_PRIVATE_KEY says otherwise.
const here = import.meta.dirname;
loadEnv({ path: resolve(here, "../../../.env"), quiet: true });
loadEnv({ path: resolve(here, "../../../contracts/.env.base"), quiet: true });
loadEnv({ path: resolve(here, "../.env"), override: true, quiet: true });

const Env = z.object({
  NETWORK: z.enum(["base-sepolia", "base"]).default("base-sepolia"),
  /** JSON-RPC endpoint for NETWORK. The public Base endpoint works; a provider's URL (key in the path) is kept secret. */
  BASE_RPC_URL: z.string().url().optional(),
  BASE_RPC_URLS: z.string().optional(),
  BASE_RPC_FALLBACK_URL: z.string().url().optional(),
  /** The desk agent's key: settles fills, deposits and withdrawals, runs the issuer window, posts marks and notes. */
  OPERATOR_PRIVATE_KEY: z.string().optional(),
  DEPLOYER_PRIVATE_KEY: z.string().optional(),
  PYTH_API_KEY: z.string().optional(),
  PYTH_HERMES_URL: z.string().default("https://hermes.pyth.network"),
  // Event-risk analyst: any OpenAI-compatible chat endpoint (OpenRouter by default; OpenCode Go works too).
  LLM_BASE_URL: z.string().default("https://openrouter.ai/api/v1"),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().default("deepseek/deepseek-v4.1-flash"),
  // What one million tokens cost on the primary provider, so inference shows up in the books. Defaults are
  // DeepSeek V4.1 Flash list prices; a prepaid plan is still booked at list price so costs aren't hidden.
  LLM_USD_PER_MTOK_IN: z.coerce.number().default(0.15),
  LLM_USD_PER_MTOK_OUT: z.coerce.number().default(0.6),
  // Optional second provider, used only when the primary call fails (e.g. a free model).
  LLM_FALLBACK_BASE_URL: z.string().optional(),
  LLM_FALLBACK_API_KEY: z.string().optional(),
  LLM_FALLBACK_MODEL: z.string().optional(),
  LLM_FALLBACK_USD_PER_MTOK_IN: z.coerce.number().default(0),
  LLM_FALLBACK_USD_PER_MTOK_OUT: z.coerce.number().default(0),
  // Extra models on the primary provider that sit on the analyst panel (comma-separated, e.g. "qwen4-max,glm-5.3").
  LLM_PANEL_MODELS: z.string().default(""),
  // xAI (Grok): optional; when set it joins the analyst panel and is the last fallback for the position agent. GROK_API_KEY also works.
  XAI_API_KEY: z.string().optional(),
  GROK_API_KEY: z.string().optional(),
  XAI_BASE_URL: z.string().default("https://api.x.ai/v1"),
  XAI_MODEL: z.string().default("grok-4.6"),
  // Grok 4.6 list price per million tokens (xAI /v1/language-models).
  XAI_USD_PER_MTOK_IN: z.coerce.number().default(2),
  XAI_USD_PER_MTOK_OUT: z.coerce.number().default(6),
  ANALYST_INTERVAL_MIN: z.coerce.number().default(30),
  POSITION_INTERVAL_MIN: z.coerce.number().default(15),
  POSITION_AUTO_USD: z.coerce.number().default(400),
  POSITION_DAILY_USD: z.coerce.number().default(2000),
  WEB_DIST: z.string().optional(),
  ADMIN_TOKEN: z.string().optional(),
  PORT: z.coerce.number().default(8787),
  MAX_REFERENCE_AGE_SEC: z.coerce.number().default(120),
  /**
   * Hours the desk's price source covers, which is when the desk treats the stock as open: "extended"
   * (4:00-20:00 New York, the Yahoo chart feed with pre and post-market), "regular" (9:30-16:00, e.g. Pyth's
   * Equity.US feeds) or "23x5" (a feed that also covers the overnight session). Outside these hours the desk
   * quotes as if closed, even while the stock trades overnight somewhere it can't see.
   */
  PRICE_HOURS: z.enum(["regular", "extended", "23x5"]).default("extended"),
  /** Hours the stock exchange itself trades, shown to users and the AI agents. Nasdaq went 23/5 on Dec 6, 2026. */
  VENUE_HOURS: z.enum(["regular", "extended", "23x5"]).default("23x5"),
  MAX_PREMIUM_BPS: z.coerce.number().default(100),
  ALLOW_MAINNET_EXECUTION: z.string().optional(),
});

// Treat empty values in .env (e.g. "DESK_ACCOUNT_ID_TESTNET=") as unset.
const cleaned = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ""));
export const env = Env.parse(cleaned);

export function operatorKey(): string | undefined {
  return env.OPERATOR_PRIVATE_KEY ?? env.DEPLOYER_PRIVATE_KEY;
}

/** The vault (the ClosedBellDesk contract) that counterparties trade with. */
export function deskAccountId(): string | undefined {
  return networkConfig()?.vault;
}

/** Public network config written by scripts/base-deploy.ts (contract addresses, no secrets). */
export interface NetworkConfig {
  network: "base-sepolia" | "base";
  chainId: number;
  /** The operator: the desk agent's own address, which signs settlements and pays gas. */
  operator: string;
  /** Who plays the stock issuer; on testnet the desk contract's issuer window, run by the operator. */
  issuer: string;
  /** ClosedBellDesk: the vault, its cbLP share token, fills, orders and the desk's notes. */
  vault: string;
  /** ClosedBellMarks contract the desk posts stock marks to. */
  oracle?: { contractId: string; evmAddress: string; deployedAt: string };
  tokens: {
    usd: { id: string; symbol: string; decimals: number };
    lp: { id: string; symbol: string; decimals: number };
    stocks: Record<string, { id: string; symbol: string; decimals: number }>;
  };
  takers?: Record<string, string>;
  /** Test traders the team runs (scripts/setup-bots.ts); the app labels their trades. */
  bots?: string[];
  createdAt: string;
}

const networkConfigPath = resolve(here, `../config/${env.NETWORK}.json`);

export function networkConfig(): NetworkConfig | null {
  if (!existsSync(networkConfigPath)) return null;
  return JSON.parse(readFileSync(networkConfigPath, "utf8")) as NetworkConfig;
}

export const NETWORK_CONFIG_PATH = networkConfigPath;

/**
 * The one gate for everything that signs or moves value (fills, vault payouts, issuer swaps, the
 * risk loop). The config must be for the network the process runs on, and mainnet needs an
 * explicit ALLOW_MAINNET_EXECUTION=true, set only after the contracts and keys have been audited.
 * Returns a reason when execution isn't allowed, or null when it is.
 */
export function executionBlocked(cfg: NetworkConfig | null = networkConfig(), network: string = env.NETWORK): string | null {
  if (!cfg) return "network config missing";
  if (cfg.network !== network) return `config is for ${cfg.network} but NETWORK is ${network}`;
  if (cfg.network === "base" && process.env.ALLOW_MAINNET_EXECUTION !== "true") return "mainnet execution is off (set ALLOW_MAINNET_EXECUTION=true after the audit)";
  return null;
}
