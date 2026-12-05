import { toast } from "sonner";
import { api, type NetworkInfo, type PnlSummary } from "./api";
import { localDateTime } from "./format";
import { SkeletonRows } from "./ui";
import { useLive } from "./useLive";

/** Small sums matter here (a signal sells for a fraction of a cent), so show enough digits to see them. */
const money = (n: number) => {
  const a = Math.abs(n);
  const digits = a === 0 ? 2 : a < 0.01 ? 4 : a < 1 ? 3 : 2;
  return `${n < 0 ? "−" : ""}$${a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: digits })}`;
};
const topicUrl = (network: string, id: string) => `https://hashscan.io/${network}/topic/${id}`;
const hbarOf = (tinybars: string | number) => Number(tinybars) / 1e8;

/**
 * What the desk earned and what it paid to run, line by line, with the hourly copy it publishes to
 * HCS and the identity other agents use to find and pay it.
 */
export function Economics({ pnl, net }: { pnl: PnlSummary | null; net: NetworkInfo | null }) {
  const x402 = useLive(api.x402, 60_000);
  const ledger = useLive(api.ledger, 60_000);
  const id = useLive(api.identity, 300_000);
  const network = net?.network ?? "testnet";
  const c = pnl?.costsByKind;
  const x = x402.data;

  if (!pnl || !c) return <SkeletonRows rows={6} />;

  const revenue = pnl.spreadEarnedUsd + pnl.serviceRevenueUsd;
  const costs = c.hedera + c.data + c.inference + c["issuer-fee"];
  const signalHbar = x ? hbarOf(x.signal.priceTinybars) : null;
  const entries = ledger.data?.entries ?? [];

  return (
    <>
      <section className="section">
        <div className="section-head">
          <h2>Earned and spent</h2>
          <span className="muted small">Since {localDateTime(pnl.since)}</span>
        </div>
        <div className="econ">
          <table className="table econ-table">
            <caption className="sr-only">Revenue</caption>
            <thead><tr><th scope="col">Earned</th><th scope="col" className="r">USD</th></tr></thead>
            <tbody>
              <tr><td>Trade spread<span className="econ-note">{pnl.fills.length} trades against the vault</span></td><td className="r num up">{money(pnl.spreadEarnedUsd)}</td></tr>
              <tr>
                <td>Signal sales<span className="econ-note">{pnl.serviceSales} paid over x402{signalHbar != null ? `, ${signalHbar} HBAR each` : ""}</span></td>
                <td className="r num up">{money(pnl.serviceRevenueUsd)}</td>
              </tr>
            </tbody>
            <tfoot><tr><th scope="row">Total</th><td className="r num">{money(revenue)}</td></tr></tfoot>
          </table>
          <table className="table econ-table">
            <caption className="sr-only">Costs</caption>
            <thead><tr><th scope="col">Spent</th><th scope="col" className="r">USD</th></tr></thead>
            <tbody>
              <tr><td>Hedera network fees<span className="econ-note">Settlement, HCS messages, rebalances</span></td><td className="r num">{money(-c.hedera)}</td></tr>
              <tr>
                <td>Market data<span className="econ-note">{x?.spending.oracle ? `HBAR-USD bought over x402, ${hbarOf(x.spending.spentTodayTinybars)} of ${hbarOf(x.spending.maxDailyTinybars)} HBAR budget used today` : "HBAR-USD"}</span></td>
                <td className="r num">{money(-c.data)}</td>
              </tr>
              <tr><td>AI inference<span className="econ-note">Event-risk analyst</span></td><td className="r num">{money(-c.inference)}</td></tr>
              <tr><td>Issuer fees<span className="econ-note">Minting and redeeming to rebalance</span></td><td className="r num">{money(-c["issuer-fee"])}</td></tr>
            </tbody>
            <tfoot><tr><th scope="row">Total</th><td className="r num">{money(-costs)}</td></tr></tfoot>
          </table>
        </div>
        <p className="muted small econ-foot">
          Operating result {money(revenue - costs)}. Net P&L above also counts the stock held, marked to the latest price.
          {x?.hbarUsd && <> HBAR is valued at {money(x.hbarUsd.usd)}{x.hbarUsd.source === "x402-oracle" ? ", a market price the desk buys from another agent" : ", the network's exchange rate"}.</>}
        </p>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Published ledger</h2>
          {net?.ledgerTopic && <a className="small" href={topicUrl(network, net.ledgerTopic)} target="_blank" rel="noreferrer">HCS topic {net.ledgerTopic}</a>}
        </div>
        {!net?.ledgerTopic ? (
          <p className="muted small">No ledger topic on this network yet.</p>
        ) : entries.length === 0 ? (
          <p className="muted small">The first entry is published within an hour of the desk starting.</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead><tr><th scope="col">Entry</th><th scope="col">Period</th><th scope="col" className="r">Earned</th><th scope="col" className="r">Spent</th><th scope="col" className="r">Period net</th></tr></thead>
              <tbody>
                {entries.slice(0, 8).map((e) => {
                  const m = e.message;
                  if (!m?.revenue) return null;
                  const earned = m.revenue.spreadUsd + m.revenue.x402Usd;
                  const spent = m.costs.hederaUsd + m.costs.dataUsd + m.costs.inferenceUsd + m.costs.issuerFeeUsd;
                  return (
                    <tr key={e.sequence}>
                      <td><a className="num" href={`https://hashscan.io/${network}/topic/${net.ledgerTopic}/message/${e.sequence}`} target="_blank" rel="noreferrer">#{e.sequence}</a></td>
                      <td className="muted">{m.from ? `${localDateTime(m.from)} to ${localDateTime(m.to)}` : `Through ${localDateTime(m.to)}`}</td>
                      <td className="r num">{money(earned)}</td>
                      <td className="r num">{money(-spent)}</td>
                      <td className={`r num ${m.periodNetUsd < 0 ? "down" : "up"}`}>{money(m.periodNetUsd)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {id.data && (
        <section className="section">
          <div className="section-head">
            <h2>Agent identity</h2>
            <a className="small" href="/.well-known/agent.json" target="_blank" rel="noreferrer">Agent card</a>
          </div>
          <dl className="details id-details">
            <div>
              <dt>UAID (HCS-14)</dt>
              <dd>
                <code className="uaid" title={id.data.uaid}>{id.data.uaid.split(";")[0]}</code>
                <button className="link" onClick={() => { void navigator.clipboard.writeText(id.data!.uaid); toast.success("UAID copied"); }}>Copy</button>
              </dd>
            </div>
            <div><dt>Account</dt><dd><a className="num" href={`https://hashscan.io/${network}/account/${id.data.account}`} target="_blank" rel="noreferrer">{id.data.account}</a></dd></div>
            {id.data.topics.profile && <div><dt>Profile</dt><dd><a className="num" href={topicUrl(network, id.data.topics.profile)} target="_blank" rel="noreferrer">HCS topic {id.data.topics.profile}</a></dd></div>}
            {x?.enabled && <div><dt>Paid signal</dt><dd><code>GET {x.signal.path}</code> <span className="muted">{signalHbar} HBAR over x402</span></dd></div>}
          </dl>
        </section>
      )}
    </>
  );
}
