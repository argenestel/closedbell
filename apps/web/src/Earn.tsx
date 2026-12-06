import { AnimatePresence, motion } from "motion/react";
import { Check, Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { api, type VaultEarnings, type VaultNav } from "./api";
import { LineChart } from "./chart";
import { approve, ensureChain, isUserRejection, walletApi, type Settled } from "./evm";
import { localDateTime } from "./format";
import { Change, Empty, ExtLink, MoveButton, moveStyle, Num, Row, RowsSkeleton, Section, SPRING, Stats, TextTabs } from "./kit";
import { NAMES } from "./names";
import { useLive } from "./useLive";
import { Bars, Chips, EarnSteps, Split, TargetBar } from "./viz";
import type { Wallet } from "./WalletButton";
import { byDay, STANCE } from "./words";

const pct = (x: number | null | undefined, dp = 1) => (x == null || !Number.isFinite(x) ? "—" : `${(x * 100).toFixed(dp)}%`);
const money = (x: number, dp = 2) => x.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: dp, maximumFractionDigits: dp });

// Daily volume slider runs on a log scale from $100 to $250,000.
const V_MIN = Math.log10(100);
const V_MAX = Math.log10(250_000);
const toVolume = (s: number) => Math.round(10 ** (V_MIN + (V_MAX - V_MIN) * s) / 10) * 10;
const toSlider = (v: number) => Math.min(1, Math.max(0, (Math.log10(Math.max(100, v)) - V_MIN) / (V_MAX - V_MIN)));

/** Fee yield at a daily volume: income earned so far scaled by volume, less running costs, over the vault plus the deposit. */
function feeYield(e: VaultEarnings, volumePerDay: number, extraUsd: number) {
  const perYear = 365 / Math.max(e.days, 1 / 24);
  const income = (e.fees.spreadUsd + e.fees.serviceUsd) * perYear;
  const costs = e.fees.costsUsd * perYear;
  const scale = e.volume.perDayUsd > 0 ? volumePerDay / e.volume.perDayUsd : 0;
  return (income * scale - costs) / (e.bookValueUsd + extraUsd);
}

