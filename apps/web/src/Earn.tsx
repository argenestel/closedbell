import { AnimatePresence, motion } from "motion/react";
import { Check, Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { CELLAR_SCENE, PaintedBand, SceneCard, VAULT_SCENE } from "./scene";
import { api, type VaultEarnings, type VaultNav } from "./api";
import { LineChart } from "./chart";
import { ensureChain, isUserRejection, signPermit, walletApi, type Settled } from "./evm";
import { addressLink } from "./fills";
import { localDateTime } from "./format";
import { Change, Empty, ExtLink, MoveButton, moveStyle, Num, Row, RowsSkeleton, Section, SPRING, Stats, TextTabs } from "./kit";
import { useLive } from "./useLive";
import { linkProps } from "./route";
import { Chips, EarnSteps, Split } from "./viz";
import type { Wallet } from "./WalletButton";

const pct = (x: number | null | undefined, dp = 1) => (x == null || !Number.isFinite(x) ? "—" : `${(x * 100).toFixed(dp)}%`);
const money = (x: number, dp = 2) => x.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: dp, maximumFractionDigits: dp });

/** Fee yield at a daily volume: income earned so far scaled by volume, less running costs, over the vault plus the deposit. */
function feeYield(e: VaultEarnings, volumePerDay: number, extraUsd: number) {
  const perYear = 365 / Math.max(e.days, 1 / 24);
  const income = (e.fees.spreadUsd + e.fees.serviceUsd) * perYear;
  const costs = e.fees.costsUsd * perYear;
  const scale = e.volume.perDayUsd > 0 ? volumePerDay / e.volume.perDayUsd : 0;
  return (income * scale - costs) / (e.bookValueUsd + extraUsd);
}

/** Kept from traders, plus signals, less running costs, over the vault: the yield as a sum you can check. */
function YieldSum({ e }: { e: VaultEarnings }) {
  const parts: { k: string; v: string; c?: string; op?: string }[] = [
    { k: "kept from traders", v: money(e.fees.spreadUsd), c: "text-up" },
    { k: "agents paid", v: money(e.fees.serviceUsd), c: "text-up", op: "+" },
    { k: "running costs", v: money(e.fees.costsUsd), c: "text-down", op: "−" },
    { k: `in ${e.days.toFixed(1)} days`, v: money(e.fees.netUsd), op: "=" },
  ];
  return (
    <div>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        {parts.map((p) => (
          <div key={p.k} className="flex items-end gap-4">
            {p.op && <span className="pb-5 text-2xl font-bold text-muted-foreground">{p.op}</span>}
            <div><p className={cn("text-[26px] leading-none font-bold tabular-nums", p.c)}>{p.v}</p><p className="mt-1.5 text-sm text-muted-foreground">{p.k}</p></div>
          </div>
        ))}
      </div>
      <p className="mt-5 text-[15px] text-muted-foreground">On a {money(e.bookValueUsd, 0)} vault, that pace is <b className="text-foreground">{pct(e.fees.apr)} a year</b>.</p>
    </div>
  );
}

type Step = "edit" | "review" | "working" | "done";

