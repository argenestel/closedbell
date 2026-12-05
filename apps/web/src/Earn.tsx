import { motion } from "motion/react";
import { ArrowRight, BadgeCheck, Calculator, Coins, Landmark, PiggyBank, PlugZap, Repeat, Sparkles, TrendingUp, Users, Wallet as WalletIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { api, type VaultEarnings, type VaultNav } from "./api";
import { approve, ensureChain, isUserRejection, walletApi } from "./evm";
import { localDateTime } from "./format";
import { CashAvatar, Delta, EmptyState, ExtLink, Num, PageHeader, RowsSkeleton, SectionCard, SPRING, StatCard, stagger, Steps, USD } from "./kit";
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

const shareCfg = { p: { label: "Share price", color: "var(--chart-1)" } } satisfies ChartConfig;
const growCfg = { earned: { label: "Earned so far", color: "var(--chart-3)" } } satisfies ChartConfig;

function HowItEarns() {
  const steps = [
    { icon: WalletIcon, title: "Deposit cbUSD", body: "You get vault shares" },
    { icon: Users, title: "Traders pay the spread", body: "on every trade, day and night" },
    { icon: TrendingUp, title: "Your shares earn it", body: "withdraw any time" },
  ];
  return (
    <div className="mb-5 grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto_1fr] sm:items-center">
      {steps.map((s, i) => (
        <div key={s.title} className="contents">
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.soft, delay: i * 0.12 }} className="flex items-center gap-3 rounded-2xl border bg-card px-4 py-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary"><s.icon className="size-5" /></span>
            <span><span className="block text-sm font-bold">{s.title}</span><span className="block text-xs text-muted-foreground">{s.body}</span></span>
          </motion.div>
          {i < 2 && (
            <motion.span initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + i * 0.12 }} className="hidden text-muted-foreground sm:block">
              <ArrowRight className="size-5" />
            </motion.span>
          )}
        </div>
      ))}
    </div>
  );
}

function Estimate({ e, deposit }: { e: VaultEarnings; deposit: number }) {
  const [volume, setVolume] = useState(() => Math.max(100, e.volume.perDayUsd));
  const apr = feeYield(e, volume, deposit);
  const yearly = deposit * apr;
  const months = Array.from({ length: 12 }, (_, i) => ({ m: `M${i + 1}`, earned: +((yearly / 12) * (i + 1)).toFixed(2) }));
  return (
    <SectionCard title={`What ${money(deposit, 0)} could earn`} icon={Calculator}>
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-2">
            {[
              { k: "a month", v: yearly / 12 },
              { k: "a year", v: yearly },
            ].map((x) => (
              <div key={x.k} className="rounded-xl bg-muted/60 px-3 py-2.5"><div className={cn("text-lg font-extrabold", x.v >= 0 ? "text-up" : "text-down")}><Num value={x.v} format={USD} /></div><div className="text-[11px] font-semibold text-muted-foreground">{x.k}</div></div>
            ))}
            <div className="rounded-xl bg-muted/60 px-3 py-2.5"><div className={cn("text-lg font-extrabold", apr >= 0 ? "text-up" : "text-down")}><Num value={apr} format={{ style: "percent", maximumFractionDigits: 1 }} /></div><div className="text-[11px] font-semibold text-muted-foreground">yield</div></div>
          </div>
          <div>
            <div className="mb-3 flex items-baseline justify-between gap-2 text-sm">
              <span className="text-muted-foreground">If traders do <b className="text-foreground tabular-nums">{money(volume, 0)}</b> a day</span>
              <button className="text-xs font-bold text-brass hover:underline" onClick={() => setVolume(Math.max(100, e.volume.perDayUsd))}>Today: {money(e.volume.perDayUsd, 0)}</button>
            </div>
            <Slider value={[toSlider(volume)]} min={0} max={1} step={0.001} onValueChange={(v) => setVolume(toVolume(v[0] ?? 0))} aria-label="Daily trading volume" />
            <div className="mt-2 flex justify-between text-[11px] font-semibold text-muted-foreground tabular-nums"><span>$100</span><span>$2.5k</span><span>$250k</span></div>
          </div>
          <p className="text-xs text-muted-foreground">Scaled from what the vault has actually earned ({e.volume.avgSpreadBps != null ? `${(e.volume.avgSpreadBps / 100).toFixed(2)}%` : "—"} per trade), after costs. {e.exposure.stockShare != null && `${pct(e.exposure.stockShare, 0)} of the vault is in stocks, so the share price also moves with them.`}</p>
        </div>
        <ChartContainer config={growCfg} className="aspect-auto h-48 w-full">
          <BarChart data={months} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} strokeDasharray="2 4" />
            <XAxis dataKey="m" tickLine={false} axisLine={false} fontSize={10} tickMargin={6} />
            <YAxis tickFormatter={(v: number) => `$${v.toFixed(v < 10 ? 1 : 0)}`} tickLine={false} axisLine={false} width={44} fontSize={10} />
            <ChartTooltip cursor={{ fill: "var(--muted)", opacity: 0.5 }} content={<ChartTooltipContent formatter={(v) => <span className="flex w-full justify-between gap-4"><span className="text-muted-foreground">Earned by then</span><b className="tabular-nums">{money(Number(v))}</b></span>} />} />
            <Bar dataKey="earned" fill={yearly >= 0 ? "var(--color-earned)" : "var(--down)"} radius={[5, 5, 0, 0]} animationDuration={600} />
          </BarChart>
        </ChartContainer>
      </div>
    </SectionCard>
  );
}

