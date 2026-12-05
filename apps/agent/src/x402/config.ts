/**
 * x402 settings. The desk sells a per-call signal to other agents and buys the HBAR-USD price it
 * needs to value that income. Both sides settle on Hedera through an x402 facilitator.
 */
import { env } from "../config.js";

export const X402_NETWORK = env.HEDERA_NETWORK === "mainnet" ? "hedera:mainnet" : "hedera:testnet";
export const HBAR_ASSET = "0.0.0";
export const TINYBARS = 100_000_000;

export const x402Settings = () => ({
  facilitatorUrl: process.env.X402_FACILITATOR_URL ?? (env.HEDERA_NETWORK === "mainnet" ? "" : "https://api.testnet.blocky402.com"),
  /** Price of one desk signal, in tinybars (0.05 HBAR by default). */
  signalTinybars: BigInt(process.env.X402_SIGNAL_TINYBARS ?? "5000000"),
  /** Market HBAR-USD seller (x402, paid in HBAR). "off" disables the purchase. */
  hbarOracleUrl: process.env.X402_HBAR_ORACLE_URL ?? (env.HEDERA_NETWORK === "mainnet" ? "off" : "https://oracle7-production.up.railway.app/quote/HBAR-USD"),
  /** Guardrails on the desk's own x402 spending. */
  maxPerPaymentTinybars: BigInt(process.env.X402_MAX_PER_PAYMENT_TINYBARS ?? "2000000"), // 0.02 HBAR
  maxDailyTinybars: BigInt(process.env.X402_MAX_DAILY_TINYBARS ?? "100000000"), // 1 HBAR
  oracleRefreshMin: Number(process.env.X402_ORACLE_REFRESH_MIN ?? 30),
});
