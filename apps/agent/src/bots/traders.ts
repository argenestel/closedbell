/**
 * Test traders: accounts the team runs on testnet (scripts/setup-bots.ts) that trade against the desk
 * through the public SDK, exactly as an outside agent would: firm quote, sign the prepared swap, submit.
 * They keep flow going between outside users. Their account ids are listed under "bots" in the network
 * config, and the app labels their trades as test traders, so they're never passed off as customers.
 *
 * Each trader wakes every TRADER_MIN_GAP to TRADER_MAX_GAP minutes, buys a stock with part of its cbUSD or
 * sells part of a holding, and stops for the day after TRADER_DAILY_TRADES trades. Testnet only.
 *   TRADER_BOTS=0.0.1:hexkey,...  DESK_URL=http://desk:8787  node --import tsx src/bots/traders.ts
 */
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { ClosedBellClient } from "../sdk/client.js";

export interface Move { symbol: string; side: "buy" | "sell"; usd: number }

/**
 * One trader's next move from what it holds (tokens per symbol), the desk's fair values, and its cash.
 * Sells part of a holding a bit under half the time once it holds something; otherwise buys $15 to $150.
 */
export function pickMove(stocks: Record<string, number>, prices: Record<string, number>, cash: number, rand: () => number = Math.random): Move | null {
  const symbols = Object.keys(prices).filter((s) => prices[s]! > 0);
  if (symbols.length === 0) return null;
  const held = symbols.filter((s) => (stocks[s] ?? 0) * prices[s]! >= 20);
  const size = Math.round((15 + rand() * 135) * 100) / 100;
  if (held.length > 0 && (rand() < 0.45 || cash < size + 25)) {
    const symbol = held[Math.floor(rand() * held.length)]!;
    const value = (stocks[symbol] ?? 0) * prices[symbol]!;
    return { symbol, side: "sell", usd: Math.max(10, Math.floor(Math.min(size, value * 0.9) * 100) / 100) };
  }
  if (cash < size + 25) return null;
  return { symbol: symbols[Math.floor(rand() * symbols.length)]!, side: "buy", usd: size };
}

export function parseBots(raw: string | undefined): { id: string; key: string }[] {
  return (raw ?? "").split(",").map((p) => p.trim()).filter(Boolean).map((p) => {
    const [id, key] = p.split(":");
    if (!id || !/^0\.0\.\d+$/.test(id) || !key) throw new Error("TRADER_BOTS must be 0.0.x:key pairs separated by commas");
    return { id, key };
  });
}

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

async function main() {
  if ((process.env.HEDERA_NETWORK ?? "testnet") !== "testnet") throw new Error("test traders only run on testnet");
  const desk = (process.env.DESK_URL ?? "http://127.0.0.1:8787").replace(/\/+$/, "");
  const minGap = num(process.env.TRADER_MIN_GAP, 20), maxGap = num(process.env.TRADER_MAX_GAP, 60);
  const daily = num(process.env.TRADER_DAILY_TRADES, 30);
  const bots = parseBots(process.env.TRADER_BOTS);
  if (bots.length === 0) throw new Error("no TRADER_BOTS set: run scripts/setup-bots.ts");

  const get = async <T>(path: string): Promise<T> => {
    const r = await fetch(desk + path);
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return (await r.json()) as T;
  };
  const log = (id: string, msg: string) => console.log(`${new Date().toISOString()} ${id} ${msg}`);

  async function run(bot: { id: string; key: string }, first: number) {
    const client = new ClosedBellClient({ baseUrl: desk, accountId: bot.id, privateKey: bot.key });
    const done = new Map<string, number>();
    await delay(first);
    for (;;) {
      const day = new Date().toISOString().slice(0, 10);
      try {
        if ((done.get(day) ?? 0) >= daily) log(bot.id, "done for today");
        else {
          const [acct, vault] = await Promise.all([
            get<{ usd: number; stocks: Record<string, number> }>(`/api/account/${bot.id}`),
            get<{ positions: { symbol: string; fairValue: number }[] }>("/api/vault"),
          ]);
          const prices = Object.fromEntries(vault.positions.map((p) => [p.symbol, p.fairValue]));
          const move = pickMove(acct.stocks, prices, acct.usd);
          if (!move) log(bot.id, `nothing to do ($${acct.usd.toFixed(2)} cbUSD)`);
          else {
            const r = await client.trade(move.symbol, move.side, move.usd);
            if (r.ok) {
              done.set(day, (done.get(day) ?? 0) + 1);
              log(bot.id, `${move.side} m${move.symbol} $${move.usd} at ${r.fill.price} ${r.hashscan}`);
            } else log(bot.id, `${move.side} m${move.symbol} $${move.usd} refused: ${r.reason}`);
          }
        }
      } catch (err) {
        log(bot.id, `error: ${err instanceof Error ? err.message : String(err)}`);
      }
      await delay((minGap + Math.random() * (maxGap - minGap)) * 60_000);
    }
  }

  console.log(`${bots.length} test traders against ${desk}, every ${minGap}-${maxGap} min, up to ${daily} trades a day each`);
  // Stagger the first trades so the traders don't all quote at once.
  await Promise.all(bots.map((b, i) => run(b, i * 90_000 + Math.random() * 60_000)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
