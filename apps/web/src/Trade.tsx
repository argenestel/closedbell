import { Command } from "cmdk";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { api, ApiError, type Job, type OrderInput, type Preview, type SessionReport } from "./api";
import { ACTION, age, duration, etTime, hbar, sentence } from "./format";
import { Num, press, Segmented, Shimmer, SPRING, USD } from "./motion";
import { Modal, Pill, TokenIcon } from "./ui";

const LIMITS = [
  { value: "25", label: "0.25%" },
  { value: "50", label: "0.50%" },
  { value: "100", label: "1.00%" },
];
const newOrderId = () => `cb-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** catalog: token-command — keyboard-first picker, ⌘K from anywhere on the page. */
function TokenCommand({ open, onOpenChange, reports, onPick }: { open: boolean; onOpenChange: (o: boolean) => void; reports: SessionReport[]; onPick: (s: string) => void }) {
  const [active, setActive] = useState("");
  return (
    <Command.Dialog open={open} onOpenChange={onOpenChange} label="Select a stock token" value={active} onValueChange={setActive} className="cmdk">
      <div className="cmdk-head">
        <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="9" cy="9" r="5.5" stroke="currentColor" strokeWidth="1.7" fill="none" /><path d="M13.2 13.2L17 17" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
        <Command.Input placeholder="Search stock tokens" autoFocus />
        <kbd>esc</kbd>
      </div>
      <Command.List>
        <Command.Empty>No stock token matches that.</Command.Empty>
        <Command.Group heading="Stock tokens on Hedera testnet">
          {reports.map((r) => {
            const prev = r.reference.previousClose;
            const ch = prev ? ((r.reference.price - prev) / prev) * 100 : null;
            return (
              <Command.Item
                key={r.symbol}
                value={`${r.symbol} m${r.symbol}`}
                onSelect={() => {
                  onPick(r.symbol);
                  onOpenChange(false);
                }}
              >
                {active.toLowerCase() === `${r.symbol} m${r.symbol}`.toLowerCase() && <motion.span layoutId="cmdk-active" className="cmdk-active" transition={SPRING.snappy} />}
                <TokenIcon symbol={r.symbol} size={34} mock />
                <span className="cmdk-name">
                  <b>m{r.symbol}</b>
                  <small>{r.cashOpen ? <><i className="live-dot is-live" /> Exchange open</> : <><i className="live-dot" /> Exchange closed</>}</small>
                </span>
                <span className="cmdk-px">
                  <b className="num">${r.reference.price.toFixed(2)}</b>
                  {ch != null && <small className={ch >= 0 ? "up" : "down"}>{ch >= 0 ? "+" : ""}{ch.toFixed(2)}%</small>}
                </span>
              </Command.Item>
            );
          })}
        </Command.Group>
      </Command.List>
    </Command.Dialog>
  );
}

function HireFlow({ open, order, feeHbar, payTo, network, onDone, onClose }: {
  open: boolean;
  order: OrderInput;
  feeHbar: number;
  payTo: string | null;
  network: string;
  onDone: (j: Job) => void;
  onClose: () => void;
}) {
  const [id, setId] = useState(newOrderId);
  const [txId, setTxId] = useState("");
  const [payer, setPayer] = useState("");
  const [busy, setBusy] = useState(false);
  const memo = `closedbell:${id}`;

  useEffect(() => {
    if (open) {
      setId(newOrderId());
      setTxId("");
    }
  }, [open]);

  async function submit() {
    setBusy(true);
    try {
      const job = await api.assess({ ...order, id, customer: payer || txId.split(/[@-]/)[0] || "unknown" }, txId.trim());
      toast.success("Order submitted", { description: `${ACTION[job.final.chosen.kind].label} on m${job.mandate.symbol}. Signed and logged.` });
      onDone(job);
    } catch (e) {
      toast.error("Payment not accepted", { description: e instanceof ApiError ? sentence(e.message) : String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="Hire the desk" onClose={onClose}>
      <ol className="hire-steps">
        <li>
          <p className="step-title">Send {hbar(feeHbar)} from your wallet</p>
          <div className="kv"><span>To</span><code>{payTo ?? "Desk account not funded yet"}</code></div>
          <div className="kv">
            <span>Memo</span>
            <code>{memo}</code>
            <motion.button className="chip" {...press} onClick={() => { void navigator.clipboard?.writeText(memo); toast("Memo copied"); }}>Copy</motion.button>
          </div>
          <p className="hint">Hedera {network}. The memo must match exactly and the payment must be under 15 minutes old.</p>
        </li>
        <li>
          <p className="step-title">Paste the transaction ID</p>
          <input className="field" placeholder="0.0.12345@1765000000.123456789" value={txId} onChange={(e) => setTxId(e.target.value)} />
          <input className="field" placeholder="Your account ID (optional)" value={payer} onChange={(e) => setPayer(e.target.value)} />
        </li>
      </ol>
      <motion.button className="btn-primary" {...press} disabled={!txId.trim() || busy || !payTo} onClick={submit}>
        {busy ? <Shimmer>Checking payment on Hedera</Shimmer> : payTo ? "Submit order" : "Waiting for desk funding"}
      </motion.button>
    </Modal>
  );
}

export function Trade({ reports, feeHbar, payTo, network, onJob, onOpenScenarios }: {
  reports: SessionReport[];
  feeHbar: number;
  payTo: string | null;
  network: string;
  onJob: (j: Job) => void;
  onOpenScenarios: () => void;
}) {
  const [symbol, setSymbol] = useState("AAPL");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("100");
  const [limit, setLimit] = useState("100");
  const [picking, setPicking] = useState(false);
  const [settings, setSettings] = useState(false);
  const [hiring, setHiring] = useState(false);
  const [flips, setFlips] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [previewErr, setPreviewErr] = useState<string | null>(null);

  const notional = Number(amount);
  const valid = Number.isFinite(notional) && notional > 0 && notional <= 10_000;
  const order: OrderInput = useMemo(() => ({ symbol, side, notionalUsd: notional, maxPremiumBps: Number(limit) }), [symbol, side, notional, limit]);
  const debounced = useDebounced(order, 300);
  const report = reports.find((r) => r.symbol === symbol);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPicking((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!(debounced.notionalUsd > 0 && debounced.notionalUsd <= 10_000)) return;
    let live = true;
    setLoading(true);
    api
      .preview(debounced)
      .then((p) => live && (setPreview(p), setPreviewErr(null)))
      .catch((e) => live && setPreviewErr(e instanceof Error ? e.message : String(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [debounced]);

  const d = preview?.decision;
  const a = d ? ACTION[d.chosen.kind] : null;
  const tokens = preview ? notional / preview.market.tokenPrice : 0;
  const nextOpen = preview?.market.nextCashOpen;
  const flip = () => {
    setSide((s) => (s === "buy" ? "sell" : "buy"));
    setFlips((f) => f + 1);
  };

  return (
    <div className="trade">
      <div className="trade-card">
        <header className="trade-head">
          <Segmented label="Order side" value={side} onChange={(v) => { if (v !== side) flip(); }} options={[{ value: "buy", label: "Buy" }, { value: "sell", label: "Sell" }]} />
          <div className="settings-wrap">
            <button className={`icon-btn${settings ? " is-on" : ""}`} aria-label="Price limit" aria-expanded={settings} onClick={() => setSettings((s) => !s)}>
              <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M4 6h8M15 6h1M4 14h1M8 14h8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /><circle cx="13.5" cy="6" r="1.8" stroke="currentColor" strokeWidth="1.6" fill="none" /><circle cx="6.5" cy="14" r="1.8" stroke="currentColor" strokeWidth="1.6" fill="none" /></svg>
            </button>
            <AnimatePresence>
              {settings && (
                <motion.div className="popover" initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: 0.98 }} transition={SPRING.snappy} style={{ transformOrigin: "top right" }}>
                  <p className="pop-title">Price limit</p>
                  <p className="hint">The most over fair value the desk may pay, or under it when selling.</p>
                  <Segmented label="Price limit" size="sm" value={limit} onChange={setLimit} options={LIMITS} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </header>

        <div className="panel">
          <p className="panel-label">{side === "buy" ? "You pay" : "You sell"}</p>
          <div className="panel-row">
            <input className="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} aria-label="Order amount in US dollars" />
            <span className="token-chip static"><span className="usd-mark">$</span>USD</span>
          </div>
          <p className="panel-foot">{valid ? "Up to $10,000 per order" : "Enter an amount up to $10,000"}</p>
        </div>

        <div className="flip-wrap">
          <motion.button className="flip" onClick={flip} aria-label={side === "buy" ? "Switch to selling" : "Switch to buying"} animate={{ rotate: flips * 180 }} transition={SPRING.snappy} whileTap={{ scale: 0.92 }}>
            <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M10 4v12m0 0l-4-4m4 4l4-4" stroke="currentColor" strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </motion.button>
        </div>

        <div className="panel">
          <p className="panel-label">{side === "buy" ? "You receive about" : "Worth about"}</p>
          <div className="panel-row">
            <span className={`amount out${loading ? " is-stale" : ""}`}>
              {side === "buy" ? <Num value={tokens} format={{ maximumFractionDigits: 4, minimumFractionDigits: 4 }} /> : <Num value={valid ? notional : 0} format={USD} />}
            </span>
            <motion.button className="token-chip" onClick={() => setPicking(true)} {...press}>
              <TokenIcon symbol={symbol} size={26} mock />
              m{symbol}
              <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M5 8l5 5 5-5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" /></svg>
            </motion.button>
          </div>
          <p className="panel-foot">
            <span>{report ? <>Stock at <Num value={report.reference.price} format={USD} />, {report.cashOpen ? "live" : `last traded ${age(report.reference.ageSec)} ago`}</> : "Loading price…"}</span>
            <kbd className="kbd-hint">⌘K</kbd>
          </p>
        </div>

        <motion.div layout transition={SPRING.panel} className="verdict-wrap" aria-live="polite">
          <AnimatePresence mode="popLayout" initial={false}>
            {loading && !preview ? (
              <motion.p key="loading" className="verdict verdict-idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <Shimmer>Checking the market</Shimmer>
              </motion.p>
            ) : d && a ? (
              <motion.div
                key={`${d.chosen.kind}-${d.chosen.fraction}`}
                className={`verdict verdict-${a.tone}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={SPRING.panel}
              >
                <div className="verdict-top">
                  <span className="verdict-label">{loading ? <Shimmer>Re-checking</Shimmer> : "The desk would"}</span>
                  <Pill tone={a.tone}>{a.label}{d.chosen.fraction > 0 && d.chosen.fraction < 1 ? ` ${Math.round(d.chosen.fraction * 100)}%` : ""}</Pill>
                </div>
                <p className="verdict-why">{sentence(d.rationale)}.</p>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </motion.div>
        {previewErr && <p className="form-error">Preview unavailable. {previewErr}</p>}

        {preview && d && (
          <dl className="details">
            <div><dt>Exchange</dt><dd>{preview.market.cashOpen ? <span className="up">Open</span> : <>Closed{nextOpen ? `, opens in ${duration(Date.parse(nextOpen) - Date.now())}` : ""}</>}</dd></div>
            <div><dt>Fair value</dt><dd><Num value={d.fairValuePerToken} format={USD} /></dd></div>
            <div><dt>Token price</dt><dd><Num value={preview.market.tokenPrice} format={USD} /></dd></div>
            <div><dt>Price limit</dt><dd className="num">{(preview.capBps / 100).toFixed(2)}%</dd></div>
            <div><dt>Desk fee</dt><dd className="num">{hbar(preview.feeHbar)}</dd></div>
            {nextOpen && <div><dt>Next open</dt><dd>{etTime(nextOpen)}</dd></div>}
          </dl>
        )}

        <motion.button className="btn-primary" disabled={!valid} onClick={() => setHiring(true)} {...press}>
          {valid ? `Hire the desk for ${hbar(feeHbar)}` : "Enter an amount"}
        </motion.button>
        <p className="fineprint">
          Free preview from the rule policy. Paid orders add Claude's judgment, a signed answer and a record on Hedera.{" "}
          <button className="link" onClick={onOpenScenarios}>Try a demo</button>
        </p>
      </div>

      <TokenCommand open={picking} onOpenChange={setPicking} reports={reports} onPick={setSymbol} />
      <HireFlow
        open={hiring}
        order={order}
        feeHbar={feeHbar}
        payTo={payTo}
        network={network}
        onClose={() => setHiring(false)}
        onDone={(j) => {
          setHiring(false);
          onJob(j);
        }}
      />
    </div>
  );
}
