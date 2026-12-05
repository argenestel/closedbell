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
import type { Wallet } from "./WalletButton";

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
      <p className="text-[15px] text-muted-foreground">If traders do <b className="text-foreground tabular-nums">{money(volume, 0)}</b> a day with the desk, {money(deposit, 0)} in the vault earns about</p>
      <p className={cn("mt-1 text-[40px] leading-tight font-bold tracking-tight", yearly >= 0 ? "text-up" : "text-down")}><Num value={yearly / 12} /> <span className="text-xl font-semibold text-muted-foreground">a month</span></p>
      <p className="text-[15px] text-muted-foreground"><b className="text-foreground tabular-nums">{money(yearly)}</b> a year, a {pct(apr)} yield</p>
      <input type="range" className="range mt-6" min={0} max={1} step={0.001} value={toSlider(volume)} onChange={(ev) => setVolume(toVolume(Number(ev.target.value)))} style={{ ["--fill" as string]: `${toSlider(volume) * 100}%` }} aria-label="Daily trading volume" />
      <div className="mt-2 flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>$100 a day</span>
        <button className="font-semibold hover:text-foreground" onClick={() => setVolume(Math.max(100, e.volume.perDayUsd))}>Today's pace, {money(e.volume.perDayUsd, 0)}</button>
        <span>$250k a day</span>
      </div>
      <p className="mt-4 text-sm text-muted-foreground">Scaled from fees the vault has actually earned, after its running costs. The share price also moves with the stock the vault holds, up or down.</p>
    </div>
  );
}

type Step = "edit" | "review" | "working" | "done";

