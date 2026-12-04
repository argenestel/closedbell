import "dotenv/config";
import { z } from "zod";

const Env = z.object({
  HEDERA_NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
  DESK_PRIVATE_KEY: z.string().optional(),
  DESK_EVM_ADDRESS: z.string().optional(),
  DESK_ACCOUNT_ID_TESTNET: z.string().optional(),
  DESK_ACCOUNT_ID_MAINNET: z.string().optional(),
  HCS_TOPIC_ID: z.string().optional(),
  MOCK_TOKEN_MAAPL: z.string().optional(),
  MOCK_TOKEN_MNVDA: z.string().optional(),
  PYTH_API_KEY: z.string().optional(),
  PYTH_HERMES_URL: z.string().default("https://hermes.pyth.network"),
  ANTHROPIC_API_KEY: z.string().optional(),
  PORT: z.coerce.number().default(8787),
  ASSESSMENT_FEE_HBAR: z.coerce.number().default(0.5),
  MAX_REFERENCE_AGE_SEC: z.coerce.number().default(120),
  MAX_PREMIUM_BPS: z.coerce.number().default(100),
  MIN_CASH_RESERVE_HBAR: z.coerce.number().default(5),
  ALLOW_MAINNET_EXECUTION: z.string().optional(),
});

// Treat empty values in .env (e.g. "DESK_ACCOUNT_ID_TESTNET=") as unset.
const cleaned = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ""));
export const env = Env.parse(cleaned);

export function deskAccountId(): string | undefined {
  return env.HEDERA_NETWORK === "mainnet" ? env.DESK_ACCOUNT_ID_MAINNET : env.DESK_ACCOUNT_ID_TESTNET;
}
