import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { api, type OnchainMark, type Oracle } from "./api";
import { duration, etTime, localDateTime } from "./format";
import { Empty, ExtLink, RowsSkeleton, SPRING, Stats } from "./kit";
import { useLive } from "./useLive";

export const hashscanTx = (network: string, txId: string) =>
  `https://hashscan.io/${network}/transaction/${txId.replace("@", "-").replace(/\.(\d+)$/, "-$1")}`;
export const hashscanContract = (network: string, id: string) => `https://hashscan.io/${network}/contract/${id}`;

const ago = (iso: string | null) => (iso ? `${duration(Date.now() - Date.parse(iso))} ago` : "never");
const bandPct = (bps: number) => `±${(bps / 100).toFixed(2)}%`;

function statusLine(m: OnchainMark) {
  if (m.status === "open") return "Exchange open, live price";
  if (m.status === "paused") return "Paused, don’t use";
  if (m.status === "closed") return m.priceTime ? `Closed since ${etTime(m.priceTime)}` : "Closed";
  return "Not posted yet";
}

/**
 * Price with its band: the dark part is one standard deviation, the light part two, which is the cut a
 * lender takes in the example. All rows share one scale so wider bands look wider.
 */
function Band({ m, scaleBps }: { m: OnchainMark; scaleBps: number }) {
  const one = Math.min(50, (m.bandBps / scaleBps) * 50);
  const two = Math.min(50, ((2 * m.bandBps) / scaleBps) * 50);
  const tone = m.status === "open" ? "bg-up" : m.status === "paused" ? "bg-muted-foreground" : "bg-night";
  return (
    <div className="relative h-5 w-full" aria-hidden>
      <div className="absolute inset-x-0 top-1/2 h-px bg-border" />
      <motion.div initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={SPRING} className={cn("absolute top-1/2 h-2 -translate-y-1/2 rounded-full opacity-25", tone)} style={{ left: `${50 - two}%`, width: `${2 * two}%` }} />
      <motion.div initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={SPRING} className={cn("absolute top-1/2 h-2 -translate-y-1/2 rounded-full opacity-60", tone)} style={{ left: `${50 - one}%`, width: `${2 * one}%` }} />
      <div className="absolute top-1/2 left-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-foreground" />
    </div>
  );
}

