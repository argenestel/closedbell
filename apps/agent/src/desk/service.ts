/**
 * The desk's job pipeline: (paid) mandate → market view → decision → evidence loop → HCS → books.
 * Every response is signed with the desk key so a buyer can verify it came from this desk.
 */
import { PrivateKey } from "@hashgraph/sdk";
import { createHash } from "node:crypto";
import { env } from "../config.js";
import { deskBalanceHbar } from "../hedera/client.js";
import { publish } from "../hedera/hcs.js";
import { recordOperating } from "../ledger/books.js";
import { reconcile } from "./corporate.js";
import { decide } from "./llm.js";
import type { Decision, Mandate, MarketView } from "./types.js";

export interface Job {
  mandate: Mandate;
  view: MarketView & { depthSource?: string };
  decisions: Decision[]; // evidence purchases can add a second decision
  final: Decision;
  hcs: { sequence: number | null; txId: string | null; topicId: string; offline: boolean }[];
  signature: string | null;
  digest: string;
  paidBy?: { payer?: string; amount?: number; txId: string };
  execution: { status: "none" | "not_sent" | "sent"; reason?: string; txId?: string };
}

/**
 * Pays an evidence vendor (x402 / HBAR transfer). Returns null until a vendor is wired up,
 * in which case nothing is recorded as spent.
 * TODO: Blocky402 testnet client + native-HBAR fallback once a vendor is chosen.
 */
async function purchaseEvidence(_what: string, _costHbar: number): Promise<{ vendor: string; txId: string } | null> {
  return null;
}

const recent: Job[] = [];
export const recentJobs = () => recent.slice(-50).reverse();

function sign(payload: unknown): { digest: string; signature: string | null } {
  const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  if (!env.DESK_PRIVATE_KEY) return { digest, signature: null };
  const key = PrivateKey.fromStringECDSA(env.DESK_PRIVATE_KEY);
  return { digest, signature: Buffer.from(key.sign(Buffer.from(digest, "hex"))).toString("hex") };
}

async function tape(kind: string, mandate: Mandate, d: Decision, extra: Record<string, unknown> = {}) {
  return publish(kind, {
    mandateId: mandate.id,
    customer: mandate.customer,
    symbol: mandate.symbol,
    action: d.chosen.kind,
    fraction: d.chosen.fraction,
    premiumBps: d.chosen.premiumBps,
    fair: Number(d.fairValuePerToken.toFixed(4)),
    by: d.decidedBy,
    why: d.rationale.slice(0, 400),
    replay: d.replay ?? null,
    ...extra,
  });
}

export async function runJob(mandate: Mandate, view: MarketView & { depthSource?: string }, paidBy?: Job["paidBy"]): Promise<Job> {
  const cash = (await deskBalanceHbar()) ?? 0;
  // Replays run against a notional reserve so the demo does not depend on the live balance.
  const cashForRails = view.replay ? Math.max(cash, env.MIN_CASH_RESERVE_HBAR) : cash;

  const decisions: Decision[] = [];
  const hcs: Job["hcs"] = [];

  let d = await decide(mandate, view, cashForRails);
  decisions.push(d);
  hcs.push(await tape("decision", mandate, d));

  // Evidence loop: buy at most once per job, then decide again on the improved view.
  if (d.chosen.kind === "buy_evidence" && d.chosen.evidence) {
    const ev = d.chosen.evidence;
    // The operating book only holds real, settled money: a cost is recorded only when an
    // actual vendor payment settles. Replays simulate the purchase and never touch the book.
    const paid = view.replay ? null : await purchaseEvidence(ev.what, ev.costHbar);
    if (paid) {
      recordOperating({ kind: "data_cost", hbar: -ev.costHbar, usd: null, counterparty: paid.vendor, memo: `${ev.what} for ${mandate.id}`, txId: paid.txId });
    }
    if (!view.replay && !paid) {
      // No evidence was actually bought, so the view must not improve. Wait instead.
      const wait = d.considered.find((c) => c.kind === "defer" && c.allowed) ?? d.considered.find((c) => c.kind === "refuse")!;
      d = { ...d, chosen: wait, rationale: `The desk needed ${ev.what} but could not buy it, so it will not act on data it cannot check. ${wait.reason.charAt(0).toUpperCase() + wait.reason.slice(1)}.` };
      decisions.push(d);
      hcs.push(await tape("decision", mandate, d, { evidenceUnavailable: ev.what }));
      return finish(mandate, view, decisions, d, hcs, paidBy);
    }
    let improved: MarketView = view;
    if (view.pendingCorporateAction) {
      const action = view.pendingCorporateAction;
      if (!view.replay) reconcile(view.symbol);
      const ratio = action.kind === "split" && action.ratio ? action.ratio : 1;
      improved = { ...view, sharesPerToken: view.sharesPerToken * ratio, pendingCorporateAction: null, previousClose: null };
    } else if (view.cashOpen && !view.referenceFresh) {
      improved = { ...view, referenceFresh: true, referenceAgeSec: 1, referenceSource: view.replay ? "simulated live price (replay)" : "pyth (paid)" };
    }
    d = await decide(mandate, improved, cashForRails);
    decisions.push(d);
    hcs.push(await tape("decision", mandate, d, { afterEvidence: ev.what }));
  }

  return finish(mandate, view, decisions, d, hcs, paidBy);
}

function finish(
  mandate: Mandate,
  view: MarketView & { depthSource?: string },
  decisions: Decision[],
  d: Decision,
  hcs: Job["hcs"],
  paidBy?: Job["paidBy"],
): Job {
  const fills = d.chosen.kind === "execute" || d.chosen.kind === "partial";
  // Honest about execution: decisions are not yet routed to a pool.
  // TODO: route fills to the mock mAAPL/mNVDA SaucerSwap testnet pools and book them as simulated.
  const execution: Job["execution"] = fills
    ? { status: "not_sent", reason: view.replay ? "this is a replay, so no order is sent" : "testnet mock pools are not deployed yet" }
    : { status: "none" };
  const body = { mandate, final: d, view };
  const { digest, signature } = sign(body);
  const job: Job = { mandate, view, decisions, final: d, hcs, signature, digest, paidBy, execution };
  recent.push(job);
  return job;
}
