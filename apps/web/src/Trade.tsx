import { useEffect, useMemo, useState } from "react";
import { api, ApiError, type Job, type OrderInput, type Preview, type SessionReport } from "./api";
import { ACTION, age, duration, etTime, hbar, sentence, usd } from "./format";
import { Modal, Pill, TokenIcon } from "./ui";

const LIMITS = [25, 50, 100];
const newOrderId = () => `cb-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function TokenSelect({ reports, onPick, onClose }: { reports: SessionReport[]; onPick: (s: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const list = reports.filter((r) => r.symbol.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal title="Select a stock token" onClose={onClose}>
      <input className="search" placeholder="Search name or ticker" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <ul className="token-list">
        {list.map((r) => (
          <li key={r.symbol}>
            <button onClick={() => { onPick(r.symbol); onClose(); }}>
              <TokenIcon symbol={r.symbol} size={36} mock />
              <span className="token-list-name">
                <b>m{r.symbol}</b>
                <small>{r.symbol} stock token (testnet mock)</small>
              </span>
              <span className="token-list-px">
                <b>{usd(r.reference.price)}</b>
                <small className={r.cashOpen ? "pos" : "muted"}>{r.cashOpen ? "Market open" : "Market closed"}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function HireFlow({
  order,
  feeHbar,
  payTo,
  network,
  onDone,
  onClose,
}: {
  order: OrderInput;
  feeHbar: number;
  payTo: string | null;
  network: string;
  onDone: (j: Job) => void;
  onClose: () => void;
}) {
  const [id] = useState(newOrderId);
  const [txId, setTxId] = useState("");
  const [payer, setPayer] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const memo = `closedbell:${id}`;

  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      const job = await api.assess({ ...order, id, customer: payer || txId.split(/[@-]/)[0] || "unknown" }, txId.trim());
      onDone(job);
    } catch (e) {
      setErr(e instanceof ApiError ? sentence(e.message) : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Hire the desk" onClose={onClose}>
      <ol className="hire-steps">
        <li>
          <p className="step-title">Send {hbar(feeHbar)} from your wallet</p>
          <div className="kv">
            <span>To</span>
            <code>{payTo ?? "Desk account not funded yet"}</code>
          </div>
          <div className="kv">
            <span>Memo</span>
            <code>{memo}</code>
            <button className="chip" onClick={() => navigator.clipboard?.writeText(memo)}>Copy</button>
          </div>
          <p className="hint">Hedera {network}. The memo must match exactly, and the payment must be less than 15 minutes old.</p>
        </li>
        <li>
          <p className="step-title">Paste the transaction ID</p>
          <input className="field" placeholder="0.0.12345@1765000000.123456789" value={txId} onChange={(e) => setTxId(e.target.value)} />
          <input className="field" placeholder="Your account ID (optional)" value={payer} onChange={(e) => setPayer(e.target.value)} />
        </li>
      </ol>
      {err && <p className="form-error">{err}</p>}
      <button className="btn-primary" disabled={!txId.trim() || busy || !payTo} onClick={submit}>
        {busy ? "Checking payment…" : "Submit order"}
      </button>
    </Modal>
  );
}

export function Trade({
  reports,
  feeHbar,
  payTo,
  network,
  onJob,
  onOpenScenarios,
}: {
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
  const [limit, setLimit] = useState(100);
  const [picking, setPicking] = useState(false);
  const [settings, setSettings] = useState(false);
  const [hiring, setHiring] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const notional = Number(amount);
  const valid = Number.isFinite(notional) && notional > 0 && notional <= 10_000;
  const order: OrderInput = useMemo(() => ({ symbol, side, notionalUsd: notional, maxPremiumBps: limit }), [symbol, side, notional, limit]);
  const debounced = useDebounced(order, 350);
  const report = reports.find((r) => r.symbol === symbol);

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
  const tokens = preview?.tokensOut ?? (preview ? notional / preview.market.tokenPrice : null);
  const nextOpen = preview?.market.nextCashOpen;

  return (
    <div className="trade">
      <div className="trade-card">
        <header className="trade-head">
          <div className="seg" role="tablist" aria-label="Side">
            <button role="tab" aria-selected={side === "buy"} onClick={() => setSide("buy")}>Buy</button>
            <button role="tab" aria-selected={side === "sell"} onClick={() => setSide("sell")}>Sell</button>
          </div>
          <div className="settings-wrap">
            <button className="icon-btn" aria-label="Order settings" aria-expanded={settings} onClick={() => setSettings((s) => !s)}>
              <svg viewBox="0 0 20 20" width="18" height="18"><path d="M10 6.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zm7.4 4.6l-1.6-.3a6 6 0 00-.6-1.4l.9-1.4-1.6-1.6-1.4.9a6 6 0 00-1.4-.6L11.4 3H8.6l-.3 1.6a6 6 0 00-1.4.6l-1.4-.9-1.6 1.6.9 1.4a6 6 0 00-.6 1.4L2.6 9v2.8l1.6.3c.1.5.3 1 .6 1.4l-.9 1.4 1.6 1.6 1.4-.9c.4.3.9.5 1.4.6l.3 1.6h2.8l.3-1.6c.5-.1 1-.3 1.4-.6l1.4.9 1.6-1.6-.9-1.4c.3-.4.5-.9.6-1.4l1.6-.3V11.1z" fill="currentColor" /></svg>
            </button>
            {settings && (
              <div className="popover">
                <p className="pop-title">Price limit</p>
                <p className="hint">The most above fair value the desk may pay (or below, when selling).</p>
                <div className="chips">
                  {LIMITS.map((l) => (
                    <button key={l} className={`chip${limit === l ? " is-on" : ""}`} onClick={() => setLimit(l)}>{(l / 100).toFixed(2)}%</button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </header>

        <div className="panel">
          <p className="panel-label">{side === "buy" ? "You spend" : "You sell"}</p>
          <div className="panel-row">
            <input
              className="amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
              aria-label="Order amount in US dollars"
            />
            <span className="token-chip static"><span className="usd-mark">$</span>USD</span>
          </div>
          <p className="panel-foot">{valid ? "Max $10,000 per order" : "Enter an amount up to $10,000"}</p>
        </div>

        <div className="panel-divider" aria-hidden="true">
          <span>
            <svg viewBox="0 0 20 20" width="16" height="16"><path d="M10 4v12m0 0l-4-4m4 4l4-4" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
        </div>

        <div className="panel">
          <p className="panel-label">{side === "buy" ? "You get about" : "Worth about"}</p>
          <div className="panel-row">
            <span className={`amount out${loading ? " is-loading" : ""}`}>
              {side === "buy" ? (tokens != null ? tokens.toFixed(4) : "0") : valid && preview ? usd(notional) : "0"}
            </span>
            <button className="token-chip" onClick={() => setPicking(true)}>
              <TokenIcon symbol={symbol} size={24} mock />
              m{symbol}
              <svg viewBox="0 0 20 20" width="14" height="14"><path d="M5 8l5 5 5-5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" /></svg>
            </button>
          </div>
          <p className="panel-foot">
            {report ? <>Stock {usd(report.reference.price)}, {report.cashOpen ? "live" : `last price ${age(report.reference.ageSec)} ago`}</> : "Loading price…"}
          </p>
        </div>

        {preview && d && a && (
          <div className={`verdict verdict-${a.tone}`}>
            <div className="verdict-top">
              <span className="verdict-label">The desk would</span>
              <Pill tone={a.tone}>{a.label}{d.chosen.fraction > 0 && d.chosen.fraction < 1 ? ` ${Math.round(d.chosen.fraction * 100)}%` : ""}</Pill>
            </div>
            <p className="verdict-why">{sentence(d.rationale)}.</p>
          </div>
        )}
        {previewErr && <p className="form-error">Preview unavailable: {previewErr}</p>}

        {preview && (
          <dl className="details">
            <div><dt>Market</dt><dd>{preview.market.cashOpen ? <span className="pos">Open</span> : <>Closed{nextOpen ? `, opens in ${duration(Date.parse(nextOpen) - Date.now())}` : ""}</>}</dd></div>
            <div><dt>Fair value</dt><dd className="num">{usd(d!.fairValuePerToken)}</dd></div>
            <div><dt>Token price</dt><dd className="num">{usd(preview.market.tokenPrice)}</dd></div>
            <div><dt>Price limit</dt><dd className="num">{(preview.capBps / 100).toFixed(2)}%</dd></div>
            <div><dt>Desk fee</dt><dd className="num">{hbar(preview.feeHbar)}</dd></div>
            {nextOpen && <div><dt>Next open</dt><dd>{etTime(nextOpen)}</dd></div>}
          </dl>
        )}

        <button className="btn-primary" disabled={!valid} onClick={() => setHiring(true)}>
          {valid ? `Hire desk for ${hbar(feeHbar)}` : "Enter an amount"}
        </button>
        <p className="fineprint">
          The preview is free and uses the rule policy. A paid order gets Claude's judgment, a signed answer, and a record on Hedera.{" "}
          <button className="link" onClick={onOpenScenarios}>Try a demo scenario</button>
        </p>
      </div>

      {picking && <TokenSelect reports={reports} onPick={setSymbol} onClose={() => setPicking(false)} />}
      {hiring && (
        <HireFlow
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
      )}
    </div>
  );
}
