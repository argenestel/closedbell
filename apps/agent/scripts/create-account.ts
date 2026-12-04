/**
 * Generates the desk's own Hedera key (ECDSA secp256k1) and writes it to apps/agent/.env.
 * The EVM alias address works on both testnet and mainnet: the first HBAR transfer to it
 * auto-creates the Hedera account (0.0.x) on that network. The private key is never printed.
 */
import { PrivateKey } from "@hashgraph/sdk";
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { resolve } from "node:path";

const envPath = resolve(import.meta.dirname, "../.env");
const existing = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";

if (/^DESK_PRIVATE_KEY=.+/m.test(existing)) {
  const addr = existing.match(/^DESK_EVM_ADDRESS=(.+)$/m)?.[1];
  console.log(`Key already exists in .env — not overwriting.\nDesk EVM address: ${addr}`);
  process.exit(0);
}

const key = PrivateKey.generateECDSA();
const evm = `0x${key.publicKey.toEvmAddress()}`;

const block = [
  "# --- ClosedBell desk identity (generated; never commit) ---",
  `DESK_PRIVATE_KEY=${key.toStringRaw()}`,
  `DESK_PUBLIC_KEY=${key.publicKey.toStringRaw()}`,
  `DESK_EVM_ADDRESS=${evm}`,
  "# Filled in after the alias is funded (run `pnpm account:status`)",
  "DESK_ACCOUNT_ID_TESTNET=",
  "DESK_ACCOUNT_ID_MAINNET=",
  "",
].join("\n");

writeFileSync(envPath, (existing ? existing.trimEnd() + "\n\n" : "") + block);
chmodSync(envPath, 0o600);
console.log(`Desk EVM address: ${evm}`);
console.log("Private key saved to apps/agent/.env (mode 600). Fund the address to create the account.");
