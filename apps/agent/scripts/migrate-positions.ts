/**
 * One-time switch of the live vault from holding stock to creating it on each buy (Dec 8).
 *
 * Before: the vault bought stock from the testnet issuer with cash and sold it to buyers, so its value was
 * cash + the stock it held. After: the vault creates a token for each buy and owes every token outside it at
 * the stock's price, so its value is cash − what holders own. To switch without changing the vault's value, for
 * each stock the testnet issuer takes back what the vault holds and hands over the backing for what holders
 * already own, both at today's price, in one issuerTrade: it burns the vault's own tokens and mints
 * (vault's + holders') × price in cbUSD. Value before = cash + held × price; after = cash + supply × price −
 * holders' × price = the same.
 *
 * Run with the desk stopped (one sender per operator key):
 *   cd apps/agent && npx tsx scripts/migrate-positions.ts          # shows the plan
 *   cd apps/agent && npx tsx scripts/migrate-positions.ts --go     # sends it
 */
import { env, networkConfig } from "../src/config.js";
import { desk, provider, send, token } from "../src/base/chain.js";
import { getReference, type Symbol } from "../src/market/reference.js";
import { corporateState } from "../src/desk/corporate.js";
import { vaultNav } from "../src/vault/nav.js";

const go = process.argv.includes("--go");

async function main() {
  const cfg = networkConfig();
  if (env.NETWORK !== "base-sepolia" || cfg?.network !== "base-sepolia") throw new Error("Base Sepolia only");
  const d = desk(provider);
  const usd = cfg.tokens.usd;
  const cash = Number(await d.available(usd.id)) / 10 ** usd.decimals;
  let before = cash;
  const plan: { symbol: string; id: string; heldUnits: bigint; mintUnits: bigint; held: number; holders: number; price: number }[] = [];
  for (const [symbol, t] of Object.entries(cfg.tokens.stocks)) {
    const [heldUnits, supply] = (await Promise.all([d.available(t.id), token(t.id).totalSupply()])) as bigint[];
    const price = (await getReference(symbol as Symbol)).price * corporateState(symbol).sharesPerToken;
    const held = Number(heldUnits) / 10 ** t.decimals;
    const holders = Number(supply - heldUnits) / 10 ** t.decimals;
    before += held * price;
    const mintUnits = BigInt(Math.round(Number(supply) / 10 ** t.decimals * price * 10 ** usd.decimals));
    plan.push({ symbol, id: t.id, heldUnits, mintUnits, held, holders, price });
  }
  console.log(`vault ${cfg.vault}: cash $${cash.toFixed(2)}, value under the old rule $${before.toFixed(2)}`);
  for (const p of plan) {
    console.log(`  ${p.symbol.padEnd(6)} price $${p.price.toFixed(2)}  vault holds ${p.held.toFixed(6)}  holders own ${p.holders.toFixed(6)}  -> burn vault's, add $${(Number(p.mintUnits) / 1e6).toFixed(2)}`);
  }
  if (!go) return console.log("\nplan only; run with --go to send");

  for (const p of plan) {
    if (p.heldUnits === 0n && p.mintUnits === 0n) continue;
    const sent = await send(`switch ${p.symbol} to created-on-buy`, (o) => desk().issuerTrade(p.id, false, p.heldUnits, p.mintUnits, o));
    console.log(`  ${p.symbol} ${sent.hash}`);
  }
  const after = await vaultNav();
  console.log(`value under the new rule $${after.bookValueUsd.toFixed(2)} (was $${before.toFixed(2)}), ${after.sharesOutstanding.toFixed(2)} shares, $${after.navPerShare.toFixed(6)} a share`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