export function Earn({ nav, navError, wallet, network, onChanged }: { nav: VaultNav | null; navError?: string | null; wallet: Wallet; network: string; onChanged: () => void }) {
  const earnings = useLive(api.earnings, 60_000);
  const e = earnings.data;
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [amount, setAmount] = useState("1000");
  const [step, setStep] = useState<Step>("edit");
  const [stage, setStage] = useState<null | "estimating" | "wallet" | "confirming" | "settling">(null);
  const [result, setResult] = useState<Settled | null>(null);
  useEffect(() => { setAmount(mode === "deposit" ? "1000" : ""); setStep("edit"); }, [mode]);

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
  else if (!valid) cta = { label: mode === "deposit" ? `Minimum ${e?.minDepositUsd ?? 10} cbUSD` : "Enter shares to withdraw", disabled: true };
  else if (b && n > avail + 1e-9) cta = { label: mode === "deposit" ? "Not enough cbUSD" : "More than you hold", disabled: true };
  else cta = { label: "Review", onClick: () => setStep("review"), disabled: false };

  return (
    <div style={moveStyle(ret == null ? null : ret >= 0 || (e?.fees.apr ?? 0) >= 0)} className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-16">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-muted-foreground">ClosedBell vault, fee yield</p>
        <h1 className={cn("mt-1 text-[44px] leading-none font-bold tracking-tight", (e?.fees.apr ?? 0) < 0 && "text-down")}>{e ? pct(e.fees.apr) : "—"} <span className="text-xl font-semibold text-muted-foreground">a year</span></h1>
        <p className="mt-2 text-[15px] font-semibold">Share price <span className="tabular-nums">{navPs ? `$${navPs.toFixed(4)}` : "—"}</span></p>
        <Change pct={ret != null ? ret * 100 : null} label="since launch at $1.00" />

        <div className="mt-8">
          {history.length >= 2 ? <LineChart points={history} height={240} reference={1} held={false} gapMs={6 * 3_600_000} timeLabel={(t) => localDateTime(new Date(t).toISOString())} label="Vault share price over time" /> : earnings.error ? <Empty>Share price history is unavailable right now.</Empty> : <RowsSkeleton rows={6} />}
        </div>

        {wallet.address && myShares > 0 && (
          <Section title="Your vault position">
            <Stats items={[
              { k: "Value", v: <Num value={myValue} /> },
              { k: "Shares", v: myShares.toFixed(4) },
              { k: "Share of the vault", v: nav ? `${((myShares / nav.sharesOutstanding) * 100).toFixed(2)}%` : "—" },
            ]} />
          </Section>
        )}

        <Section title={`What ${money(deposit, 0)} could earn`}>{e ? <Estimate key={Math.round(e.volume.perDayUsd)} e={e} deposit={deposit} /> : <RowsSkeleton />}</Section>

        <Section title="What the vault holds" right={nav ? money(nav.bookValueUsd, 0) : undefined}>
          {nav ? (
            <ul className="divide-y">
              {[{ k: "Cash", sub: "cbUSD", v: nav.cashUsd }, ...nav.positions.map((p) => ({ k: `m${p.symbol}`, sub: NAMES[p.symbol] ?? "", v: p.valueUsd }))].map((r) => (
                <li key={r.k} className="flex items-center justify-between gap-4 py-3">
                  <span><span className="block font-semibold">{r.k}</span><span className="block text-sm text-muted-foreground">{r.sub}</span></span>
                  <span className="text-right"><span className="block font-semibold tabular-nums">{money(r.v)}</span><span className="block text-sm text-muted-foreground tabular-nums">{((r.v / nav.bookValueUsd) * 100).toFixed(1)}%</span></span>
                </li>
              ))}
            </ul>
          ) : navError ? <Empty>Holdings are unavailable right now.</Empty> : <RowsSkeleton rows={5} />}
        </Section>

        <Section title="How the vault earns">
          <ol className="grid gap-6 sm:grid-cols-3">
            {[
              ["Deposit cbUSD", "You get vault shares at today's share price."],
              ["Traders pay the spread", "The vault is the other side of every trade, day and night, and keeps the difference from fair value."],
              ["Withdraw any time", `Shares pay out at the share price, less a ${(exitFee * 100).toFixed(2)}% exit fee that stays in the vault.`],
            ].map(([t, d], i) => (
              <li key={t}>
                <p className="text-3xl font-bold text-move">{i + 1}</p>
                <p className="mt-2 font-bold">{t}</p>
                <p className="mt-1 text-sm text-muted-foreground">{d}</p>
              </li>
            ))}
          </ol>
        </Section>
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
                <div className="flex items-center justify-between gap-4 pt-4 pb-2">
                  <label htmlFor="vault-amount" className="text-muted-foreground">{mode === "deposit" ? "Amount" : "Shares"}</label>
                  <div className="flex w-40 items-center rounded-lg bg-secondary px-3 py-2 focus-within:ring-2 focus-within:ring-move">
                    {mode === "deposit" && <span className="text-muted-foreground">$</span>}
                    <input id="vault-amount" inputMode="decimal" placeholder="0" value={amount} onChange={(ev) => setAmount(ev.target.value.replace(/[^\d.]/g, ""))} className="w-full min-w-0 bg-transparent text-right text-lg font-semibold tabular-nums outline-none" />
                  </div>
                </div>
                <div className="mt-2 border-t pt-2">
                  <Row k={mode === "deposit" ? "Est. shares" : "Est. payout"} strong>{!valid || !navPs ? "—" : mode === "deposit" ? (n / navPs).toFixed(4) : money(n * navPs * (1 - exitFee))}</Row>
                  <Row k="Share price">{navPs ? `$${navPs.toFixed(4)}` : "—"}</Row>
                </div>
        {wallet.me?.deskAccount && (
          <p className="mt-3 rounded-xl bg-secondary px-3 py-2.5 text-sm" role="status">
            This wallet is the desk's own {wallet.me.deskAccount} account ({wallet.account}), so it can't trade with itself. Switch to another account in your wallet; a new one gets test funds here.
          </p>
        )}
                <MoveButton className="mt-5" disabled={cta.disabled} onClick={cta.onClick}>{cta.label}</MoveButton>
                {wallet.address && b && (
                  <p className="mt-4 text-center text-sm text-muted-foreground">
                    {mode === "deposit" ? <><b className="text-foreground tabular-nums">{money(b.usd)}</b> available</> : <><b className="text-foreground tabular-nums">{myShares.toFixed(4)}</b> shares available</>}
                    {avail > 0 && <button className="ml-2 font-semibold text-move hover:underline" onClick={() => setAmount(String(Math.floor(avail * (mode === "deposit" ? 100 : 1e6)) / (mode === "deposit" ? 100 : 1e6)))}>Max</button>}
                  </p>
                )}
              </motion.div>
            )}
            {step === "review" && (
              <motion.div key="review" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 12 }} transition={SPRING.panel}>
                <p className="text-lg font-bold">Review</p>
                <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
                  {mode === "deposit"
                    ? <>You're depositing <b className="text-foreground">{money(n)}</b> for about <b className="text-foreground">{navPs ? (n / navPs).toFixed(4) : "—"} shares</b>.</>
                    : <>You're withdrawing <b className="text-foreground">{n.toFixed(4)} shares</b> for about <b className="text-foreground">{navPs ? money(n * navPs * (1 - exitFee)) : "—"}</b>, after the {(exitFee * 100).toFixed(2)}% exit fee.</>}
                </p>
                <p className="mt-3 text-sm text-muted-foreground">Your wallet asks you to approve exactly this amount. Then it settles in one Hedera transaction.</p>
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
                <MoveButton className="mt-6" onClick={() => { setStep("edit"); setAmount(""); }}>Done</MoveButton>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {wallet.cfg && <p className="mt-4 text-center text-sm text-muted-foreground">Vault account <ExtLink href={`https://hashscan.io/${network}/account/${wallet.cfg.vault}`}>{wallet.cfg.vault}</ExtLink></p>}
      </aside>
    </div>
  );
}
