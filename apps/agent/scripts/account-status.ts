/** Looks up the desk alias on testnet + mainnet mirror nodes and records account IDs in .env. */
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const envPath = resolve(import.meta.dirname, "../.env");
const evm = process.env.DESK_EVM_ADDRESS;
if (!evm) throw new Error("DESK_EVM_ADDRESS missing — run `pnpm account:create` first");

const mirrors = {
  TESTNET: "https://testnet.mirrornode.hedera.com",
  MAINNET: "https://mainnet-public.mirrornode.hedera.com",
} as const;

let env = readFileSync(envPath, "utf8");
for (const [net, base] of Object.entries(mirrors)) {
  const res = await fetch(`${base}/api/v1/accounts/${evm}`);
  if (res.status === 404) {
    console.log(`${net}: not created yet (send HBAR to ${evm})`);
    continue;
  }
  if (!res.ok) {
    console.log(`${net}: mirror error ${res.status}`);
    continue;
  }
  const a = (await res.json()) as { account: string; balance: { balance: number } };
  console.log(`${net}: ${a.account}  balance ${(a.balance.balance / 1e8).toFixed(4)} HBAR`);
  env = env.replace(new RegExp(`^DESK_ACCOUNT_ID_${net}=.*$`, "m"), `DESK_ACCOUNT_ID_${net}=${a.account}`);
}
writeFileSync(envPath, env);
