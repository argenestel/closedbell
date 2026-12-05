import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { api, type VaultEarnings, type VaultNav } from "./api";
import { approve, ensureChain, isUserRejection, walletApi } from "./evm";
import { localDateTime } from "./format";
import { Chg, Empty, ExtLink, Num, Panel, Pnl, Row, RowsSkeleton, Stat, Steps, USD } from "./kit";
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
const growCfg = { earned: { label: "Earned by then", color: "var(--up)" } } satisfies ChartConfig;

function Estimate({ e, deposit }: { e: VaultEarnings; deposit: number }) {
  const [volume, setVolume] = useState(() => Math.max(100, e.volume.perDayUsd));
  const apr = feeYield(e, volume, deposit);
  const yearly = deposit * apr;
  const months = Array.from({ length: 12 }, (_, i) => ({ m: `${i + 1}`, earned: +((yearly / 12) * (i + 1)).toFixed(2) }));
  return (
    <div className="grid gap-4 md:grid-cols-[260px_minmax(0,1fr)]">
      <div className="flex flex-col text-[12px]">
        <div className="mb-1 flex justify-between"><span className="text-muted-foreground">Daily trading volume</span><span className="font-medium tabular-nums">{money(volume, 0)}</span></div>
        <Slider value={[toSlider(volume)]} min={0} max={1} step={0.001} onValueChange={(v) => setVolume(toVolume(v[0] ?? 0))} aria-label="Daily trading volume" />
        <div className="mt-1 flex justify-between text-[11px] text-muted-foreground tabular-nums"><span>$100</span><button className="hover:text-foreground" onClick={() => setVolume(Math.max(100, e.volume.perDayUsd))}>today {money(e.volume.perDayUsd, 0)}</button><span>$250k</span></div>
        <div className="mt-2 border-t pt-1.5" />
        <Row k="Fee yield">{pct(apr)}</Row>
        <Row k="Per month"><Pnl value={yearly / 12} /></Row>
        <Row k="Per year"><Pnl value={yearly} /></Row>
        <p className="mt-2 text-[11px] text-muted-foreground">Scaled from fees actually earned ({e.volume.avgSpreadBps != null ? `${(e.volume.avgSpreadBps / 100).toFixed(2)}%` : "—"} a trade), after costs. Stock price moves come on top, either way.</p>
      </div>
      <ChartContainer config={growCfg} className="aspect-auto h-44 w-full">
        <BarChart data={months} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="m" tickLine={false} axisLine={false} fontSize={10} tickMargin={6} tickFormatter={(m: string) => `M${m}`} />
          <YAxis tickFormatter={(v: number) => `$${v.toFixed(v < 10 ? 1 : 0)}`} tickLine={false} axisLine={false} width={42} fontSize={10} />
          <ChartTooltip cursor={{ fill: "var(--muted)" }} content={<ChartTooltipContent labelFormatter={(m) => `Month ${m}`} formatter={(v) => <span className="flex w-full justify-between gap-4"><span className="text-muted-foreground">Earned by then</span><span className="tabular-nums">{money(Number(v))}</span></span>} />} />
          <Bar dataKey="earned" fill={yearly >= 0 ? "var(--up)" : "var(--down)"} fillOpacity={0.75} maxBarSize={22} isAnimationActive={false} />
        </BarChart>
      </ChartContainer>
    </div>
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
  const shortSpan = history.length > 1 && history[history.length - 1]!.t - history[0]!.t < 3 * 86_400_000;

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
      toast.success(mode === "deposit" ? `Deposited ${money(n)}, ${r.shares?.toFixed(4)} shares` : `Withdrew ${money(r.usd ?? 0)}`, {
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
  let cta: { label: string; onClick?: () => void; disabled: boolean };
  if (busy === "estimating" || busy === "wallet") cta = { label: "Approve in your wallet", disabled: true };
  else if (busy === "confirming") cta = { label: "Confirming approval", disabled: true };
  else if (busy === "settling") cta = { label: mode === "deposit" ? "Issuing your shares" : "Paying out", disabled: true };
  else if (!wallet.address) cta = { label: wallet.connecting ? "Check your wallet" : "Connect wallet", onClick: () => void wallet.connect(), disabled: wallet.connecting };
  else if (wallet.needsFunds) cta = { label: wallet.funding ? "Sending test funds" : `Get ${wallet.cfg?.fund?.usd.toLocaleString("en-US") ?? "1,000"} test cbUSD`, onClick: () => void wallet.fund(), disabled: wallet.funding };
  else if (!valid) cta = { label: mode === "deposit" ? `Minimum ${e?.minDepositUsd ?? 10} cbUSD` : "Enter shares to withdraw", disabled: true };
  else if (b && n > avail + 1e-9) cta = { label: mode === "deposit" ? "Not enough cbUSD" : "More than you hold", disabled: true };
  else cta = { label: mode === "deposit" ? `Deposit ${money(n, 0)}` : `Withdraw ${n.toLocaleString("en-US", { maximumFractionDigits: 4 })} shares`, onClick: () => void submit(), disabled: false };

  return (
    <div className="grid gap-px border bg-border lg:grid-cols-[minmax(0,1fr)_320px]">
      <section className="flex flex-wrap gap-x-8 gap-y-2 bg-card px-3 py-2.5 lg:col-span-2">
        <Stat label="Fee yield, a year"><span className={e?.fees.apr != null && e.fees.apr < 0 ? "text-down" : "text-up"}>{e ? pct(e.fees.apr) : "—"}</span></Stat>
        <Stat label="Share price">{navPs ? `$${navPs.toFixed(4)}` : "—"}</Stat>
        <Stat label="Since launch at $1.00"><Chg value={e?.shareReturn.sinceLaunch != null ? e.shareReturn.sinceLaunch * 100 : null} /></Stat>
        <Stat label="Vault size">{nav ? money(nav.bookValueUsd, 0) : "—"}</Stat>
        <Stat label="Held in stock">{e?.exposure.stockShare != null ? pct(e.exposure.stockShare, 0) : "—"}</Stat>
        <Stat label="Volume so far">{e ? `${money(e.volume.usd, 0)}, ${e.volume.trades} trades` : "—"}</Stat>
        <p className="ml-auto max-w-sm self-center text-[12px] text-muted-foreground">The vault is the other side of every trade. Depositors share the spread it keeps, and the gains or losses on the stock it holds.</p>
      </section>

      <Panel className="lg:col-start-1" title="Share price" right={history[0] ? `since ${localDateTime(new Date(history[0].t).toISOString())}` : undefined}>
        {history.length >= 2 ? (
          <ChartContainer config={shareCfg} className="aspect-auto h-52 w-full">
            <AreaChart data={history} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={(t: number) => (shortSpan ? new Date(t).toLocaleString("en-US", { weekday: "short", hour: "numeric" }) : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" }))} tickLine={false} axisLine={false} tickMargin={6} fontSize={11} minTickGap={56} />
              <YAxis domain={[(min: number) => Math.min(min, 1) - 0.002, (max: number) => Math.max(max, 1) + 0.002]} tickFormatter={(v: number) => `$${v.toFixed(3)}`} tickLine={false} axisLine={false} width={52} fontSize={11} />
              <ReferenceLine y={1} stroke="var(--text-3)" strokeDasharray="2 3" label={{ value: "$1.00 at launch", position: "insideBottomRight", fill: "var(--text-3)", fontSize: 10 }} />
              <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, p) => localDateTime(new Date((p?.[0]?.payload as { t: number })?.t ?? 0).toISOString())} formatter={(v) => <span className="flex w-full justify-between gap-4"><span className="text-muted-foreground">Share price</span><span className="tabular-nums">${Number(v).toFixed(4)}</span></span>} />} />
              <Area dataKey="p" type="monotone" stroke="var(--chart-1)" strokeWidth={1.5} fill="var(--chart-1)" fillOpacity={0.08} isAnimationActive={false} />
            </AreaChart>
          </ChartContainer>
        ) : earnings.error ? <Empty>History unavailable right now.</Empty> : <RowsSkeleton />}
      </Panel>

      <Panel className="lg:col-start-2 lg:row-span-2 lg:row-start-2" title="Deposit or withdraw" bodyClassName="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Vault action">
          {(["deposit", "withdraw"] as const).map((m) => (
            <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={cn("h-8 rounded-[4px] border text-[13px] font-semibold", mode === m ? "border-primary/60 bg-primary/12 text-brass" : "text-muted-foreground hover:text-foreground")}>{m === "deposit" ? "Deposit" : "Withdraw"}</button>
          ))}
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
            <label htmlFor="vault-amount">{mode === "deposit" ? "Amount" : "Shares"}</label>
            {wallet.address && b && <button className="hover:text-foreground disabled:opacity-40" disabled={avail <= 0} onClick={() => setAmount(String(Math.floor(avail * (mode === "deposit" ? 100 : 1e6)) / (mode === "deposit" ? 100 : 1e6)))}>Max {mode === "deposit" ? b.usd.toLocaleString("en-US", { maximumFractionDigits: 2 }) : myShares.toFixed(4)}</button>}
          </div>
          <div className="flex h-10 items-center rounded-[4px] border bg-background px-2.5 focus-within:border-primary">
            {mode === "deposit" && <span className="mr-1 text-muted-foreground">$</span>}
            <input id="vault-amount" inputMode="decimal" placeholder="0" value={amount} onChange={(ev) => setAmount(ev.target.value.replace(/[^\d.]/g, ""))} className="w-full min-w-0 bg-transparent text-[17px] font-medium tabular-nums outline-none" />
            <span className="text-muted-foreground">{mode === "deposit" ? "cbUSD" : "shares"}</span>
          </div>
        </div>
        <div className="flex flex-col text-[12px]">
          <Row k={mode === "deposit" ? "You get" : "You receive"}>{!valid || !navPs ? "—" : mode === "deposit" ? `${(n / navPs).toFixed(4)} shares` : `about ${money(n * navPs * (1 - (e?.exitFeeBps ?? 10) / 10_000))}`}</Row>
          <Row k="Share price">{navPs ? `$${navPs.toFixed(4)}` : "—"}</Row>
          <Row k="Exit fee">{((e?.exitFeeBps ?? 10) / 100).toFixed(2)}%, kept by the vault</Row>
        </div>
        <button disabled={cta.disabled} onClick={cta.onClick} className={cn("h-10 rounded-[4px] text-[14px] font-semibold transition-colors disabled:cursor-not-allowed", cta.disabled ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground hover:bg-primary/90")}>
          {busy && <span className="mr-2 inline-block size-3 animate-spin rounded-full border-2 border-current border-t-transparent align-[-1px]" />}
          {cta.label}
        </button>
        <Steps steps={["Connect", "Approve amount", mode === "deposit" ? "Shares issued" : "Paid out"]} active={!wallet.address ? 0 : busy === "settling" ? 2 : 1} done={lastDone ? 3 : !wallet.address ? 0 : busy === "settling" ? 2 : 1} />
        {wallet.address && (
          <div className="flex flex-col border-t pt-2 text-[12px]">
            <Row k="Your shares">{myShares.toFixed(4)}</Row>
            <Row k="Worth now"><Num value={myValue} format={USD} /></Row>
            <Row k="Share of vault">{nav && myShares > 0 ? `${((myShares / nav.sharesOutstanding) * 100).toFixed(2)}%` : "—"}</Row>
          </div>
        )}
        {wallet.cfg && <p className="text-[11px] text-muted-foreground">Vault <ExtLink href={`https://hashscan.io/${network}/account/${wallet.cfg.vault}`}>{wallet.cfg.vault}</ExtLink></p>}
      </Panel>

      <Panel className="lg:col-start-1" title={`What ${money(deposit, 0)} would earn from fees`}>
        {e ? <Estimate key={Math.round(e.volume.perDayUsd)} e={e} deposit={deposit} /> : navError ? <Empty>Unavailable right now.</Empty> : <RowsSkeleton />}
      </Panel>
    </div>
  );
}
