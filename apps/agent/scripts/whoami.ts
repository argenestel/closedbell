/** Identifies the testnet account for the root .env PRIVATE_KEY without printing the key. */
import { PrivateKey } from "@hashgraph/sdk";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const raw = readFileSync(resolve(import.meta.dirname, "../../../.env"), "utf8").match(/^PRIVATE_KEY=(.*)$/m)?.[1]?.trim().replace(/^["']|["']$/g, "");
if (!raw) throw new Error("PRIVATE_KEY not found in root .env");
const attempts: [string, () => PrivateKey][] = [
  ["DER", () => PrivateKey.fromStringDer(raw)],
  ["ECDSA", () => PrivateKey.fromStringECDSA(raw)],
  ["ED25519", () => PrivateKey.fromStringED25519(raw)],
];
for (const [kind, f] of attempts) {
  let k: PrivateKey;
  try { k = f(); } catch { continue; }
  const pub = k.publicKey.toStringRaw();
  const type = k.type;
  const r = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/accounts?account.publickey=${pub}&balance=true&limit=5`);
  const body = (await r.json()) as { accounts: { account: string; balance: { balance: number }; evm_address: string }[] };
  if (body.accounts?.length) {
    for (const a of body.accounts) console.log(JSON.stringify({ parsedAs: kind, keyType: type, account: a.account, hbar: a.balance.balance / 1e8, evm: a.evm_address }));
    process.exit(0);
  }
  if (type === "secp256k1") {
    const evm = `0x${k.publicKey.toEvmAddress()}`;
    const r2 = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/accounts/${evm}`);
    if (r2.ok) { const a = (await r2.json()) as { account: string; balance: { balance: number } }; console.log(JSON.stringify({ parsedAs: kind, keyType: type, account: a.account, hbar: a.balance.balance / 1e8, evm })); process.exit(0); }
  }
  console.log(JSON.stringify({ parsedAs: kind, keyType: type, account: null }));
}
