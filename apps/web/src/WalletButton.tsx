import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { discoverWallets, ensureChain, isUserRejection, personalSign, requestAddress, walletApi, type Eip1193, type WalletConfig, type WalletMe, type WalletOption } from "./evm";
import { SPRING } from "./motion";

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
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open && !wallet.choices) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) { setOpen(false); wallet.closeChoices(); }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, wallet]);

  const b = wallet.me?.balances;
  const held = b ? Object.entries(b.stocks).filter(([, n]) => n > 0) : [];

  return (
    <div className="wallet-wrap" ref={ref}>
      {!wallet.address ? (
        <motion.button className="wallet-btn" onClick={() => void wallet.connect()} whileTap={{ scale: 0.97 }} disabled={wallet.connecting}>
          {wallet.connecting ? "Check your wallet…" : "Connect wallet"}
        </motion.button>
      ) : (
        <button className="wallet-chip" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <span className="avatar" aria-hidden="true" style={{ background: `hsl(${parseInt(wallet.address.slice(2, 6), 16) % 360} 55% 55%)` }} />
          <span className="num">{short(wallet.address)}</span>
          {b && <span className="muted num">{b.usd.toLocaleString("en-US", { maximumFractionDigits: 0 })} cbUSD</span>}
        </button>
      )}
      <AnimatePresence>
        {wallet.choices && (
          <motion.div className="wallet-menu" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={SPRING.snappy}>
            <p className="menu-title">Choose a wallet</p>
            {wallet.choices.map((w) => (
              <button key={w.id} className="wallet-choice" onClick={() => void wallet.connectWith(w)}>
                {w.icon ? <img src={w.icon} alt="" width={22} height={22} /> : <span className="avatar" aria-hidden="true" />}
                {w.name}
              </button>
            ))}
          </motion.div>
        )}
        {open && wallet.address && (
          <motion.div className="wallet-menu" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={SPRING.snappy}>
            <dl className="details">
              <div><dt>Hedera account</dt><dd>{wallet.account ? <a href={`https://hashscan.io/${network}/account/${wallet.account}`} target="_blank" rel="noreferrer">{wallet.account}</a> : <span className="muted">not created yet</span>}</dd></div>
              <div><dt>cbUSD</dt><dd className="num">{b ? b.usd.toFixed(2) : "—"}</dd></div>
              <div><dt>Vault shares</dt><dd className="num">{b ? b.lpShares.toFixed(4) : "—"}</dd></div>
              {held.map(([s, n]) => <div key={s}><dt>m{s}</dt><dd className="num">{n.toFixed(6)}</dd></div>)}
              <div><dt>HBAR for fees</dt><dd className="num">{b ? b.hbar.toFixed(2) : "—"}</dd></div>
            </dl>
            {wallet.me?.canFund && (
              <button className="btn-secondary" onClick={() => void wallet.fund()} disabled={wallet.funding}>
                {wallet.funding ? "Sending…" : `Get ${wallet.cfg?.fund?.usd.toLocaleString("en-US") ?? "1,000"} test cbUSD`}
              </button>
            )}
            <button className="btn-secondary" onClick={() => { setOpen(false); wallet.disconnect(); }}>Disconnect</button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
