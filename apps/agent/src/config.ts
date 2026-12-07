import { config as loadEnv } from "dotenv";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

// Repo-root .env (shared secrets: PRIVATE_KEY, PYTH_API_KEY) first, then apps/agent/.env overrides.
const here = import.meta.dirname;
loadEnv({ path: resolve(here, "../../../.env"), quiet: true });
loadEnv({ path: resolve(here, "../.env"), override: true, quiet: true });

const Env = z.object({
  HEDERA_NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
  /** A backup mirror node provider for HEDERA_NETWORK (e.g. Validation Cloud, key in the path), used only when the public mirror fails. Secret: never logged. */
  HEDERA_MIRROR_URL: z.string().url().optional(),
  // Issuer / treasury: mints test tokens and plays the stock issuer's mint/redeem window on testnet.
  ISSUER_ACCOUNT_ID: z.string().optional(),
  ISSUER_PRIVATE_KEY: z.string().optional(),
  PRIVATE_KEY: z.string().optional(), // root .env funded key, used as issuer key when ISSUER_PRIVATE_KEY is unset
  // Vault: the dealer's book. Takers trade against it; LP deposits go into it.
  VAULT_ACCOUNT_ID: z.string().optional(),
  VAULT_PRIVATE_KEY: z.string().optional(),
  // Legacy desk identity (pre-vault); still used when no vault is configured.
  DESK_PRIVATE_KEY: z.string().optional(),
  DESK_EVM_ADDRESS: z.string().optional(),
  DESK_ACCOUNT_ID_TESTNET: z.string().optional(),
  DESK_ACCOUNT_ID_MAINNET: z.string().optional(),
  HCS_TOPIC_ID: z.string().optional(),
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
  // xAI (Grok): on the analyst panel, and the last fallback for the position agent. GROK_API_KEY also works.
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
  MIN_CASH_RESERVE_HBAR: z.coerce.number().default(5),
  ALLOW_MAINNET_EXECUTION: z.string().optional(),
});

// Treat empty values in .env (e.g. "DESK_ACCOUNT_ID_TESTNET=") as unset.
const cleaned = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ""));
export const env = Env.parse(cleaned);

export function issuerKey(): string | undefined {
  return env.ISSUER_PRIVATE_KEY ?? env.PRIVATE_KEY;
}

/** The account counterparties pay and trade with: the vault when configured, else the legacy desk. */
export function deskAccountId(): string | undefined {
  if (env.VAULT_ACCOUNT_ID) return env.VAULT_ACCOUNT_ID;
  return env.HEDERA_NETWORK === "mainnet" ? env.DESK_ACCOUNT_ID_MAINNET : env.DESK_ACCOUNT_ID_TESTNET;
}

export function deskKey(): string | undefined {
  return env.VAULT_PRIVATE_KEY ?? env.DESK_PRIVATE_KEY;
}

/** Public network config written by scripts/setup-testnet.ts (token and account ids, no secrets). */
export interface NetworkConfig {
  network: "testnet" | "mainnet";
  issuer: string;
  vault: string;
  hcsTopic?: string;
  /** Hourly revenue and cost ledger. */
  ledgerTopic?: string;
  /** The desk's agent profile (HCS-14 UAID). */
  identityTopic?: string;
  /** Account holding money for orders that fill at the open; the vault's key controls it (scripts/setup-escrow.ts). */
  escrow?: string;
  /** ClosedBellMarks contract the desk posts stock marks to (scripts/setup-oracle.ts). */
  oracle?: { contractId: string; evmAddress: string; deployedAt: string; txId: string };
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

const networkConfigPath = resolve(here, `../config/${env.HEDERA_NETWORK}.json`);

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
export function executionBlocked(cfg: NetworkConfig | null = networkConfig(), network: string = env.HEDERA_NETWORK): string | null {
  if (!cfg) return "network config missing";
  if (cfg.network !== network) return `config is for ${cfg.network} but HEDERA_NETWORK is ${network}`;
  if (cfg.network === "mainnet" && process.env.ALLOW_MAINNET_EXECUTION !== "true") return "mainnet execution is off (set ALLOW_MAINNET_EXECUTION=true after the audit)";
  return null;
}
