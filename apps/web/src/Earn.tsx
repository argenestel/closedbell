import { motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { api, type VaultEarnings, type VaultNav } from "./api";
import { TimeChart } from "./charts";
import { approve, ensureChain, isUserRejection, walletApi } from "./evm";
import { localDateTime } from "./format";
import { Num, press, Segmented, Shimmer, USD } from "./motion";
import { Empty } from "./ui";
import { useLive } from "./useLive";
import type { Wallet } from "./WalletButton";

const pct = (x: number | null | undefined, dp = 1) => (x == null || !Number.isFinite(x) ? "—" : `${(x * 100).toFixed(dp)}%`);
const money = (x: number, dp = 2) => x.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: dp, maximumFractionDigits: dp });

// Daily volume slider runs on a log scale from $100 to $250,000.
const V_MIN = Math.log10(100);
const V_MAX = Math.log10(250_000);
const toVolume = (s: number) => Math.round(10 ** (V_MIN + (V_MAX - V_MIN) * s) / 10) * 10;
const toSlider = (v: number) => Math.min(1, Math.max(0, (Math.log10(Math.max(100, v)) - V_MIN) / (V_MAX - V_MIN)));

/**
 * Fee yield at a given daily volume: the income actually earned so far, scaled by volume relative to
 * today's pace, less the desk's running costs (which don't scale), over the vault including the deposit.
 * At today's pace this is exactly the headline fee yield.
 */
function feeYield(e: VaultEarnings, volumePerDay: number, extraUsd: number) {
  const perYear = 365 / Math.max(e.days, 1 / 24);
  const income = (e.fees.spreadUsd + e.fees.serviceUsd) * perYear;
  const costs = e.fees.costsUsd * perYear;
  const scale = e.volume.perDayUsd > 0 ? volumePerDay / e.volume.perDayUsd : 0;
  return (income * scale - costs) / (e.bookValueUsd + extraUsd);
}

function Estimate({ e, deposit }: { e: VaultEarnings; deposit: number }) {
  const [volume, setVolume] = useState(() => Math.max(100, e.volume.perDayUsd));
  const slider = toSlider(volume);
  const apr = feeYield(e, volume, deposit);
  const yearly = deposit * apr;
  return (
    <section className="section estimate" aria-labelledby="estimate-h">
      <div className="section-head"><h2 id="estimate-h">What {money(deposit, 0)} could earn</h2></div>
      <div className="estimate-out">
        <div><span className="estimate-big num">{money(yearly / 12)}</span><span className="muted small">a month</span></div>
        <div><span className="estimate-big num">{money(yearly)}</span><span className="muted small">a year</span></div>
        <div><span className={`estimate-big num ${apr >= 0 ? "up" : "down"}`}>{pct(apr)}</span><span className="muted small">fee yield</span></div>
      </div>
      <label className="estimate-slider">
        <span className="estimate-slider-head">
          <span>If the desk trades <b className="num">{money(volume, 0)}</b> a day</span>
          <button className="link small" onClick={() => setVolume(Math.max(100, e.volume.perDayUsd))}>Today's pace: {money(e.volume.perDayUsd, 0)}</button>
        </span>
        <input type="range" min={0} max={1} step={0.001} value={slider} onChange={(ev) => setVolume(toVolume(Number(ev.target.value)))} aria-label="Daily trading volume" style={{ ["--fill" as string]: `${slider * 100}%` }} />
        <span className="estimate-ticks muted small num" aria-hidden="true"><span>$100</span><span>$2.5k</span><span>$250k</span></span>
      </label>
      <p className="muted small">
        Scaled from what the vault has actually earned ({e.volume.avgSpreadBps != null ? `${(e.volume.avgSpreadBps / 100).toFixed(2)}%` : "—"} average spread per trade), after running costs.
        {e.exposure.stockShare != null && ` ${pct(e.exposure.stockShare, 0)} of the vault is held in stocks, so the share price also moves with them.`}
      </p>
    </section>
  );
}

