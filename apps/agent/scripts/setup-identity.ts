/**
 * Creates the desk's ledger and identity topics (once), records their ids in config/<network>.json,
 * and publishes the desk's agent profile with its HCS-14 UAID. Re-running republishes the profile.
 *   pnpm --filter @closedbell/agent setup:identity
 */
import { readFileSync, writeFileSync } from "node:fs";
import { env, NETWORK_CONFIG_PATH, networkConfig } from "../src/config.js";
import { createTopic, publishTo } from "../src/hedera/hcs.js";
import { deskProfile } from "../src/identity.js";

const cfg = networkConfig();
if (!cfg) throw new Error("run setup:testnet first");
const raw = JSON.parse(readFileSync(NETWORK_CONFIG_PATH, "utf8"));
if (!raw.ledgerTopic) {
  raw.ledgerTopic = await createTopic("ClosedBell revenue and cost ledger");
  console.log(`ledger topic ${raw.ledgerTopic}`);
}
if (!raw.identityTopic) {
  raw.identityTopic = await createTopic("ClosedBell agent profile (HCS-14 UAID)");
  console.log(`identity topic ${raw.identityTopic}`);
}
writeFileSync(NETWORK_CONFIG_PATH, `${JSON.stringify(raw, null, 2)}\n`);

const profile = deskProfile(process.env.PUBLIC_URL);
if (!profile) throw new Error("desk account not configured");
const { endpoints, ...compact } = profile; // endpoints are served live; the topic carries the identity
const res = await publishTo(raw.identityTopic, "profile", { ...compact, ...(endpoints ? { card: endpoints.card } : {}) });
console.log(`profile #${res.sequence} on ${raw.identityTopic}: ${profile.uaid}`);
console.log(`https://hashscan.io/${env.HEDERA_NETWORK}/topic/${raw.identityTopic}`);
process.exit(0);
