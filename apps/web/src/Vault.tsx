import { motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { api, type NetworkInfo, type VaultNav } from "./api";
import { Num, press, Segmented, Shimmer, USD } from "./motion";
import { Empty, SkeletonRows, TokenIcon } from "./ui";
import { sendToken, WC_PROJECT_ID } from "./wallet";

export function Vault({ nav, net, account, onConnect, onChanged }: {
  nav: VaultNav | null;
  net: NetworkInfo | null;
  account: string | null;
  onConnect: () => void;
  onChanged: () => void;
}) {
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [amount, setAmount] = useState("100");
  const [busy, setBusy] = useState<string | null>(null);
  const [manualTx, setManualTx] = useState("");

  const n = Number(amount);
  const valid = Number.isFinite(n) && n > 0;
  const estShares = nav && valid && mode === "deposit" ? n / nav.navPerShare : null;
  const estUsd = nav && valid && mode === "withdraw" ? n * nav.navPerShare * 0.999 : null;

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
      const ins = mode === "deposit" ? await api.depositInstructions(account) : await api.withdrawInstructions(account);
      const decimals = mode === "deposit" ? 6 : 6;
      const units = BigInt(Math.floor(n * 10 ** decimals));
      setBusy("Approve in your wallet");
      const txId = await sendToken(ins.tokenId, ins.payTo, units, ins.memo);
      await confirm(txId);
    } catch (e) {
      toast.error(mode === "deposit" ? "Deposit not sent" : "Withdrawal not sent", { description: e instanceof Error ? e.message : String(e) });
      setBusy(null);
    }
  }

  return (
    <section className="page">
      <div className="page-head">
        <div>
          <h1>Vault</h1>
          <p className="muted">Deposit test dollars and own a share of the dealer's book. You earn the spread it captures and carry its inventory risk.</p>
        </div>
      </div>

      <div className="vault-grid">
        <div className="card">
          <div className="ledger-hero tight">
            <div>
              <p className="muted small">Value per share</p>
              <p className="ledger-figure">{nav ? <Num value={nav.navPerShare} format={{ minimumFractionDigits: 4, maximumFractionDigits: 4 }} suffix=" cbUSD" /> : "…"}</p>
            </div>
            <dl className="ledger-lines">
              <div><dt>Book value</dt><dd>{nav ? <Num value={nav.bookValueUsd} format={USD} /> : "…"}</dd></div>
              <div><dt>Shares</dt><dd>{nav ? <Num value={nav.sharesOutstanding} format={{ maximumFractionDigits: 0 }} /> : "…"}</dd></div>
              <div><dt>Cash</dt><dd>{nav ? <Num value={nav.cashUsd} format={USD} /> : "…"}</dd></div>
            </dl>
          </div>
          <h2 className="sub-h">What the vault holds</h2>
          {nav ? (
            <table className="table compact">
              <thead><tr><th scope="col">Asset</th><th scope="col" className="r">Tokens</th><th scope="col" className="r">Fair value</th><th scope="col" className="r">Value</th></tr></thead>
              <tbody>
                <tr><td><span className="pair"><span className="usd-mark">$</span><b>cbUSD</b></span></td><td className="r num">{nav.cashUsd.toFixed(2)}</td><td className="r num">$1.00</td><td className="r num">${nav.cashUsd.toFixed(2)}</td></tr>
                {nav.positions.map((p) => (
                  <tr key={p.symbol}>
                    <td><span className="pair"><TokenIcon symbol={p.symbol} size={22} mock /><b>m{p.symbol}</b></span></td>
                    <td className="r num">{p.tokens.toFixed(4)}</td>
                    <td className="r num">${p.fairValue.toFixed(2)}</td>
                    <td className="r num">${p.valueUsd.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <SkeletonRows rows={5} />
          )}
        </div>

        <div className="trade-card vault-card">
          <header className="trade-head">
            <Segmented label="Vault action" value={mode} onChange={setMode} options={[{ value: "deposit", label: "Deposit" }, { value: "withdraw", label: "Withdraw" }]} />
          </header>
          <div className="panel">
            <p className="panel-label">{mode === "deposit" ? "You deposit" : "You redeem"}</p>
            <div className="panel-row">
              <input className="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} aria-label={mode === "deposit" ? "Deposit amount in cbUSD" : "Shares to redeem"} />
              <span className="token-chip static">{mode === "deposit" ? <><span className="usd-mark">$</span>cbUSD</> : <>cbLP</>}</span>
            </div>
            <p className="panel-foot"><span>{mode === "deposit" ? "Minimum 10 cbUSD" : "10 bps exit fee stays in the vault"}</span></p>
          </div>
          <dl className="details">
            <div><dt>{mode === "deposit" ? "You get about" : "You get about"}</dt><dd className="num">{mode === "deposit" ? (estShares != null ? `${estShares.toFixed(4)} cbLP` : "—") : estUsd != null ? `${estUsd.toFixed(2)} cbUSD` : "—"}</dd></div>
            <div><dt>Price per share</dt><dd className="num">{nav ? nav.navPerShare.toFixed(4) : "—"}</dd></div>
          </dl>
          {account ? (
            <motion.button className="btn-primary" disabled={!valid || busy !== null} onClick={go} {...press}>
              {busy ? <Shimmer>{busy}</Shimmer> : mode === "deposit" ? "Deposit" : "Withdraw"}
            </motion.button>
          ) : WC_PROJECT_ID ? (
            <motion.button className="btn-primary" onClick={onConnect} {...press}>Connect wallet</motion.button>
          ) : (
            <div className="manual">
              <p className="hint">No wallet connection here. Send {mode === "deposit" ? "cbUSD" : "cbLP"} to <code>{net?.vault ?? "…"}</code> from HashPack with a memo from the desk, then paste the transaction id.</p>
              <input className="field" placeholder="0.0.12345@1765000000.123456789" value={manualTx} onChange={(e) => setManualTx(e.target.value)} />
              <motion.button className="btn-primary" disabled={!manualTx.trim() || busy !== null} onClick={() => void confirm(manualTx.trim())} {...press}>
                {busy ? <Shimmer>{busy}</Shimmer> : "Confirm transaction"}
              </motion.button>
            </div>
          )}
          {!nav && <Empty>Loading the vault…</Empty>}
        </div>
      </div>
    </section>
  );
}