/** Activity tab: what the desk has written to the marks contract, read back from the chain. */
export function OnchainPrices({ network }: { network: string }) {
  const live = useLive(api.oracle, 30_000);
  const o = live.data;
  if (!o) return <RowsSkeleton rows={8} />;
  if (!o.contract) return <Empty>The marks contract isn’t deployed on this network yet.</Empty>;
  const marks = (o.marks ?? []).filter((m) => m.status !== "none");
  const scaleBps = Math.max(100, ...marks.map((m) => m.bandBps)) * 2.2;
  const lastPost = o.posts[0];
  return (
    <div className="pt-2">
      <p className="border-b py-3.5 text-sm text-muted-foreground">
        The desk writes each stock’s price, and how far it could really be from it, to a Hedera contract. Lending and trading contracts can read it to value stock tokens while the exchange is closed, when the last real price can be days old. It writes a stock when its price moves {o.rules.priceMoveBps / 100}%, its band changes by a quarter, the exchange opens or closes, or {o.rules.heartbeatOpenMin} minutes pass while open ({o.rules.heartbeatClosedMin / 60} hours while closed).
      </p>
      <Stats cols={4} items={[
        { k: "Contract", v: <ExtLink href={hashscanContract(network, o.contract.contractId)}>{o.contract.contractId}</ExtLink> },
        { k: "Last write", v: lastPost ? ago(lastPost.at) : "—" },
        { k: "Writes", v: o.postCount },
        { k: "Cost per write", v: o.avgFeeHbar != null ? `${o.avgFeeHbar.toFixed(2)} HBAR` : "—" },
      ]} />
      {o.lastError && <p className="mt-3 text-sm text-down">Last write failed {ago(o.lastError.at)}: {o.lastError.message}</p>}

      {marks.length === 0 ? <Empty>Nothing written yet. The first write happens a minute after the desk starts.</Empty> : (
        <ul className="mt-2 divide-y">
          {marks.map((m) => (
            <li key={m.symbol} className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-1 py-3.5 sm:grid-cols-[14rem_1fr_8rem]">
              <span>
                <span className="block font-semibold">m{m.symbol}</span>
                <span className="block text-sm text-muted-foreground">{statusLine(m)}</span>
              </span>
              <span className="order-last col-span-2 sm:order-none sm:col-span-1"><Band m={m} scaleBps={scaleBps} /></span>
              <span className="text-right">
                <span className="block font-semibold tabular-nums">${m.price.toFixed(2)}</span>
                <span className="block text-sm text-muted-foreground tabular-nums">{bandPct(m.bandBps)}, {ago(m.postedAt)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-sm text-muted-foreground">Dark band: one standard deviation. Light band: two, the cut a cautious lender would take.</p>

      <Reading o={o} />

      <p className="mt-8 border-b pb-2 text-sm font-bold text-muted-foreground">Recent writes</p>
      {o.posts.length === 0 ? <Empty>None yet.</Empty> : (
        <ul className="divide-y">
          {o.posts.slice(0, 10).map((p) => (
            <li key={p.txId} className="flex items-start justify-between gap-6 py-3.5">
              <span className="min-w-0">
                <span className="block font-semibold">{p.symbols.length === 1 ? `m${p.symbols[0]}` : `${p.symbols.length} stocks`}</span>
                <span className="block text-sm text-muted-foreground">{p.reason.replace(/first post/g, "first write").replace(/posted by hand/g, "written by hand")}, {localDateTime(p.at)}</span>
              </span>
              <ExtLink href={hashscanTx(network, p.txId)} className="shrink-0 text-sm">{p.feeHbar != null ? `${p.feeHbar.toFixed(2)} HBAR` : "View"}</ExtLink>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Reading({ o }: { o: Oracle }) {
  const nvda = o.marks?.find((m) => m.symbol === "NVDA");
  const floor = nvda && nvda.status !== "paused" ? nvda.price * (1 - (2 * nvda.bandBps) / 10_000) : null;
  return (
    <div className="mt-8 rounded-2xl bg-secondary p-5">
      <p className="font-bold">How a contract reads it</p>
      <p className="mt-1 text-sm text-muted-foreground">
        A lender holding mNVDA as collateral asks for the price minus two bands, and refuses a mark older than six hours or one the desk paused.
        {floor != null && <> Right now that values one mNVDA at <span className="font-semibold text-foreground">${floor.toFixed(2)}</span> instead of ${nvda!.price.toFixed(2)}.</>}
      </p>
      <pre className="mt-3 overflow-x-auto rounded-xl bg-background p-4 text-[13px] leading-relaxed"><code>{`ClosedBellMarks marks = ClosedBellMarks(${o.contract!.evmAddress});
// price minus two bands, 8 decimals; reverts if older than 6 hours or paused
int64 floor = marks.lowerBound("NVDA", 6 hours, 200);`}</code></pre>
      <p className="mt-3 text-sm text-muted-foreground">One signer: the desk, which also trades at these prices. Treat it as the desk’s mark, not a neutral oracle, and cap what depends on it.</p>
    </div>
  );
}

/** One line for the Trade page: this stock's on-chain mark. */
export function OnchainLine({ symbol, network }: { symbol: string; network: string }) {
  const live = useLive(api.oracle, 60_000);
  const o = live.data;
  const m = o?.marks?.find((x) => x.symbol === symbol && x.status !== "none");
  if (!o?.contract || !m) return null;
  return (
    <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
      The desk also writes this price to a Hedera contract for other apps to use: <span className="font-semibold text-foreground tabular-nums">${m.price.toFixed(2)} {bandPct(m.bandBps)}</span>, written {ago(m.postedAt)}.{" "}
      <ExtLink href={hashscanContract(network, o.contract.contractId)}>View contract</ExtLink>
    </p>
  );
}