function Allocation({ nav }: { nav: VaultNav }) {
  const book = nav.bookValueUsd || 1;
  const items = [{ k: "Cash", v: nav.cashUsd }, ...nav.positions.map((p) => ({ k: `m${p.symbol}`, v: p.valueUsd }))].filter((i) => i.v > 0);
  return (
    <section className="section" aria-labelledby="alloc-h">
      <div className="section-head"><h2 id="alloc-h">What the vault holds</h2><span className="muted small num">{money(nav.bookValueUsd)}</span></div>
      <div className="alloc-bar" role="img" aria-label={items.map((i) => `${i.k} ${((i.v / book) * 100).toFixed(0)}%`).join(", ")}>
        {items.map((i, n) => <span key={i.k} className={n === 0 ? "is-cash" : undefined} style={{ flexGrow: i.v }} title={`${i.k} ${money(i.v)}`} />)}
      </div>
      <ul className="alloc-legend">
        {items.map((i, n) => (
          <li key={i.k}><i className={n === 0 ? "is-cash" : undefined} aria-hidden="true" />{i.k}<span className="num muted">{((i.v / book) * 100).toFixed(1)}%</span></li>
        ))}
      </ul>
    </section>
  );
}

export function Earn({ nav, navError, wallet, network, onChanged }: {
  nav: VaultNav | null;
  navError?: string | null;
  wallet: Wallet;
  network: string;
  onChanged: () => void;
}) {
  const earnings = useLive(api.earnings, 60_000);
  const e = earnings.data;
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [amount, setAmount] = useState("1000");
  const [busy, setBusy] = useState<null | "estimating" | "wallet" | "confirming" | "settling">(null);
  useEffect(() => setAmount(mode === "deposit" ? "1000" : ""), [mode]);

  const b = wallet.me?.balances ?? null;
  const n = Number(amount);
  const valid = Number.isFinite(n) && n > 0 && (mode === "withdraw" || n >= (e?.minDepositUsd ?? 10));
  const navPs = nav?.navPerShare ?? e?.navPerShare ?? null;
  const myShares = b?.lpShares ?? 0;
  const myValue = navPs ? myShares * navPs : 0;
  const deposit = mode === "deposit" && valid ? n : 1000;
  // The chart starts where the records start: a launch point days before the first ledger entry would draw a line through time with no data.
  const history = useMemo(() => {
    const pts = (e?.history ?? []).map((p) => ({ t: Date.parse(p.at), p: p.navPerShare }));
    return pts.length > 2 && pts[1]!.t - pts[0]!.t > 24 * 3_600_000 ? pts.slice(1) : pts;
  }, [e]);

  async function submit() {
    const cfg = wallet.cfg;
    if (!wallet.token || !wallet.address || !cfg || !valid) return;
    try {
      const p = await wallet.getProvider();
      await ensureChain(p, cfg);
      const token = mode === "deposit" ? cfg.tokens.usd : cfg.tokens.lp;
      const units = Math.floor(n * 10 ** token.decimals);
      await approve(p, wallet.address, token.evm, cfg.vaultEvm, BigInt(units), setBusy);
      setBusy("settling");
      const r = mode === "deposit" ? await walletApi.deposit(wallet.token, units) : await walletApi.withdraw(wallet.token, units);
      if (!r.ok) throw new Error(r.reason ?? "Not settled.");
      toast.success(mode === "deposit" ? `Deposited ${money(n)}` : `Withdrew ${money(r.usd ?? 0)}`, {
        description: mode === "deposit" ? `${r.shares?.toFixed(4)} shares at ${money(r.navPerShare ?? 0, 4)}.` : `${n.toFixed(4)} shares redeemed${r.feeUsd ? `, ${money(r.feeUsd)} exit fee` : ""}.`,
        action: r.hashscan ? { label: "HashScan", onClick: () => window.open(r.hashscan, "_blank", "noopener") } : undefined,
      });
      setAmount("");
      onChanged();
      void earnings.refresh();
    } catch (err) {
      if (!isUserRejection(err)) toast.error(mode === "deposit" ? "Deposit not completed" : "Withdrawal not completed", { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
      void wallet.refresh(true);
    }
  }

  const avail = mode === "deposit" ? b?.usd ?? 0 : myShares;
  let cta: { label: string; onClick?: () => void; disabled: boolean };
  if (busy === "estimating" || busy === "wallet") cta = { label: "Approve in your wallet", disabled: true };
  else if (busy === "confirming") cta = { label: "Confirming approval", disabled: true };
  else if (busy === "settling") cta = { label: mode === "deposit" ? "Issuing your shares" : "Paying out", disabled: true };
  else if (!wallet.address) cta = { label: wallet.connecting ? "Check your wallet…" : "Connect wallet", onClick: () => void wallet.connect(), disabled: wallet.connecting };
  else if (wallet.needsFunds) cta = { label: wallet.funding ? "Sending test funds…" : `Get ${wallet.cfg?.fund?.usd.toLocaleString("en-US") ?? "1,000"} test cbUSD to start`, onClick: () => void wallet.fund(), disabled: wallet.funding };
  else if (!valid) cta = { label: mode === "deposit" ? `Minimum ${e?.minDepositUsd ?? 10} cbUSD` : "Enter shares to withdraw", disabled: true };
  else if (b && n > avail + 1e-9) cta = { label: mode === "deposit" ? "Not enough cbUSD" : "More than you hold", disabled: true };
  else cta = { label: mode === "deposit" ? `Deposit ${money(n, 0)}` : `Withdraw ${n.toLocaleString("en-US", { maximumFractionDigits: 4 })} shares`, onClick: () => void submit(), disabled: false };

  return (
    <section className="page">
      <div className="vault-grid">
        <div>
          <header className="earn-head">
            <h1>Earn</h1>
            <p className="muted">The vault takes the other side of every trade and keeps the spread. Deposit cbUSD for a share of it.</p>
          </header>

          <dl className="earn-stats">
            <div>
              <dt>Fee yield</dt>
              <dd className={e?.fees.apr != null ? (e.fees.apr >= 0 ? "up" : "down") : ""}>{e ? pct(e.fees.apr) : "—"}</dd>
              <dd className="earn-sub">a year, since launch</dd>
            </div>
            <div>
              <dt>Share price</dt>
              <dd>{navPs ? <Num value={navPs} format={{ style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 }} /> : "—"}</dd>
              <dd className={`earn-sub ${e?.shareReturn.sinceLaunch != null ? (e.shareReturn.sinceLaunch >= 0 ? "up" : "down") : ""}`}>
                {e?.shareReturn.sinceLaunch != null ? `${e.shareReturn.sinceLaunch >= 0 ? "+" : ""}${pct(e.shareReturn.sinceLaunch, 2)} since launch` : "started at $1.00"}
              </dd>
            </div>
            <div>
              <dt>Vault size</dt>
              <dd>{nav ? <Num value={nav.bookValueUsd} format={{ ...USD, maximumFractionDigits: 0 }} /> : "—"}</dd>
              <dd className="earn-sub">{e ? `${e.volume.trades} trades, ${money(e.volume.usd, 0)}` : " "}</dd>
            </div>
          </dl>

          <section className="section" aria-labelledby="price-h">
            <div className="section-head"><h2 id="price-h">Share price</h2>{history[0] && <span className="muted small">Since {localDateTime(new Date(history[0].t).toISOString())}</span>}</div>
            {history.length >= 2 ? (
              <TimeChart
                points={history}
                height={180}
                maxSessions={99}
                gapMs={6 * 3_600_000}
                gapLabel="no data"
                reference={{ value: 1, label: "$1.00 start" }}
                format={(v) => `$${v.toFixed(4)}`}
                timeLabel={(t) => localDateTime(new Date(t).toISOString())}
                tickLabel={(t) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                label="Vault share price over time"
              />
            ) : earnings.error ? <Empty>Share price history isn't available right now.</Empty> : <div className="chart-placeholder" aria-busy="true" />}
          </section>

          {e && <Estimate key={Math.round(e.volume.perDayUsd)} e={e} deposit={deposit} />}
          {nav ? <Allocation nav={nav} /> : navError ? <Empty>The vault's holdings can't be read right now.</Empty> : null}
        </div>

        <aside className="ticket" aria-label="Deposit or withdraw">
          {wallet.address && myShares > 0 && (
            <div className="position">
              <p className="leg-label">Your position</p>
              <p className="position-value num"><Num value={myValue} format={USD} /></p>
              <p className="muted small num">{myShares.toFixed(4)} shares{nav ? `, ${((myShares / nav.sharesOutstanding) * 100).toFixed(2)}% of the vault` : ""}</p>
            </div>
          )}
          <header className="ticket-head">
            <Segmented label="Vault action" value={mode} onChange={setMode} options={[{ value: "deposit", label: "Deposit" }, { value: "withdraw", label: "Withdraw" }]} />
          </header>
          <div className="leg">
            <label className="leg-label" htmlFor="vault-amount">{mode === "deposit" ? "You deposit" : "You redeem"}</label>
            <div className="leg-row">
              {mode === "deposit" && <span className="amount-prefix" aria-hidden="true">$</span>}
              <input id="vault-amount" className="amount" inputMode="decimal" placeholder="0" value={amount} onChange={(ev) => setAmount(ev.target.value.replace(/[^\d.]/g, ""))} />
              <span className="token-chip static">{mode === "deposit" ? "cbUSD" : "shares"}</span>
            </div>
            {wallet.address && b && (
              <p className="balance small">
                <span className="muted">Available</span>
                <span className="balance-val">
                  <span className="num">{mode === "deposit" ? `${b.usd.toLocaleString("en-US", { maximumFractionDigits: 2 })} cbUSD` : `${myShares.toFixed(4)} shares`}</span>
                  <button className="link" disabled={avail <= 0} onClick={() => setAmount(String(Math.floor(avail * (mode === "deposit" ? 100 : 1e6)) / (mode === "deposit" ? 100 : 1e6)))}>Max</button>
                </span>
              </p>
            )}
          </div>
          <dl className="details">
            <div>
              <dt>{mode === "deposit" ? "You get" : "You receive"}</dt>
              <dd className="num">{!valid || !navPs ? "—" : mode === "deposit" ? `${(n / navPs).toFixed(4)} shares` : `about ${money(n * navPs * (1 - (e?.exitFeeBps ?? 10) / 10_000))}`}</dd>
            </div>
            <div><dt>Share price</dt><dd className="num">{navPs ? money(navPs, 4) : "—"}</dd></div>
            {mode === "withdraw" && <div><dt>Exit fee</dt><dd className="num">{((e?.exitFeeBps ?? 10) / 100).toFixed(2)}%, stays in the vault</dd></div>}
          </dl>
          <motion.button className="btn-primary" disabled={cta.disabled} onClick={cta.onClick} {...press}>
            {busy ? <Shimmer>{cta.label}</Shimmer> : cta.label}
          </motion.button>
          {mode === "withdraw" && <p className="fineprint">Paid in cbUSD; if cash runs short, the rest comes as stock tokens at fair value.</p>}
          {nav && <p className="fineprint">Vault <a href={`https://hashscan.io/${network}/account/${wallet.cfg?.vault ?? ""}`} target="_blank" rel="noreferrer">{wallet.cfg?.vault}</a> on Hedera {network}.</p>}
        </aside>
      </div>
    </section>
  );
}