export function Earn({ nav, navError, wallet, network, onChanged }: { nav: VaultNav | null; navError?: string | null; wallet: Wallet; network: string; onChanged: () => void }) {
  const earnings = useLive(api.earnings, 60_000);
  const e = earnings.data;
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [amount, setAmount] = useState("1000");
  const [busy, setBusy] = useState<null | "estimating" | "wallet" | "confirming" | "settling">(null);
  const [lastDone, setLastDone] = useState(false);
  useEffect(() => { setAmount(mode === "deposit" ? "1000" : ""); setLastDone(false); }, [mode]);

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
      setLastDone(true);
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
  let cta: { label: string; onClick?: () => void; disabled: boolean; icon?: typeof Coins };
  if (busy === "estimating" || busy === "wallet") cta = { label: "Approve in your wallet", disabled: true };
  else if (busy === "confirming") cta = { label: "Confirming approval", disabled: true };
  else if (busy === "settling") cta = { label: mode === "deposit" ? "Issuing your shares" : "Paying out", disabled: true };
  else if (!wallet.address) cta = { label: wallet.connecting ? "Check your wallet" : "Connect wallet", onClick: () => void wallet.connect(), disabled: wallet.connecting, icon: PlugZap };
  else if (wallet.needsFunds) cta = { label: wallet.funding ? "Sending test funds" : `Get ${wallet.cfg?.fund?.usd.toLocaleString("en-US") ?? "1,000"} test cbUSD`, onClick: () => void wallet.fund(), disabled: wallet.funding, icon: Sparkles };
  else if (!valid) cta = { label: mode === "deposit" ? `Minimum ${e?.minDepositUsd ?? 10} cbUSD` : "Enter shares to withdraw", disabled: true };
  else if (b && n > avail + 1e-9) cta = { label: mode === "deposit" ? "Not enough cbUSD" : "More than you hold", disabled: true };
  else cta = { label: mode === "deposit" ? `Deposit ${money(n, 0)}` : `Withdraw ${n.toLocaleString("en-US", { maximumFractionDigits: 4 })} shares`, onClick: () => void submit(), disabled: false, icon: PiggyBank };
  const stepActive = !wallet.address ? 0 : busy === "settling" ? 2 : 1;
  const stepDone = lastDone ? 3 : !wallet.address ? 0 : busy === "settling" ? 2 : 1;

  return (
    <section>
      <PageHeader title="Earn" icon={PiggyBank} sub="Be the house. The vault takes the other side of every trade and keeps the spread." />
      <HowItEarns />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-5">
          <motion.div variants={stagger.container} initial="hidden" animate="show" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <motion.div variants={stagger.item}><StatCard label="Fee yield" icon={Coins} tone={e?.fees.apr != null && e.fees.apr < 0 ? "down" : "up"} value={e ? pct(e.fees.apr) : "—"} sub="a year, from fees since launch" hint="Spread on trades plus signal sales, minus running costs, over the vault's size, annualised." /></motion.div>
            <motion.div variants={stagger.item}>
              <StatCard label="Share price" icon={TrendingUp} value={navPs ? <Num value={navPs} format={{ style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 }} /> : "—"} sub={<span className="flex items-center gap-1.5">{e?.shareReturn.sinceLaunch != null ? <><Delta value={e.shareReturn.sinceLaunch * 100} /> since launch at $1.00</> : "started at $1.00"}</span>} hint="Includes fees and the price moves of the stock the vault holds. Fees push it up; stock prices can push it either way." />
            </motion.div>
            <motion.div variants={stagger.item} className="col-span-2 sm:col-span-1"><StatCard label="Vault size" icon={Landmark} value={nav ? <Num value={nav.bookValueUsd} format={{ ...USD, maximumFractionDigits: 0 }} /> : "—"} sub={e ? `${e.volume.trades} trades, ${money(e.volume.usd, 0)} volume` : " "} /></motion.div>
          </motion.div>

          <SectionCard title="Share price" icon={TrendingUp} action={history[0] ? <span className="text-xs text-muted-foreground">since {localDateTime(new Date(history[0].t).toISOString())}</span> : undefined}>
            {history.length >= 2 ? (
              <ChartContainer config={shareCfg} className="aspect-auto h-56 w-full">
                <AreaChart data={history} margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="share-fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} strokeDasharray="2 4" />
                  <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={(t: number) => history[history.length - 1]!.t - history[0]!.t < 3 * 86_400_000 ? new Date(t).toLocaleString("en-US", { weekday: "short", hour: "numeric" }) : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" })} tickLine={false} axisLine={false} tickMargin={8} fontSize={11} minTickGap={56} />
                  <YAxis domain={[(min: number) => Math.min(min, 1) - 0.002, (max: number) => Math.max(max, 1) + 0.002]} tickFormatter={(v: number) => `$${v.toFixed(3)}`} tickLine={false} axisLine={false} width={56} fontSize={11} />
                  <ReferenceLine y={1} stroke="var(--text-3)" strokeDasharray="2 3" label={{ value: "$1.00 start", position: "insideBottomRight", fill: "var(--text-3)", fontSize: 11 }} />
                  <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, p) => localDateTime(new Date((p?.[0]?.payload as { t: number })?.t ?? 0).toISOString())} formatter={(v) => <span className="flex w-full justify-between gap-4"><span className="text-muted-foreground">Share price</span><b className="tabular-nums">${Number(v).toFixed(4)}</b></span>} />} />
                  <Area dataKey="p" type="monotone" stroke="var(--chart-1)" strokeWidth={2} fill="url(#share-fill)" animationDuration={800} />
                </AreaChart>
              </ChartContainer>
            ) : earnings.error ? <EmptyState icon={TrendingUp} title="History unavailable">Share price history can't be read right now.</EmptyState> : <RowsSkeleton rows={3} />}
          </SectionCard>

          {e && <Estimate key={Math.round(e.volume.perDayUsd)} e={e} deposit={deposit} />}
          {!nav && navError && <EmptyState icon={Landmark} title="Vault unavailable">The vault's holdings can't be read right now.</EmptyState>}
        </div>

        <div className="flex flex-col gap-5 lg:sticky lg:top-20">
          {wallet.address && myShares > 0 && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
              <Card className="gap-0 overflow-hidden border-primary/30 py-0">
                <CardContent className="relative p-5">
                  <div className="absolute -top-10 -right-10 size-32 rounded-full bg-primary/15 blur-2xl" />
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><BadgeCheck className="size-3.5 text-primary" />Your position</p>
                  <p className="mt-1 text-3xl font-extrabold tracking-tight"><Num value={myValue} format={USD} /></p>
                  <p className="mt-1 text-xs text-muted-foreground tabular-nums">{myShares.toFixed(4)} shares{nav ? `, ${((myShares / nav.sharesOutstanding) * 100).toFixed(2)}% of the vault` : ""}</p>
                </CardContent>
              </Card>
            </motion.div>
          )}
          <Card className="gap-0 py-0 shadow-[0_24px_60px_-30px_rgb(0_0_0/0.6)]">
            <CardContent className="flex flex-col gap-3 p-4">
              <Tabs value={mode} onValueChange={(v) => setMode(v as typeof mode)}>
                <TabsList className="h-10 w-full rounded-full p-1">
                  <TabsTrigger value="deposit" className="rounded-full font-bold">Deposit</TabsTrigger>
                  <TabsTrigger value="withdraw" className="rounded-full font-bold">Withdraw</TabsTrigger>
                </TabsList>
              </Tabs>
              <div className="rounded-2xl border bg-muted/40 p-4 transition-colors focus-within:border-primary/50">
                <div className="flex items-center justify-between">
                  <label className="text-[13px] font-semibold text-muted-foreground" htmlFor="vault-amount">{mode === "deposit" ? "You deposit" : "You redeem"}</label>
                  {wallet.address && b && (
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <WalletIcon className="size-3.5" />
                      <span className="tabular-nums">{mode === "deposit" ? b.usd.toLocaleString("en-US", { maximumFractionDigits: 2 }) : myShares.toFixed(4)}</span>
                      <button className="font-bold text-brass hover:underline disabled:opacity-40" disabled={avail <= 0} onClick={() => setAmount(String(Math.floor(avail * (mode === "deposit" ? 100 : 1e6)) / (mode === "deposit" ? 100 : 1e6)))}>Max</button>
                    </span>
                  )}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  {mode === "deposit" && <span className="text-3xl font-bold text-muted-foreground">$</span>}
                  <input id="vault-amount" inputMode="decimal" placeholder="0" value={amount} onChange={(ev) => setAmount(ev.target.value.replace(/[^\d.]/g, ""))} className="w-full min-w-0 bg-transparent text-4xl font-extrabold tracking-tight tabular-nums outline-none" />
                  <span className="flex shrink-0 items-center gap-2 rounded-full border bg-card py-1 pl-1 pr-3 font-bold">{mode === "deposit" ? <><CashAvatar size={26} />cbUSD</> : <><span className="grid size-[26px] place-items-center rounded-full bg-primary/20 text-primary"><PiggyBank className="size-3.5" /></span>shares</>}</span>
                </div>
              </div>
              <div className="flex flex-col gap-2 rounded-xl bg-muted/40 px-3 py-3 text-sm">
                <div className="flex justify-between"><span className="text-muted-foreground">{mode === "deposit" ? "You get" : "You receive"}</span><span className="font-bold tabular-nums">{!valid || !navPs ? "—" : mode === "deposit" ? `${(n / navPs).toFixed(4)} shares` : `about ${money(n * navPs * (1 - (e?.exitFeeBps ?? 10) / 10_000))}`}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Share price</span><span className="font-bold tabular-nums">{navPs ? money(navPs, 4) : "—"}</span></div>
                {mode === "withdraw" && <div className="flex justify-between"><span className="text-muted-foreground">Exit fee</span><span className="font-bold tabular-nums">{((e?.exitFeeBps ?? 10) / 100).toFixed(2)}%, stays in the vault</span></div>}
              </div>
              <Button size="lg" className={cn("h-13 rounded-full text-base font-extrabold", !cta.disabled && "shadow-[var(--glow)]")} disabled={cta.disabled} onClick={cta.onClick}>
                {busy ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : cta.icon ? <cta.icon /> : null}
                {cta.label}
              </Button>
              <div className="rounded-xl bg-muted/30 px-2 py-3"><Steps steps={[{ icon: WalletIcon, label: "Connect" }, { icon: Repeat, label: "Approve amount" }, { icon: PiggyBank, label: mode === "deposit" ? "Shares issued" : "Paid out" }]} active={stepActive} done={stepDone} /></div>
              {wallet.cfg && <p className="text-center text-xs text-muted-foreground">Vault <ExtLink href={`https://hashscan.io/${network}/account/${wallet.cfg.vault}`} className="text-muted-foreground">{wallet.cfg.vault}</ExtLink> on Hedera {network}</p>}
            </CardContent>
          </Card>
        </div>
      </div>
    </section>
  );
}
