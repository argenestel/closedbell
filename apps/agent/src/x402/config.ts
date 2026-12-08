/**
 * x402 settings. The desk sells a per-call signal to other agents and buys outside data, both paid in USDC
 * on Base through an x402 facilitator.
 */
import { env } from "../config.js";

export const X402_NETWORK = env.NETWORK === "base" ? "eip155:8453" : "eip155:84532";
/** Circle's USDC on Base and Base Sepolia. */
export const USDC = env.NETWORK === "base" ? "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" : "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
export const USDC_UNITS = 1_000_000;

export const x402Settings = () => ({
  facilitatorUrl: process.env.X402_FACILITATOR_URL ?? "https://x402.org/facilitator",
  /** Price of one desk signal, in USDC units (one cent by default). */
  signalUnits: BigInt(process.env.X402_SIGNAL_UNITS ?? "10000"),
  /** An x402 seller of ETH-USD the desk buys from to value gas; "off" uses the free spot price instead. */
  ethOracleUrl: process.env.X402_ETH_ORACLE_URL ?? "off",
  /** Guardrails on the desk's own x402 spending, in USDC units. */
  maxPerPaymentUnits: BigInt(process.env.X402_MAX_PER_PAYMENT_UNITS ?? "20000"), // $0.02
  maxDailyUnits: BigInt(process.env.X402_MAX_DAILY_UNITS ?? "1000000"), // $1
  oracleRefreshMin: Number(process.env.X402_ORACLE_REFRESH_MIN ?? 30),
});