export function Earn({ nav, navError, wallet, network, onChanged }: { nav: VaultNav | null; navError?: string | null; wallet: Wallet; network: string; onChanged: () => void }) {
  const earnings = useLive(api.earnings, 60_000);
  const e = earnings.data;
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [amount, setAmount] = useState("1000");
  const [pick, setPick] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("edit");
  const [stage, setStage] = useState<null | "estimating" | "wallet" | "confirming" | "settling">(null);
  const [result, setResult] = useState<Settled | null>(null);
  useEffect(() => { setAmount(mode === "deposit" ? "1000" : ""); setPick(null); setStep("edit"); }, [mode]);

  const b = wallet.me?.balances ?? null;
  const n = Number(amount);
  const valid = Number.isFinite(n) && n > 0 && (mode === "withdraw" || n >= (e?.minDepositUsd ?? 10));
  const navPs = nav?.navPerShare ?? e?.navPerShare ?? null;
  const myShares = b?.lpShares ?? 0;
  const myValue = navPs ? myShares * navPs : 0;
  const deposit = mode === "deposit" && valid ? n : 1000;
  const history = useMemo(() => {
    const pts = (e?.history ?? []).map((p) => ({ t: Date.parse(p.at), p: p.navPerShare }));
    return pts.length > 2 && pts[1]!.t - pts[0]!.t > 24 * 3_600_000 ? pts.slice(1) : pts;
  }, [e]);
  const ret = e?.shareReturn.sinceLaunch;
  const avail = mode === "deposit" ? b?.usd ?? 0 : myShares;
  const exitFee = (e?.exitFeeBps ?? 10) / 10_000;
  // Every token a buyer holds is something the vault owes at the stock's price.
  const owedUsd = nav ? -nav.positions.reduce((s, p) => s + Math.min(0, p.valueUsd), 0) : 0;
  const monthly = e && valid && mode === "deposit" ? (n * feeYield(e, e.volume.perDayUsd, n)) / 12 : null;

  const amountChips = mode === "deposit"
    ? [{ v: "100", l: "$100" }, { v: "500", l: "$500" }, { v: "1000", l: "$1,000" }, { v: "max", l: "Max" }]
    : [{ v: "0.25", l: "25%" }, { v: "0.5", l: "Half" }, { v: "0.75", l: "75%" }, { v: "1", l: "All" }];
  function choose(v: string) {
    setPick(v);
    if (mode === "deposit") setAmount(v === "max" ? String(Math.floor((b?.usd ?? 0) * 100) / 100) : v);
    else setAmount(String(Math.floor(myShares * Number(v) * 1e6) / 1e6));
  }

  async function submit() {
    const cfg = wallet.cfg;
    if (!wallet.token || !wallet.address || !cfg || !valid) return;
    setStep("working");
    try {
      const p = await wallet.getProvider();
      await ensureChain(p, cfg);
      const token = mode === "deposit" ? cfg.tokens.usd : cfg.tokens.lp;
      const units = Math.floor(n * 10 ** token.decimals);
      setStage("wallet");
      const permit = await signPermit(p, wallet.address, wallet.token, mode === "deposit" ? "usd" : "lp", BigInt(units));
      setStage("settling");
      const r = mode === "deposit" ? await walletApi.deposit(wallet.token, units, permit) : await walletApi.withdraw(wallet.token, units, permit);
      if (!r.ok) throw new Error(r.reason ?? "Not settled.");
      setResult(r);
      setStep("done");
      onChanged();
      void earnings.refresh();
    } catch (err) {
      setStep("review");
      if (!isUserRejection(err)) toast.error(mode === "deposit" ? "Deposit not completed" : "Withdrawal not completed", { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setStage(null);
      void wallet.refresh(true);
    }
  }

  let cta: { label: string; onClick?: () => void; disabled: boolean };
  if (!wallet.address) cta = { label: wallet.connecting ? "Check your wallet" : "Connect wallet", onClick: () => void wallet.connect(), disabled: wallet.connecting };
  else if (wallet.me?.deskAccount) cta = { label: "Switch wallet account", disabled: true };
  else if (wallet.needsFunds) cta = { label: wallet.funding ? "Sending test funds" : `Get ${wallet.cfg?.fund?.usd.toLocaleString("en-US") ?? "1,000"} test cbUSD`, onClick: () => void wallet.fund(), disabled: wallet.funding };
  else if (!valid) cta = { label: mode === "deposit" ? `Minimum ${e?.minDepositUsd ?? 10} cbUSD` : "Choose how much to withdraw", disabled: true };
  else if (b && n > avail + 1e-9) cta = { label: mode === "deposit" ? "Not enough cbUSD" : "More than you hold", disabled: true };
  else cta = { label: "Review", onClick: () => setStep("review"), disabled: false };

  return (
    <div style={moveStyle(ret == null ? null : ret >= 0 || (e?.fees.apr ?? 0) >= 0)} className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-16">
      <div className="min-w-0">
        <SceneCard scene={VAULT_SCENE} className="h-[300px] sm:h-[340px]">
          <p className="glass rise ml-auto w-fit max-w-full rounded-[14px] px-3 py-1.5 text-[13px] font-medium">Every trade's spread goes into the vault</p>
          <div className="rise ml-auto text-right" style={{ ["--i" as string]: 1 }}>
            <p className="hero-title text-[15px] font-medium text-white/85">Vault fee yield</p>
            <h1 className="hero-title mt-1 text-[48px] leading-none font-medium tracking-[-0.02em] text-white sm:text-[56px]">{e ? pct(e.fees.apr) : "—"} <span className="text-xl text-white/80">a year</span></h1>
            <div className="glass rise mt-3 inline-flex items-center gap-3 rounded-full px-3.5 py-1 text-sm" style={{ ["--i" as string]: 2 }}>
              <span>Share price <b className="tabular-nums">{navPs ? `$${navPs.toFixed(4)}` : "—"}</b></span>
              <Change pct={ret != null ? ret * 100 : null} label="since $1.00" />
            </div>
          </div>
        </SceneCard>

        <div className="rise mt-8 rounded-[22px] border bg-card p-5 shadow-[0_14px_40px_-18px_rgb(20_24_48/0.3)]" style={{ ["--i" as string]: 3 }}>
          {history.length >= 2 ? <LineChart points={history} height={220} reference={1} held={false} gapMs={6 * 3_600_000} timeLabel={(t) => localDateTime(new Date(t).toISOString())} label="Vault share price over time" /> : earnings.error ? <Empty>Share price history is unavailable right now.</Empty> : <RowsSkeleton rows={6} />}
        </div>

        {wallet.address && myShares > 0 && (
          <Section title="Your deposit">
            <Stats items={[
              { k: "Worth", v: <Num value={myValue} /> },
              { k: "Shares", v: myShares.toFixed(4) },
              { k: "Your part of the vault", v: nav ? `${((myShares / nav.sharesOutstanding) * 100).toFixed(2)}%` : "—" },
            ]} />
          </Section>
        )}

        <Section title="How you earn">
          <EarnSteps spreadPct={e?.volume.avgSpreadBps != null ? e.volume.avgSpreadBps / 100 : null} deposit={deposit} vaultUsd={nav?.bookValueUsd ?? e?.bookValueUsd} navPerShare={navPs} />
        </Section>

        <Section title="Why the yield moves" right={e ? `${e.volume.trades} trades so far` : undefined}>
          {e ? <YieldSum e={e} /> : <RowsSkeleton />}
        </Section>

        <PaintedBand scene={CELLAR_SCENE}>The vault keeps cash and owes buyers their stock at today’s price, so its share price moves against the stocks they hold.</PaintedBand>

        <Section title="What the vault holds" right={nav ? money(nav.bookValueUsd, 0) : undefined}>
          {nav ? (
            <>
              <Split parts={[{ label: "Vault’s own", value: Math.max(0, nav.bookValueUsd), className: "bg-up" }, { label: "Owed to holders", value: owedUsd, className: "bg-night" }]} />
              <p className="mt-4 text-[15px] text-muted-foreground">The vault creates a stock token for every buyer and takes it back from every seller, so it never runs out. What buyers hold, it owes: when those stocks rise the share price dips, when they fall it gains. An agent sets how much of each stock the desk will sell. <a className="font-semibold whitespace-nowrap text-foreground hover:underline" {...linkProps("/activity")}>See each stock</a></p>
            </>
          ) : navError ? <Empty>Holdings are unavailable right now.</Empty> : <RowsSkeleton rows={5} />}
        </Section>
      </div>

      {step === "edit" && (
        <button onClick={() => document.getElementById("deposit")?.scrollIntoView({ behavior: "smooth", block: "start" })} className="fixed inset-x-4 bottom-[64px] z-30 h-12 rounded-full bg-move text-[15px] font-bold text-white shadow-lg lg:hidden dark:text-black">
          {mode === "deposit" ? "Deposit" : "Withdraw"}
        </button>
      )}
      <aside id="deposit" className="scroll-mt-20 lg:sticky lg:top-24 lg:self-start">
        <div className="rise rounded-[22px] border bg-card p-6 shadow-[0_14px_40px_-18px_rgb(20_24_48/0.3)]" style={{ ["--i" as string]: 1 }}>
          <AnimatePresence mode="wait" initial={false}>
            {step === "edit" && (
              <motion.div key="edit" initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={SPRING.panel}>
                <TextTabs className="border-b" label="Vault action" value={mode} onChange={setMode} options={[{ v: "deposit", l: "Deposit" }, { v: "withdraw", l: "Withdraw" }]} />
                <div className="flex items-center justify-between gap-4 pt-4 pb-3">
                  <label htmlFor="vault-amount" className="text-muted-foreground">{mode === "deposit" ? "Amount" : "Shares"}</label>
                  <div className="flex w-40 items-center rounded-lg bg-secondary px-3 py-2 focus-within:ring-2 focus-within:ring-move">
                    {mode === "deposit" && <span className="text-muted-foreground">$</span>}
                    <input id="vault-amount" inputMode="decimal" placeholder="0" value={amount} onChange={(ev) => { setPick(null); setAmount(ev.target.value.replace(/[^\d.]/g, "")); }} className="w-full min-w-0 bg-transparent text-right text-lg font-semibold tabular-nums outline-none" />
                  </div>
                </div>
                <Chips label={mode === "deposit" ? "Deposit amount" : "Part of your shares"} options={amountChips} active={pick} onPick={choose} />
                <div className="mt-3 border-t pt-2">
                  <Row k={mode === "deposit" ? "You get" : "You receive"} strong>{!valid || !navPs ? "—" : mode === "deposit" ? `${(n / navPs).toFixed(4)} shares` : money(n * navPs * (1 - exitFee))}</Row>
                  {monthly != null && <Row k="At today’s pace">≈ {money(monthly)} a month</Row>}
                </div>
                {wallet.me?.deskAccount && (
                  <p className="mt-3 rounded-xl bg-secondary px-3 py-2.5 text-sm" role="status">
                    This wallet is the desk’s own {wallet.me.deskAccount} account ({wallet.account}), so it can’t trade with itself. Switch to another account in your wallet.
                  </p>
                )}
                <MoveButton className="mt-5" disabled={cta.disabled} onClick={cta.onClick}>{cta.label}</MoveButton>
                {wallet.address && b && (
                  <p className="mt-4 text-center text-sm text-muted-foreground">
                    {mode === "deposit" ? <><b className="text-foreground tabular-nums">{money(b.usd)}</b> available</> : <><b className="text-foreground tabular-nums">{myShares.toFixed(4)}</b> shares, worth {money(myValue)}</>}
                  </p>
                )}
              </motion.div>
            )}
            {step === "review" && (
              <motion.div key="review" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 12 }} transition={SPRING.panel}>
                <p className="text-lg font-bold">Review</p>
                <div className="mt-3 border-t pt-2">
                  {mode === "deposit" ? (
                    <>
                      <Row k="You deposit">{money(n)}</Row>
                      <Row k="You get" strong>{navPs ? `${(n / navPs).toFixed(4)} shares` : "—"}</Row>
                    </>
                  ) : (
                    <>
                      <Row k="You withdraw">{n.toFixed(4)} shares</Row>
                      <Row k={`Exit fee, ${(exitFee * 100).toFixed(2)}%`}>{navPs ? money(n * navPs * exitFee) : "—"}</Row>
                      <Row k="You receive" strong>{navPs ? money(n * navPs * (1 - exitFee)) : "—"}</Row>
                    </>
                  )}
                </div>
                <p className="mt-3 text-sm text-muted-foreground">Sign for exactly this amount in your wallet; it settles in one transaction on Base, and the desk pays the gas.</p>
                <MoveButton className="mt-5" onClick={() => void submit()}>{mode === "deposit" ? "Deposit" : "Withdraw"}</MoveButton>
                <button className="mt-3 w-full text-sm font-semibold text-muted-foreground hover:text-foreground" onClick={() => setStep("edit")}>Edit</button>
              </motion.div>
            )}
            {step === "working" && (
              <motion.div key="working" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="py-6 text-center">
                <Loader2 className="mx-auto size-9 animate-spin text-move" />
                <p className="mt-4 text-lg font-bold">{stage === "settling" ? (mode === "deposit" ? "Issuing your shares" : "Paying out") : "Sign in your wallet"}</p>
              </motion.div>
            )}
            {step === "done" && (
              <motion.div key="done" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={SPRING.panel} className="py-4 text-center">
                <span className="mx-auto grid size-14 place-items-center rounded-full bg-move text-white dark:text-black"><Check className="size-7" strokeWidth={3} /></span>
                <p className="mt-4 text-lg font-bold">{mode === "deposit" ? `Deposited, ${result?.shares?.toFixed(4) ?? ""} shares` : `Withdrew ${money(result?.usd ?? 0)}`}</p>
                {result?.txUrl && <ExtLink href={result.txUrl} className="mt-3 text-sm">View on BaseScan</ExtLink>}
                <MoveButton className="mt-6" onClick={() => { setStep("edit"); setAmount(""); setPick(null); }}>Done</MoveButton>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {wallet.cfg && <p className="mt-4 text-center text-sm text-muted-foreground">Vault contract <ExtLink href={addressLink(network, wallet.cfg.vault)}>{wallet.cfg.vault}</ExtLink></p>}
      </aside>
    </div>
  );
}
