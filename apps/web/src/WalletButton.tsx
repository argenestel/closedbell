import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, type AccountView } from "./api";
import { SPRING } from "./motion";
import { connectWallet, disconnectWallet, restoreWallet, WC_PROJECT_ID } from "./wallet";

export function useWallet() {
  const [account, setAccount] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  useEffect(() => {
    void restoreWallet().then((a) => a && setAccount(a));
  }, []);
  async function connect() {
    if (!WC_PROJECT_ID) {
      toast("Wallet connection isn't configured", { description: "Set VITE_WALLETCONNECT_PROJECT_ID to connect HashPack." });
      return;
    }
    setConnecting(true);
    try {
      setAccount(await connectWallet());
    } catch (e) {
      toast.error("Couldn't connect", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setConnecting(false);
    }
  }
  async function disconnect() {
    await disconnectWallet().catch(() => {});
    setAccount(null);
  }
  return { account, connecting, connect, disconnect };
}

export function WalletButton({ wallet, refreshKey, testAccount }: { wallet: ReturnType<typeof useWallet>; refreshKey: number; testAccount: string | null }) {
  const [open, setOpen] = useState(false);
  const [bal, setBal] = useState<AccountView | null>(null);
  const [dripping, setDripping] = useState(false);

  useEffect(() => {
    if (!wallet.account) return setBal(null);
    let live = true;
    const load = () => api.account(wallet.account!).then((b) => live && setBal(b)).catch(() => {});
    void load();
    const t = setInterval(load, 15_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [wallet.account, refreshKey]);

  if (!wallet.account && !WC_PROJECT_ID) {
    // No wallet connection on this deployment: say which account trades settle from instead of showing a dead button.
    return testAccount ? (
      <span className="account-chip" title="This testnet deployment has no wallet connection; trades settle from this test account.">
        <span>Test account</span> <span className="num" style={{ color: "var(--text)" }}>{testAccount}</span>
      </span>
    ) : null;
  }

  if (!wallet.account) {
    return (
      <motion.button className="wallet-btn" onClick={wallet.connect} whileTap={{ scale: 0.97 }} disabled={wallet.connecting}>
        {wallet.connecting ? "Connecting…" : "Connect wallet"}
      </motion.button>
    );
  }

  async function faucet() {
    setDripping(true);
    const r = await api.faucet(wallet.account!);
    setDripping(false);
    if (r.ok) toast.success(`Sent ${r.usd} test cbUSD`, { description: "It's in your wallet now.", action: r.hashscan ? { label: "HashScan", onClick: () => window.open(r.hashscan, "_blank", "noopener") } : undefined });
    else toast.error("Faucet", { description: r.reason });
    void api.account(wallet.account!).then(setBal).catch(() => {});
  }

  const held = bal ? Object.entries(bal.stocks).filter(([, n]) => n > 0) : [];
  return (
    <div className="wallet-wrap">
      <button className="wallet-chip" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="avatar" aria-hidden="true" />
        {wallet.account}
        {bal && <span className="muted num">{bal.usd.toFixed(0)} cbUSD</span>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="wallet-menu" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={SPRING.snappy}>
            <dl className="details">
              <div><dt>cbUSD</dt><dd className="num">{bal ? bal.usd.toFixed(2) : "…"}</dd></div>
              <div><dt>Vault shares</dt><dd className="num">{bal ? bal.lpShares.toFixed(2) : "…"}</dd></div>
              {held.map(([s, n]) => <div key={s}><dt>m{s}</dt><dd className="num">{n.toFixed(6)}</dd></div>)}
              <div><dt>HBAR</dt><dd className="num">{bal ? bal.hbar.toFixed(2) : "…"}</dd></div>
            </dl>
            <button className="btn-secondary" onClick={faucet} disabled={dripping}>{dripping ? "Sending…" : "Get 1,000 test cbUSD"}</button>
            <button className="btn-secondary" onClick={() => { setOpen(false); void wallet.disconnect(); }}>Disconnect</button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
