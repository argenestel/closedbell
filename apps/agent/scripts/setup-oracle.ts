/** Deploys the ClosedBellMarks contract from the desk (vault) account and records it in the network config. */
import { readFileSync, writeFileSync } from "node:fs";
import { ContractCreateFlow, Hbar } from "@hashgraph/sdk";
import { env, NETWORK_CONFIG_PATH, networkConfig } from "../src/config.js";
import { deskClient, MIRROR } from "../src/hedera/client.js";
import { MARKS_BYTECODE } from "../src/oracle/marks.js";

const cfg = networkConfig();
if (!cfg) throw new Error("network config missing");
if (cfg.oracle && !process.argv.includes("--redeploy")) {
  console.log(`Oracle already deployed: ${cfg.oracle.contractId} (${cfg.oracle.evmAddress}). Pass --redeploy for a new one.`);
  process.exit(0);
}
const client = deskClient();
if (!client) throw new Error("desk account not configured");
client.setDefaultMaxTransactionFee(new Hbar(20));

const tx = await new ContractCreateFlow().setBytecode(MARKS_BYTECODE).setGas(1_500_000).execute(client);
const receipt = await tx.getReceipt(client);
const contractId = receipt.contractId!.toString();

let evmAddress = "";
for (let i = 0; i < 10 && !evmAddress; i++) {
  await new Promise((r) => setTimeout(r, 3000));
  const res = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/contracts/${contractId}`);
  if (res.ok) evmAddress = ((await res.json()) as { evm_address: string }).evm_address;
}
if (!evmAddress) throw new Error(`deployed ${contractId} but the mirror node has no EVM address yet; rerun later`);

const raw = JSON.parse(readFileSync(NETWORK_CONFIG_PATH, "utf8"));
raw.oracle = { contractId, evmAddress, deployedAt: new Date().toISOString(), txId: tx.transactionId.toString() };
writeFileSync(NETWORK_CONFIG_PATH, `${JSON.stringify(raw, null, 2)}\n`);
console.log(`Deployed ClosedBellMarks ${contractId} (${evmAddress}) on ${env.HEDERA_NETWORK}: https://hashscan.io/${env.HEDERA_NETWORK}/contract/${contractId}`);
process.exit(0);
