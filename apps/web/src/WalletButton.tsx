import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { discoverWallets, ensureChain, isUserRejection, personalSign, requestAddress, walletApi, type Eip1193, type WalletConfig, type WalletMe, type WalletOption } from "./evm";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";


const STORE = "cb-wallet";
interface Saved { id: string; address: string; token: string; expiresAt: string }
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Wallet = ReturnType<typeof useWallet>;

export function useWallet() {
  const [cfg, setCfg] = useState<WalletConfig | null>(null);
  const [saved, setSaved] = useState<Saved | null>(() => {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) ?? "null") as Saved | null;
      return s && Date.parse(s.expiresAt) > Date.now() + 60_000 ? s : null;
    } catch {
      return null;
    }
  });
  const [me, setMe] = useState<WalletMe | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [choices, setChoices] = useState<WalletOption[] | null>(null);
  const [funding, setFunding] = useState(false);
  const provider = useRef<Eip1193 | null>(null);

  useEffect(() => { void walletApi.config().then(setCfg).catch(() => {}); }, []);

  const disconnect = useCallback(() => {
    localStorage.removeItem(STORE);
    provider.current = null;
    setSaved(null);
    setMe(null);
  }, []);

  const refresh = useCallback(async (fresh = false) => {
    if (!saved) return null;
    const r = await walletApi.me(saved.token, fresh).catch(() => null);
    if (r?.status === 401) { disconnect(); return null; }
    if (r?.body && !r.body.error) setMe(r.body);
    // Balances reach the mirror node a few seconds after settlement: look once more shortly after.
    if (fresh) setTimeout(() => void walletApi.me(saved.token, true).then((x) => x.body && !x.body.error && setMe(x.body)).catch(() => {}), 4_000);
    return r?.body ?? null;
  }, [saved, disconnect]);

  useEffect(() => {
    if (!saved) return;
    void refresh();
    const t = setInterval(() => void refresh(), 20_000);
    return () => clearInterval(t);
  }, [saved, refresh]);

  /** The wallet's provider, found again after a page reload. */
  const getProvider = useCallback(async (): Promise<Eip1193> => {
    if (provider.current) return provider.current;
    const all = await discoverWallets();
    const p = all.find((w) => w.id === saved?.id)?.provider ?? all[0]?.provider;
    if (!p) throw new Error("Your wallet extension isn't available in this browser.");
    provider.current = p;
    return p;
  }, [saved]);

  // Signing in is tied to one address: switching accounts in the wallet signs out here.
  useEffect(() => {
    const p = provider.current;
    if (!p?.on || !saved) return;
    const onAccounts = (a: unknown) => {
      const next = (a as string[])[0];
      if (!next || next.toLowerCase() !== saved.address.toLowerCase()) disconnect();
    };
    p.on("accountsChanged", onAccounts);
    return () => p.removeListener?.("accountsChanged", onAccounts);
  }, [saved, disconnect, me]);

  async function connectWith(w: WalletOption) {
    setChoices(null);
    setConnecting(true);
    try {
      const config = cfg ?? (await walletApi.config());
      setCfg(config);
      const address = await requestAddress(w.provider);
      await ensureChain(w.provider, config);
      const c = await walletApi.challenge(address);
      if (!c.message) throw new Error(c.error ?? "Sign-in isn't available right now.");
      const signature = await personalSign(w.provider, address, c.message);
      const s = await walletApi.session(address, c.nonce, signature);
      if (!s.token || !s.expiresAt) throw new Error(s.error ?? "Sign-in failed.");
      provider.current = w.provider;
      const next = { id: w.id, address, token: s.token, expiresAt: s.expiresAt };
      localStorage.setItem(STORE, JSON.stringify(next));
      setSaved(next);
    } catch (e) {
      if (!isUserRejection(e)) toast.error("Couldn't connect", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setConnecting(false);
    }
  }

  async function connect() {
    const all = await discoverWallets();
    if (all.length === 0) {
      toast("No wallet found in this browser", {
        description: "Install MetaMask or another browser wallet, then connect.",
        action: { label: "Get MetaMask", onClick: () => window.open("https://metamask.io/download/", "_blank", "noopener") },
      });
      return;
    }
    if (all.length === 1) return connectWith(all[0]!);
    setChoices(all);
  }

  /** Testnet: 1,000 cbUSD plus HBAR for fees. The first transfer also creates the Hedera account. */
  async function fund() {
    if (!saved) return;
    setFunding(true);
    try {
      const r = await walletApi.fund(saved.token);
      if (!r.ok) throw new Error(r.error ?? "Couldn't send test funds.");
      for (let i = 0; i < 15; i++) {
        const m = await refresh(true);
        if (m?.account && (m.balances?.usd ?? 0) > 0) break;
        await sleep(2_000);
      }
      toast.success(`${r.usd?.toLocaleString("en-US")} test cbUSD added`, {
        description: `Plus ${r.hbar} HBAR for network fees.`,
        action: r.hashscan ? { label: "HashScan", onClick: () => window.open(r.hashscan, "_blank", "noopener") } : undefined,
      });
    } catch (e) {
      toast.error("Test funds not sent", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setFunding(false);
    }
  }

  return {
    cfg,
    address: saved?.address ?? null,
    token: saved?.token ?? null,
    account: me?.account ?? null,
    me,
    connecting,
    funding,
    choices,
    closeChoices: () => setChoices(null),
    connect,
    connectWith,
    disconnect,
    fund,
    refresh,
    getProvider,
    /** Signed in but holding nothing yet (testnet): offer test funds instead of a trade button. */
    needsFunds: !!saved && !!me && (!me.account || ((me.balances?.usd ?? 0) < 1 && (me.balances?.lpShares ?? 0) === 0 && Object.values(me.balances?.stocks ?? {}).every((n) => n === 0))) && me.canFund,
  };
}

export function WalletButton({ wallet, network }: { wallet: Wallet; network: string }) {
  const b = wallet.me?.balances;
  const held = b ? Object.entries(b.stocks).filter(([, n]) => n > 0) : [];
  if (!wallet.address) {
    return (
      <>
        <button className="h-10 rounded-full bg-primary px-5 text-sm font-bold whitespace-nowrap text-primary-foreground hover:opacity-90 disabled:opacity-60" onClick={() => void wallet.connect()} disabled={wallet.connecting}>
          {wallet.connecting ? "Check your wallet" : <><span className="sm:hidden">Connect</span><span className="hidden sm:inline">Connect wallet</span></>}
        </button>
        <Dialog open={!!wallet.choices} onOpenChange={(o) => !o && wallet.closeChoices()}>
          <DialogContent className="sm:max-w-xs">
            <DialogHeader><DialogTitle className="text-lg font-bold">Choose a wallet</DialogTitle></DialogHeader>
            <div className="flex flex-col gap-1">
              {wallet.choices?.map((w) => (
                <button key={w.id} onClick={() => void wallet.connectWith(w)} className="flex items-center gap-3 rounded-xl px-3 py-3 text-left font-semibold hover:bg-accent">
                  {w.icon && <img src={w.icon} alt="" width={26} height={26} className="rounded-md" />}
                  {w.name}
                </button>
              ))}
            </div>
          </DialogContent>
        </Dialog>
      </>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold hover:bg-accent">
          <span className="tabular-nums">{short(wallet.address)}</span>
          {b && <span className="hidden text-muted-foreground tabular-nums xl:inline">{b.usd.toLocaleString("en-US", { maximumFractionDigits: 2 })} cbUSD</span>}
          <ChevronDown className="size-4 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72 p-0 text-sm">
        <div className="flex flex-col px-4 py-3">
          <div className="flex justify-between py-1"><span className="text-muted-foreground">Hedera account</span>{wallet.account ? <a className="hover:underline" href={`https://hashscan.io/${network}/account/${wallet.account}`} target="_blank" rel="noreferrer">{wallet.account}</a> : <span className="text-muted-foreground">not created yet</span>}</div>
          {wallet.me?.deskAccount && <p className="mb-1 rounded-lg bg-secondary px-2.5 py-2 text-xs">This is the desk's own {wallet.me.deskAccount} account. Switch accounts in your wallet to trade.</p>}
          <div className="flex justify-between py-1"><span className="text-muted-foreground">cbUSD</span><span className="tabular-nums">{b ? b.usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}</span></div>
          <div className="flex justify-between py-1"><span className="text-muted-foreground">HBAR</span><span className="tabular-nums">{b ? b.hbar.toFixed(2) : "—"}</span></div>
          {b && b.lpShares > 0 && <div className="flex justify-between py-1"><span className="text-muted-foreground">Vault shares</span><span className="tabular-nums">{b.lpShares.toFixed(4)}</span></div>}
          {held.map(([s, n]) => <div key={s} className="flex justify-between py-1"><span className="text-muted-foreground">m{s}</span><span className="tabular-nums">{n.toFixed(6)}</span></div>)}
        </div>
        <DropdownMenuSeparator className="m-0" />
        {wallet.me?.canFund && (
          <DropdownMenuItem className="rounded-none px-4 py-2.5 text-sm font-semibold" onSelect={(e) => { e.preventDefault(); void wallet.fund(); }} disabled={wallet.funding}>
            {wallet.funding ? "Sending test funds…" : `Get ${wallet.cfg?.fund?.usd.toLocaleString("en-US") ?? "1,000"} test cbUSD`}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem className="rounded-none px-4 py-2.5 text-sm font-semibold" onSelect={() => wallet.disconnect()}>Disconnect</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
