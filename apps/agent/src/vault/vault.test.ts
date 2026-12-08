import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  depositShareUnits, navPerShareOf, readJournal, rejectDuplicate, saveJournal, unitsDown, withdrawalPlan,
  type Position,
} from "./nav.js";

const VAULT = "0.0.100";
const LP = "0.0.200";
const USD = "0.0.300";
const NOW = 1_800_000_000_000;
const b64 = (s: string) => Buffer.from(s).toString("base64");


const pos = (symbol: string, units: number, fairValue: number, decimals = 8): Position => ({
  symbol, tokenId: `t-${symbol}`, decimals, units, tokens: units / 10 ** decimals, fairValue, valueUsd: (units / 10 ** decimals) * fairValue,
});

// ------------------------------------------------------------- deposit share math

test("deposit shares scale inversely with NAV per share", () => {
  assert.equal(depositShareUnits(200_000_000, 1), 200_000_000);
  assert.equal(depositShareUnits(200_000_000, 1.25), 160_000_000);
  assert.equal(depositShareUnits(200_000_000, 0.8), 250_000_000);
  assert.equal(depositShareUnits(100_000_000, navPerShareOf(10_000, 0)), 100_000_000, "empty vault prices at 1.0");
});

test("deposit rounding never favours the depositor beyond one unit", () => {
  for (const nav of [0.3, 0.7, 1.000001, 1.0373, 3, 7.77, 123.456]) {
    for (const usdUnits of [10_000_000, 13_333_333, 200_000_000, 987_654_321]) {
      const units = depositShareUnits(usdUnits, nav);
      const exact = usdUnits / nav;
      assert.ok(units <= exact + 1, `nav ${nav} usd ${usdUnits}: ${units} > ${exact}`);
      assert.ok(units > exact - 1, `nav ${nav} usd ${usdUnits}: rounded down by more than a unit`);
    }
  }
  assert.equal(depositShareUnits(10_000_000, 3), 3_333_333, "rounds down, not to nearest");
});

test("deposit rejects bad inputs", () => {
  assert.throws(() => depositShareUnits(0, 1), /invalid deposit/);
  assert.throws(() => depositShareUnits(1.5, 1), /invalid deposit/);
  assert.throws(() => depositShareUnits(100, 0), /not positive/);
  assert.throws(() => depositShareUnits(1, 2), /too small/);
});

test("unitsDown floors and rejects unsafe amounts", () => {
  assert.equal(unitsDown(1.2345679, 6), 1_234_567);
  assert.equal(unitsDown(0.29, 2), 29, "absorbs float noise");
  assert.throws(() => unitsDown(-1, 6));
  assert.throws(() => unitsDown(1e30, 6));
});

// ------------------------------------------------------------- withdrawals

test("exit fee is 10 bps of gross and stays in the vault", () => {
  const plan = withdrawalPlan(100_000_000, { navPerShare: 1, sharesOutstanding: 10_000, cashUnits: 5_000_000_000, positions: [] });
  assert.equal(plan.grossUnits, 100_000_000);
  assert.equal(plan.netUnits, 99_900_000);
  assert.equal(plan.cashUnits, 99_900_000);
  assert.equal(plan.feeUsd, 0.1);
  assert.deepEqual(plan.stocks, []);
});

test("withdrawal rounding favours the vault (gross down, fee up)", () => {
  const one = withdrawalPlan(1, { navPerShare: 1.9, sharesOutstanding: 10, cashUnits: 1_000, positions: [] });
  assert.equal(one.grossUnits, 1);
  assert.equal(one.netUnits, 0, "a one-unit payout loses its unit to the fee");
  const odd = withdrawalPlan(33_333_333, { navPerShare: 1.2345, sharesOutstanding: 10_000, cashUnits: 1e12, positions: [] });
  assert.ok(odd.grossUnits <= 33.333333 * 1.2345 * 1e6);
  assert.ok(odd.netUnits <= odd.grossUnits * 0.999);
});

test("cash shortfall is paid pro-rata in stock tokens at fair value", () => {
  const positions = [pos("AAPL", 100_000_000, 200), pos("NVDA", 300_000_000, 100)]; // $200 + $300 of stock
  const plan = withdrawalPlan(100_000_000, { navPerShare: 1, sharesOutstanding: 600, cashUnits: 49_900_000, positions });
  assert.equal(plan.cashUnits, 49_900_000);
  // $50 remaining out of $500 of stock → 10% of each position, rounded down.
  const [aapl, nvda] = plan.stocks;
  assert.equal(aapl!.units, 10_000_000);
  assert.equal(nvda!.units, 30_000_000);
  assert.ok(plan.usd <= plan.netUnits / 1e6 + 1e-9, "in-kind payout never exceeds net");
  assert.ok(Math.abs(plan.usd - 99.9) < 1e-6);
});

test("withdrawal fails explicitly when the vault cannot cover it", () => {
  assert.throws(() => withdrawalPlan(100_000_000, { navPerShare: 1, sharesOutstanding: 1_000, cashUnits: 10, positions: [] }), /cannot cover/);
  assert.throws(() => withdrawalPlan(2_000_000_000, { navPerShare: 1, sharesOutstanding: 1_000, cashUnits: 1e12, positions: [] }), /exceeds/);
});

test("deposit then withdrawal keeps NAV per share within rounding + exit fee", () => {
  let book = 10_000, shares = 10_000;
  const navBefore = navPerShareOf(book, shares);
  const minted = depositShareUnits(200_000_000, navBefore) / 1e6;
  book += 200; shares += minted;
  const navMid = navPerShareOf(book, shares);
  assert.ok(navMid >= navBefore && navMid - navBefore < 1e-9);
  const out = withdrawalPlan(Math.floor(minted / 2 * 1e6), { navPerShare: navMid, sharesOutstanding: shares, cashUnits: 1e12, positions: [] });
  book -= out.usd; shares -= minted / 2;
  const navAfter = navPerShareOf(book, shares);
  const feeBump = out.feeUsd / shares;
  assert.ok(navAfter >= navMid, "redemptions never dilute remaining LPs");
  assert.ok(navAfter - navMid <= feeBump + 1e-9);
});

// ------------------------------------------------------------- transfer validation

// ------------------------------------------------------------- journal / duplicates

test("processed and in-flight transaction ids are rejected", async () => {
  process.env.VAULT_JOURNAL_PATH = join(await mkdtemp(join(tmpdir(), "vault-test-")), "vault.json");
  const j = await readJournal();
  assert.deepEqual(j.processed, {});
  assert.doesNotThrow(() => rejectDuplicate(j, "0.0.42-1-1"));
  j.processed["0.0.42-1-1"] = { status: "settled", kind: "deposit", at: "", outgoing: [] };
  j.processed["0.0.42-2-2"] = { status: "pending", kind: "withdraw", at: "", outgoing: ["0.0.100-3-3"] };
  await saveJournal(j);
  const back = await readJournal();
  assert.throws(() => rejectDuplicate(back, "0.0.42-1-1"), /already processed/);
  assert.throws(() => rejectDuplicate(back, "0.0.42-2-2"), /do not resend/);
  delete process.env.VAULT_JOURNAL_PATH;
});
