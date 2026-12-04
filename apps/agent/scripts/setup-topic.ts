/** Creates the desk's HCS decision-tape topic and records HCS_TOPIC_ID in .env. Needs a funded account. */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { env } from "../src/config.js";
import { createTopic } from "../src/hedera/hcs.js";

if (env.HCS_TOPIC_ID) {
  console.log(`HCS topic already set: ${env.HCS_TOPIC_ID}`);
  process.exit(0);
}
const topicId = await createTopic("ClosedBell decision tape");
const envPath = resolve(import.meta.dirname, "../.env");
let text = readFileSync(envPath, "utf8");
text = /^HCS_TOPIC_ID=.*$/m.test(text) ? text.replace(/^HCS_TOPIC_ID=.*$/m, `HCS_TOPIC_ID=${topicId}`) : `${text.trimEnd()}\nHCS_TOPIC_ID=${topicId}\n`;
writeFileSync(envPath, text);
console.log(`Created HCS topic ${topicId} on ${env.HEDERA_NETWORK}: https://hashscan.io/${env.HEDERA_NETWORK}/topic/${topicId}`);
process.exit(0);
