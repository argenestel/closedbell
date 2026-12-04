import { motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { api, type NetworkInfo, type PnlSummary, type VaultNav } from "./api";
import { TimeChart } from "./charts";
import { localDateTime } from "./format";
import { Num, press, Segmented, Shimmer, USD } from "./motion";
import { SkeletonRows, TokenIcon } from "./ui";
import { sendToken, WC_PROJECT_ID } from "./wallet";

type Instructions = { payTo: string; tokenId: string; memo: string; minUsd?: number };

function Copy({ value }: { value: string }) {
  return (
    <button className="copy" onClick={() => { void navigator.clipboard?.writeText(value); toast("Copied", { description: value }); }} aria-label={`Copy ${value}`}>
      Copy
    </button>
  );
}

export function Vault({ nav, net, pnl, account, onConnect, onChanged }: {
  nav: VaultNav | null;
  net: NetworkInfo | null;
  pnl: PnlSummary | null;
  account: string | null;
  onConnect: () => void;
  onChanged: () => void;
}) {
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [amount, setAmount] = useState("100");
  const [busy, setBusy] = useState<string | null>(null);
  const [manualAccount, setManualAccount] = useState("");
  const [ins, setIns] = useState<Instructions | null>(null);
  const [manualTx, setManualTx] = useState("");

  const n = Number(amount);
  const valid = Number.isFinite(n) && n > 0;
  const estShares = nav && valid && mode === "deposit" ? n / nav.navPerShare : null;
  const estUsd = nav && valid && mode === "withdraw" ? n * nav.navPerShare * 0.999 : null;
  const token = mode === "deposit" ? "cbUSD" : "cbLP";

  async function confirm(txId: string) {
    setBusy("Confirming on Hedera");
    if (mode === "deposit") {
      const r = await api.confirmDeposit(txId);
      if (r.ok) toast.success("Deposit credited", { description: `${r.shares?.toFixed(4)} cbLP at ${r.navPerShare?.toFixed(4)} per share.` });
      else toast.error("Deposit not credited", { description: r.reason });
    } else {
      const r = await api.confirmWithdraw(txId);
      if (r.ok) toast.success("Withdrawal paid", { description: `${r.usd?.toFixed(2)} cbUSD sent to your account${r.feeUsd ? ` (exit fee ${r.feeUsd.toFixed(2)})` : ""}.` });
      else toast.error("Withdrawal not paid", { description: r.reason });
    }
    setBusy(null);
    onChanged();
  }

  async function go() {
    if (!account || !net || !valid) return;
    try {
      setBusy("Preparing");
      const i = mode === "deposit" ? await api.depositInstructions(account) : await api.withdrawInstructions(account);
      const units = BigInt(Math.floor(n * 1e6)); // cbUSD and cbLP both use 6 decimals
      setBusy("Approve in your wallet");
      const txId = await sendToken(i.tokenId, i.payTo, units, i.memo);
      await confirm(txId);
    } catch (e) {
      toast.error(mode === "deposit" ? "Deposit not sent" : "Withdrawal not sent", { description: e instanceof Error ? e.message : String(e) });
      setBusy(null);
    }
  }

  async function getInstructions() {
    if (!/^0\.0\.\d+$/.test(manualAccount.trim())) {
      toast.error("Enter a Hedera account id", { description: "It looks like 0.0.12345." });
      return;
    }
    try {
      setIns(mode === "deposit" ? await api.depositInstructions(manualAccount.trim()) : await api.withdrawInstructions(manualAccount.trim()));
    } catch (e) {
      toast.error("Couldn't get instructions", { description: e instanceof Error ? e.message : String(e) });
    }
  }

  const book = nav?.bookValueUsd ?? 0;
  const snaps = (pnl?.snapshots ?? []).map((s) => ({ t: Date.parse(s.at), p: s.bookValueUsd }));

  return (
    <section className="page">
      <div className="page-head">
        <h1>Vault</h1>
        <p className="muted">Own a share of the dealer's book: you earn its spread and carry its inventory.</p>
      </div>

      <div className="vault-grid">
        <div>
          <dl className="summary">
            <div><dt>Value per share</dt><dd className="figure">{nav ? <Num value={nav.navPerShare} format={{ minimumFractionDigits: 4, maximumFractionDigits: 4 }} /> : "…"}</dd></div>
            <div><dt>Book value</dt><dd>{nav ? <Num value={nav.bookValueUsd} format={USD} /> : "…"}</dd></div>
            <div><dt>Shares</dt><dd>{nav ? <Num value={nav.sharesOutstanding} format={{ maximumFractionDigits: 0 }} /> : "…"}</dd></div>
            <div><dt>Cash</dt><dd>{nav ? `${((nav.cashUsd / (book || 1)) * 100).toFixed(0)}% of book` : "…"}</dd></div>
          </dl>

          <section className="section">
            <div className="section-head"><h2>Book value</h2><span className="muted small">Marked to market every 30 seconds</span></div>
            <TimeChart
              points={snaps}
              height={160}
              format={(v) => `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`}
              timeLabel={(t) => localDateTime(new Date(t).toISOString())}
              tickLabel={(t) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
              gapMs={15 * 60_000}
              gapLabel="offline"
              label="Vault book value over recent risk ticks"
            />
          </section>

          <section className="section">
            <div className="section-head"><h2>Holdings</h2></div>
            {nav ? (
              <table className="table">
                <thead><tr><th scope="col">Asset</th><th scope="col" className="r">Tokens</th><th scope="col" className="r">Fair value</th><th scope="col" className="r">Value</th><th scope="col" className="r">Share</th></tr></thead>
                <tbody>
                  <tr><td><span className="pair"><span className="usd-mark">$</span><b>cbUSD</b></span></td><td className="r num">{nav.cashUsd.toFixed(2)}</td><td className="r num">$1.00</td><td className="r num">${nav.cashUsd.toFixed(2)}</td><td className="r num">{((nav.cashUsd / (book || 1)) * 100).toFixed(1)}%</td></tr>
                  {nav.positions.map((p) => (
                    <tr key={p.symbol}>
                      <td><span className="pair"><TokenIcon symbol={p.symbol} size={24} mock /><b>m{p.symbol}</b></span></td>
                      <td className="r num">{p.tokens.toFixed(4)}</td>
                      <td className="r num">${p.fairValue.toFixed(2)}</td>
                      <td className="r num">${p.valueUsd.toFixed(2)}</td>
                      <td className="r num">{((p.valueUsd / (book || 1)) * 100).toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <SkeletonRows rows={5} />}
          </section>
        </div>

        <aside className="ticket" aria-label="Vault deposit and withdrawal">
          <header className="ticket-head">
            <Segmented label="Vault action" value={mode} onChange={(m) => { setMode(m); setIns(null); }} options={[{ value: "deposit", label: "Deposit" }, { value: "withdraw", label: "Withdraw" }]} />
          </header>
          <div className="leg">
            <label className="leg-label" htmlFor="vault-amount">{mode === "deposit" ? "You deposit" : "You redeem"}</label>
            <div className="leg-row">
              <input id="vault-amount" className="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
              <span className="token-chip static">{mode === "deposit" ? <><span className="usd-mark">$</span>cbUSD</> : <>cbLP</>}</span>
            </div>
            <p className="leg-foot"><span>{mode === "deposit" ? "Minimum 10 cbUSD" : "A 10 bps exit fee stays in the vault"}</span></p>
          </div>
          <dl className="details">
            <div><dt>You get about</dt><dd className="num">{mode === "deposit" ? (estShares != null ? `${estShares.toFixed(4)} cbLP` : "—") : estUsd != null ? `${estUsd.toFixed(2)} cbUSD` : "—"}</dd></div>
            <div><dt>Price per share</dt><dd className="num">{nav ? nav.navPerShare.toFixed(4) : "—"}</dd></div>
          </dl>

          {account ? (
            <motion.button className="btn-primary" disabled={!valid || busy !== null} onClick={go} {...press}>
              {busy ? <Shimmer>{busy}</Shimmer> : mode === "deposit" ? "Deposit" : "Withdraw"}
            </motion.button>
          ) : WC_PROJECT_ID ? (
            <motion.button className="btn-primary" onClick={onConnect} {...press}>Connect wallet</motion.button>
          ) : (
            <ol className="steps">
              <li>
                <label className="leg-label" htmlFor="vault-account">Your Hedera account</label>
                <div className="inline-field">
                  <input id="vault-account" className="field" placeholder="0.0.12345" value={manualAccount} onChange={(e) => { setManualAccount(e.target.value); setIns(null); }} />
                  <button className="btn-secondary" onClick={() => void getInstructions()}>Get memo</button>
                </div>
              </li>
              {ins && (
                <li>
                  <p className="leg-label">Send {valid ? `${n} ` : ""}{token} from HashPack with exactly this memo</p>
                  <dl className="kv-list">
                    <div><dt>To</dt><dd><code>{ins.payTo}</code><Copy value={ins.payTo} /></dd></div>
                    <div><dt>Token</dt><dd><code>{ins.tokenId}</code><Copy value={ins.tokenId} /></dd></div>
                    <div><dt>Memo</dt><dd><code>{ins.memo}</code><Copy value={ins.memo} /></dd></div>
                  </dl>
                </li>
              )}
              {ins && (
                <li>
                  <label className="leg-label" htmlFor="vault-tx">Paste the transaction id</label>
                  <input id="vault-tx" className="field" placeholder="0.0.12345@1765000000.123456789" value={manualTx} onChange={(e) => setManualTx(e.target.value)} />
                  <motion.button className="btn-primary" disabled={!manualTx.trim() || busy !== null} onClick={() => void confirm(manualTx.trim())} {...press}>
                    {busy ? <Shimmer>{busy}</Shimmer> : mode === "deposit" ? "Credit my deposit" : "Pay my withdrawal"}
                  </motion.button>
                </li>
              )}
            </ol>
          )}
          {net && <p className="fineprint">Vault account <a href={`https://hashscan.io/${net.network}/account/${net.vault}`} target="_blank" rel="noreferrer">{net.vault}</a> on Hedera {net.network}.</p>}
        </aside>
      </div>
    </section>
  );
}