function Estimate({ e, deposit }: { e: VaultEarnings; deposit: number }) {
  const [volume, setVolume] = useState(() => Math.max(100, e.volume.perDayUsd));
  const apr = feeYield(e, volume, deposit);
  const yearly = deposit * apr;
  return (
    <div>
      <p className={cn("text-[40px] leading-tight font-bold tracking-tight", yearly >= 0 ? "text-up" : "text-down")}><Num value={yearly / 12} /> <span className="text-xl font-semibold text-muted-foreground">a month</span></p>
      <p className="text-[15px] text-muted-foreground">if traders do <b className="text-foreground tabular-nums">{money(volume, 0)}</b> a day ({pct(apr)} a year)</p>
      <input type="range" className="range mt-6" min={0} max={1} step={0.001} value={toSlider(volume)} onChange={(ev) => setVolume(toVolume(Number(ev.target.value)))} style={{ ["--fill" as string]: `${toSlider(volume) * 100}%` }} aria-label="Daily trading volume" />
      <div className="mt-2 flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>$100 a day</span>
        <button className="font-semibold hover:text-foreground" onClick={() => setVolume(Math.max(100, e.volume.perDayUsd))}>Today’s pace, {money(e.volume.perDayUsd, 0)}</button>
        <span>$250k a day</span>
      </div>
    </div>
  );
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
  const pnl = useLive(api.pnl, 60_000).data;
  const dealer = useLive(api.dealer, 30_000).data;
  const agent = useLive(api.agent, 60_000).data;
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
  const days = useMemo(() => byDay(pnl?.fills ?? [], e?.since), [pnl, e?.since]);
  const ret = e?.shareReturn.sinceLaunch;
  const avail = mode === "deposit" ? b?.usd ?? 0 : myShares;
  const exitFee = (e?.exitFeeBps ?? 10) / 10_000;
  const stockUsd = nav ? nav.positions.reduce((s, p) => s + p.valueUsd, 0) : 0;
  const holdings = (dealer?.symbols ?? []).map((r) => ({ ...r, stance: agent?.stances.find((x) => x.symbol === r.symbol)?.stance ?? "normal" }));
  const holdMax = Math.max(1, ...holdings.map((r) => Math.max(r.inventoryValueUsd, r.targetUsd ?? 0)));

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
      await approve(p, wallet.address, token.evm, cfg.vaultEvm, BigInt(units), setStage);
      setStage("settling");
      const r = mode === "deposit" ? await walletApi.deposit(wallet.token, units) : await walletApi.withdraw(wallet.token, units);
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
        <p className="text-sm font-semibold text-muted-foreground">Vault fee yield</p>
        <h1 className={cn("mt-1 text-[44px] leading-none font-bold tracking-tight", (e?.fees.apr ?? 0) < 0 && "text-down")}>{e ? pct(e.fees.apr) : "—"} <span className="text-xl font-semibold text-muted-foreground">a year</span></h1>
        <p className="mt-2 text-[15px] font-semibold">Share price <span className="tabular-nums">{navPs ? `$${navPs.toFixed(4)}` : "—"}</span></p>
        <Change pct={ret != null ? ret * 100 : null} label="since launch at $1.00" />

        <div className="mt-8">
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
          {days.length > 0 && (
            <div className="mt-8">
              <Bars data={days.map((d) => ({ key: d.key, label: d.label, value: d.kept, tip: <>kept on {d.label}, from {d.trades} trade{d.trades === 1 ? "" : "s"}</> }))} height={120} format={(v) => money(v)} label="Spread the vault kept each day" totalTip={`kept from traders in ${days.length} days; point at a day for its share`} />
              <p className="mt-4 text-[15px] text-muted-foreground">Each trade adds to the yield. Days without trades, and running costs every hour, pull it down.</p>
            </div>
          )}
        </Section>

        <Section title="What the vault holds" right={nav ? money(nav.bookValueUsd, 0) : undefined}>
          {nav ? (
            <>
              <Split parts={[{ label: "Cash", value: nav.cashUsd, className: "bg-up" }, { label: "Stock", value: stockUsd, className: "bg-night" }]} />
              <p className="mt-4 text-[15px] text-muted-foreground">Cash pays anyone who sells to the vault. Stock is sold to buyers. The vault aims for about half in stock, and the AI cuts that before weekends and risky opens.</p>
              {holdings.length > 0 && (
                <ul className="mt-5 divide-y">
                  {holdings.map((r) => (
                    <li key={r.symbol} className="grid grid-cols-[5.5rem_minmax(0,1fr)_6.5rem] items-center gap-4 py-3 sm:grid-cols-[9rem_minmax(0,1fr)_7rem]">
                      <span><span className="block font-semibold">m{r.symbol}</span><span className="block truncate text-xs text-muted-foreground">{NAMES[r.symbol]}</span></span>
                      <TargetBar value={r.inventoryValueUsd} target={r.targetUsd ?? 0} max={holdMax} />
                      <span className="text-right"><span className="block font-semibold tabular-nums">{money(r.inventoryValueUsd, 0)}</span><span className={cn("block text-xs font-semibold", STANCE[r.stance].c)}>{STANCE[r.stance].label}</span></span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 flex flex-wrap gap-6 text-xs text-muted-foreground">
                <span className="flex items-center gap-2"><span className="h-2 w-5 rounded-full bg-night" />Held now</span>
                <span className="flex items-center gap-2"><span className="h-3 w-0.5 rounded-full bg-foreground" />Target</span>
              </p>
            </>
          ) : navError ? <Empty>Holdings are unavailable right now.</Empty> : <RowsSkeleton rows={5} />}
        </Section>

        <Section title={`What ${money(deposit, 0)} could earn`}>{e ? <Estimate key={Math.round(e.volume.perDayUsd)} e={e} deposit={deposit} /> : <RowsSkeleton />}</Section>
        <p className="mt-4 text-sm text-muted-foreground">The share price also moves with the stock the vault holds, up or down. Withdraw any time; a {(exitFee * 100).toFixed(2)}% exit fee stays in the vault.</p>
      </div>

      {step === "edit" && (
        <button onClick={() => document.getElementById("deposit")?.scrollIntoView({ behavior: "smooth", block: "start" })} className="fixed inset-x-4 bottom-[64px] z-30 h-12 rounded-full bg-move text-[15px] font-bold text-white shadow-lg lg:hidden dark:text-black">
          {mode === "deposit" ? "Deposit" : "Withdraw"}
        </button>
      )}
      <aside id="deposit" className="scroll-mt-20 lg:sticky lg:top-24 lg:self-start">
        <div className="rounded-2xl border p-6 shadow-[0_8px_30px_rgb(0_0_0/0.06)]">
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
                <p className="mt-3 text-sm text-muted-foreground">Approve exactly this amount in your wallet; it settles in one Hedera transaction.</p>
                <MoveButton className="mt-5" onClick={() => void submit()}>{mode === "deposit" ? "Deposit" : "Withdraw"}</MoveButton>
                <button className="mt-3 w-full text-sm font-semibold text-muted-foreground hover:text-foreground" onClick={() => setStep("edit")}>Edit</button>
              </motion.div>
            )}
            {step === "working" && (
              <motion.div key="working" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="py-6 text-center">
                <Loader2 className="mx-auto size-9 animate-spin text-move" />
                <p className="mt-4 text-lg font-bold">{stage === "settling" ? (mode === "deposit" ? "Issuing your shares" : "Paying out") : stage === "confirming" ? "Confirming approval" : "Approve in your wallet"}</p>
              </motion.div>
            )}
            {step === "done" && (
              <motion.div key="done" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={SPRING.panel} className="py-4 text-center">
                <span className="mx-auto grid size-14 place-items-center rounded-full bg-move text-white dark:text-black"><Check className="size-7" strokeWidth={3} /></span>
                <p className="mt-4 text-lg font-bold">{mode === "deposit" ? `Deposited, ${result?.shares?.toFixed(4) ?? ""} shares` : `Withdrew ${money(result?.usd ?? 0)}`}</p>
                {result?.hashscan && <ExtLink href={result.hashscan} className="mt-3 text-sm">View on HashScan</ExtLink>}
                <MoveButton className="mt-6" onClick={() => { setStep("edit"); setAmount(""); setPick(null); }}>Done</MoveButton>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {wallet.cfg && <p className="mt-4 text-center text-sm text-muted-foreground">Vault account <ExtLink href={`https://hashscan.io/${network}/account/${wallet.cfg.vault}`}>{wallet.cfg.vault}</ExtLink></p>}
      </aside>
    </div>
  );
}
