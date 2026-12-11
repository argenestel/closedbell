/**
 * Event-risk analyst — the LLM part of the dealer.
 *
 * The quote engine prices *ordinary* staleness from volatility and time. It cannot know that NVDA
 * reports earnings after tonight's close, that a stock was halted, or that a headline just broke.
 * Every ANALYST_INTERVAL_MIN the analyst reads upcoming earnings (Nasdaq calendar) and fresh
 * headlines (Google News) and asks a panel of LLMs (DeepSeek, Qwen, GLM, and Grok when XAI_API_KEY is set; any OpenAI-compatible
 * endpoint) to rate event risk per symbol. The desk acts on the highest rating at least half of the
 * models that answered back, so one model alone can't widen or pause a price; every model's call is kept.
 *
 * Guardrails (enforced here, not trusted to the model):
 *   - it can only widen or pause, never tighten;
 *   - extra width is capped per risk level; pause needs risk "high" and expires on its own;
 *   - unknown symbols and malformed answers are dropped; on failure the last view stands until it
 *     expires, then the desk falls back to the plain quote model;
 *   - every change is published to the HCS decision topic with the model name and its reason.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { env } from "../config.js";
import { publish } from "../base/notes.js";
import { sessionReport } from "../market/clocks.js";
import { SYMBOLS, type Symbol } from "../market/reference.js";
import { recordPnlCost } from "./pnl.js";

export type RiskLevel = "none" | "low" | "elevated" | "high";
export const MAX_EXTRA_BPS: Record<RiskLevel, number> = { none: 0, low: 20, elevated: 60, high: 150 };

/** One model's call on one stock. */
export interface Vote { model: string; label: string; risk: RiskLevel; extraBps: number; pause: boolean; reason: string }

export interface AnalystView {
  symbol: Symbol;
  risk: RiskLevel;
  extraBps: number;
  pause: boolean;
  reason: string;
  at: string;
  expiresAt: string;
  model: string;
  /** The panel: every model's call, how many rated it exactly this level, and how many answered. */
  votes?: Vote[];
  agree?: number;
  of?: number;
}

export interface AnalystRun {
  at: string;
  ok: boolean;
  model: string;
  latencyMs: number;
  error?: string;
  inputs?: { headlines: number; earnings: number };
  hcsTxIds?: string[];
  panel?: { model: string; label: string; ok: boolean; latencyMs: number; error?: string }[];
}

interface State { views: Partial<Record<Symbol, AnalystView>>; runs: AnalystRun[] }

const DATA = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/analyst.json");
let state: State = load();

function load(): State {
  try {
    if (existsSync(DATA)) return JSON.parse(readFileSync(DATA, "utf8")) as State;
  } catch {}
  return { views: {}, runs: [] };
}
function save() {
  mkdirSync(dirname(DATA), { recursive: true });
  const tmp = `${DATA}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, DATA);
}

/* ---------------- inputs ---------------- */

const UA = "Mozilla/5.0 (compatible; OffStock/0.1)";

export interface Headline { title: string; source: string; ageHours: number }

function decode(s: string) {
  return s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}

export function parseRss(xml: string, now = Date.now()): Headline[] {
  const items = xml.split("<item>").slice(1);
  return items.map((it) => {
    const title = decode(it.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "");
    const source = decode(it.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] ?? "");
    const pub = Date.parse(it.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ?? "");
    return { title: title.slice(0, 160), source: source.slice(0, 40), ageHours: Number.isFinite(pub) ? Math.round(((now - pub) / 3_600_000) * 10) / 10 : 99 };
  }).filter((h) => h.title).sort((a, b) => a.ageHours - b.ageHours);
}

async function headlines(symbol: Symbol): Promise<Headline[]> {
  const q = encodeURIComponent(`${symbol} stock when:2d`);
  const res = await fetch(`https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return [];
  return parseRss(await res.text()).slice(0, 6);
}

export interface Earnings { date: string; time: "before-open" | "after-close" | "unknown" }
let earningsCache: { day: string; map: Partial<Record<Symbol, Earnings>> } | undefined;

function nyDate(d: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
}

async function upcomingEarnings(now = new Date()): Promise<Partial<Record<Symbol, Earnings>>> {
  const today = nyDate(now);
  if (earningsCache?.day === today) return earningsCache.map;
  const map: Partial<Record<Symbol, Earnings>> = {};
  for (let i = 0; i < 8; i++) {
    const d = new Date(now.getTime() + i * 86_400_000);
    const dow = new Date(`${nyDate(d)}T12:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const date = nyDate(d);
    try {
      const res = await fetch(`https://api.nasdaq.com/api/calendar/earnings?date=${date}`, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) continue;
      const body = (await res.json()) as { data?: { rows?: { symbol: string; time: string }[] | null } };
      for (const r of body.data?.rows ?? []) {
        if ((SYMBOLS as readonly string[]).includes(r.symbol) && !map[r.symbol as Symbol]) {
          map[r.symbol as Symbol] = { date, time: r.time === "time-pre-market" ? "before-open" : r.time === "time-after-hours" ? "after-close" : "unknown" };
        }
      }
    } catch {}
  }
  earningsCache = { day: today, map };
  return map;
}

/* ---------------- model ---------------- */

const Answer = z.object({
  symbols: z.array(z.object({
    symbol: z.string(),
    risk: z.enum(["none", "low", "elevated", "high"]),
    extraBps: z.coerce.number(),
    pause: z.boolean().optional().default(false),
    reason: z.string(),
  })),
});
export type RawAnswer = z.input<typeof Answer>;

/** Turns whatever the model said into bounded views. Pure; exported for tests. */
export function applyGuardrails(raw: unknown, model: string, now = new Date(), ttlMin = viewTtlMin()): AnalystView[] {
  const parsed = Answer.safeParse(raw);
  if (!parsed.success) throw new Error("analyst answer did not match the schema");
  const seen = new Set<string>();
  const out: AnalystView[] = [];
  for (const s of parsed.data.symbols) {
    let symbol = s.symbol.toUpperCase().trim();
    if (!(SYMBOLS as readonly string[]).includes(symbol) && (SYMBOLS as readonly string[]).includes(symbol.slice(1))) symbol = symbol.slice(1); // "mAAPL"
    if (!(SYMBOLS as readonly string[]).includes(symbol) || seen.has(symbol)) continue;
    seen.add(symbol);
    const extra = Number.isFinite(s.extraBps) ? Math.round(Math.max(0, Math.min(MAX_EXTRA_BPS[s.risk], s.extraBps))) : 0;
    out.push({
      symbol: symbol as Symbol,
      risk: s.risk,
      extraBps: s.risk === "none" ? 0 : extra,
      pause: s.risk === "high" && s.pause === true,
      reason: s.reason.replace(/\s+/g, " ").trim().slice(0, 200) || "no reason given",
      at: now.toISOString(),
      expiresAt: new Date(now.getTime() + ttlMin * 60_000).toISOString(),
      model,
    });
  }
  return out;
}

function viewTtlMin() {
  return Math.max(90, env.ANALYST_INTERVAL_MIN * 3);
}

const SYSTEM = `You are the event-risk analyst for OffStock, an automated dealer that quotes tokenized US stocks 24/7 on Base.
The dealer already charges for ordinary price drift while the exchange is closed (volatility x time). Your only job is to flag
EXTRA risk the volatility model cannot see: earnings before the next open or within the next session, trading halts, splits,
dividends, index changes, mergers, regulatory actions, guidance cuts, macro events (CPI, FOMC) for index ETFs, or a breaking
headline likely to move the stock several percent at the next open.

Rate each symbol:
- none: nothing beyond normal news flow (extraBps 0)
- low: minor scheduled or soft news (extraBps up to 20)
- elevated: earnings or a material event before/at the next open (extraBps up to 60)
- high: a halt, a confirmed corporate action affecting units, or a shock headline (extraBps up to 150)
Set pause=true only for high risk where the fair price is genuinely unknowable (halt, split/units change pending, extreme shock).
Be conservative: most symbols on most days are "none". Old or generic headlines (analyst notes, "stocks to watch") are not events.
reason: one short sentence a trader can verify, citing the specific headline or date. No speculation beyond the inputs.
Respond with JSON only: {"symbols":[{"symbol":"NVDA","risk":"none","extraBps":0,"pause":false,"reason":"..."}]} covering every symbol given.`;

type Usage = { prompt_tokens?: number; completion_tokens?: number };
type Provider = { baseUrl: string; apiKey: string; model: string; inPerM: number; outPerM: number };

function primary(): Provider | null {
  return env.LLM_API_KEY ? { baseUrl: env.LLM_BASE_URL, apiKey: env.LLM_API_KEY, model: env.LLM_MODEL, inPerM: env.LLM_USD_PER_MTOK_IN, outPerM: env.LLM_USD_PER_MTOK_OUT } : null;
}

function grok(): Provider | null {
  const apiKey = env.XAI_API_KEY ?? env.GROK_API_KEY;
  return apiKey ? { baseUrl: env.XAI_BASE_URL, apiKey, model: env.XAI_MODEL, inPerM: env.XAI_USD_PER_MTOK_IN, outPerM: env.XAI_USD_PER_MTOK_OUT } : null;
}

const add = (list: Provider[], p: Provider | null) => { if (p && !list.some((x) => x.model === p.model)) list.push(p); };

/** The fallback chain for single calls (position agent): primary, the configured fallback, the panel's other models, then Grok. */
export function providers(): Provider[] {
  const list: Provider[] = [];
  const p = primary();
  add(list, p);
  if (env.LLM_FALLBACK_API_KEY && env.LLM_FALLBACK_BASE_URL && env.LLM_FALLBACK_MODEL) {
    add(list, { baseUrl: env.LLM_FALLBACK_BASE_URL, apiKey: env.LLM_FALLBACK_API_KEY, model: env.LLM_FALLBACK_MODEL, inPerM: env.LLM_FALLBACK_USD_PER_MTOK_IN, outPerM: env.LLM_FALLBACK_USD_PER_MTOK_OUT });
  }
  if (p) for (const model of env.LLM_PANEL_MODELS.split(",").map((m) => m.trim()).filter(Boolean)) add(list, { ...p, model });
  add(list, grok());
  return list;
}

/** The analyst panel: the primary model, the extra models on the same provider, then Grok. */
export function panel(): Provider[] {
  const list: Provider[] = [];
  const p = primary();
  add(list, p);
  if (p) for (const model of env.LLM_PANEL_MODELS.split(",").map((m) => m.trim()).filter(Boolean)) add(list, { ...p, model });
  add(list, grok());
  return list;
}

const BRAND: Record<string, string> = { deepseek: "DeepSeek", glm: "GLM", gpt: "GPT", grok: "Grok", qwen: "Qwen", claude: "Claude", kimi: "Kimi" };
/** "deepseek-v4.1-flash" -> "DeepSeek V4.1 Flash", "qwen4-max" -> "Qwen 4 Max". */
export function modelLabel(id: string): string {
  return (id.split("/").pop() ?? id)
    .split("-")
    .flatMap((w) => { const m = /^([a-z]+)(\d[\d.]*)$/i.exec(w); return m && BRAND[m[1].toLowerCase()] ? [m[1], m[2]] : [w]; })
    .map((w) => BRAND[w.toLowerCase()] ?? (/^v\d/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

const RANK: Record<RiskLevel, number> = { none: 0, low: 1, elevated: 2, high: 3 };
const LEVELS: RiskLevel[] = ["high", "elevated", "low", "none"];

/**
 * The panel's view of one stock: the highest risk level that at least half of the models back (with
 * two answers the more cautious one, with three the middle one). Extra width is the median of the
 * backing models, capped for that level; a pause needs half the panel to ask for it. Pure.
 */
export function combine(votes: AnalystView[], now = new Date(), ttlMin = viewTtlMin()): AnalystView {
  if (!votes.length) throw new Error("no votes");
  const need = Math.ceil(votes.length / 2);
  const level = LEVELS.find((l) => votes.filter((v) => RANK[v.risk] >= RANK[l]).length >= need) ?? "none";
  const backing = votes.filter((v) => RANK[v.risk] >= RANK[level]);
  const bps = backing.map((v) => v.extraBps).sort((a, b) => a - b);
  const median = bps.length % 2 ? bps[(bps.length - 1) / 2] : (bps[bps.length / 2 - 1] + bps[bps.length / 2]) / 2;
  const author = votes.find((v) => v.risk === level) ?? backing[0];
  return {
    symbol: author.symbol,
    risk: level,
    extraBps: level === "none" ? 0 : Math.round(Math.min(MAX_EXTRA_BPS[level], median)),
    pause: level === "high" && backing.filter((v) => v.pause).length >= need,
    reason: author.reason,
    at: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlMin * 60_000).toISOString(),
    model: author.model,
    votes: votes.map((v) => ({ model: v.model, label: modelLabel(v.model), risk: v.risk, extraBps: v.extraBps, pause: v.pause, reason: v.reason })),
    agree: votes.filter((v) => v.risk === level).length,
    of: votes.length,
  };
}

export const llmCostUsd = (usage: Usage | undefined, p: Pick<Provider, "inPerM" | "outPerM">) =>
  ((usage?.prompt_tokens ?? 0) * p.inPerM + (usage?.completion_tokens ?? 0) * p.outPerM) / 1e6;

async function callProvider(p: Provider, user: string, system: string): Promise<{ json: unknown; usage?: Usage }> {
  // Identify as ourselves, not as a generic HTTP library (OpenCode Go asks clients to).
  const headers: Record<string, string> = { "content-type": "application/json", authorization: `Bearer ${p.apiKey}`, "user-agent": "closedbell-desk/1.0" };
  if (p.baseUrl.includes("opencode.ai")) headers["x-opencode-session"] = `closedbell-analyst-${randomUUID()}`;
  if (p.baseUrl.includes("openrouter.ai")) headers["x-title"] = "OffStock";
  const res = await fetch(`${p.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers,
    // Panel models share one plan and run at once, so a slow answer gets longer than a lone call needs.
    signal: AbortSignal.timeout(150_000),
    body: JSON.stringify({
      model: p.model,
      temperature: 0.1,
      // Reasoning models (GLM especially) spend much of this on hidden thinking; eight stocks' views need the rest.
      max_tokens: 16000,
      response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { choices?: { message?: { content?: string }; finish_reason?: string }[]; usage?: Usage; error?: { message?: string } };
  if (!res.ok || body.error) throw new Error(`LLM ${res.status}: ${body.error?.message ?? "request failed"}`.slice(0, 200));
  if (body.choices?.[0]?.finish_reason === "length") throw new Error(`${p.model} ran out of output tokens before finishing`);
  const text = body.choices?.[0]?.message?.content ?? "";
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("LLM returned no JSON");
  return { json: JSON.parse(text.slice(start, end + 1)), usage: body.usage };
}

/** One call, with its token cost booked as inference. */
async function callBooked(p: Provider, user: string, system: string): Promise<unknown> {
  const { json, usage } = await callProvider(p, user, system);
  const usd = llmCostUsd(usage, p);
  if (usd > 0) recordPnlCost(`llm:${randomUUID()}`, "inference", usd);
  return json;
}

/** Calls the primary provider, then each fallback in turn until one answers. */
export async function callModel(user: string, system = SYSTEM): Promise<{ json: unknown; model: string }> {
  const list = providers();
  if (!list.length) throw new Error("LLM_API_KEY is not set");
  let lastErr: unknown;
  for (const p of list) {
    try {
      return { json: await callBooked(p, user, system), model: p.model };
    } catch (err) {
      lastErr = err;
      console.warn(`analyst: ${p.model} failed (${err instanceof Error ? err.message : String(err)})${list.indexOf(p) < list.length - 1 ? ", trying the fallback" : ""}`);
    }
  }
  throw lastErr;
}

/* ---------------- run ---------------- */

async function buildPrompt(now: Date) {
  const [earnings, reports, news] = await Promise.all([
    upcomingEarnings(now),
    Promise.all(SYMBOLS.map((s) => sessionReport(s, false, now).catch(() => null))),
    Promise.all(SYMBOLS.map((s) => headlines(s).catch(() => [] as Headline[]))),
  ]);
  const rows = SYMBOLS.map((symbol, i) => {
    const r = reports[i];
    const prev = r?.reference.previousClose;
    return {
      symbol,
      price: r?.reference.price ?? null,
      changeVsPrevClosePct: r && prev ? Math.round(((r.reference.price - prev) / prev) * 10_000) / 100 : null,
      exchangeOpen: r?.venue.open ?? null,
      deskSeesLivePrice: r?.cashOpen ?? null,
      hoursToNextLivePrice: r?.nextCashChange?.opens ? Math.round(((Date.parse(r.nextCashChange.at) - now.getTime()) / 3_600_000) * 10) / 10 : null,
      earnings: earnings[symbol] ?? null,
      headlines: news[i],
    };
  });
  const user = `Now: ${now.toISOString()} (New York date ${nyDate(now)}).\nSymbols:\n${JSON.stringify(rows)}`;
  return { user, inputs: { headlines: news.reduce((n, h) => n + h.length, 0), earnings: Object.keys(earnings).length } };
}

async function announce(v: AnalystView): Promise<string | null> {
  const votes = v.votes?.map((x) => `${x.model}:${x.risk}`).join(",").slice(0, 240);
  const res = await publish("analyst", { action: "analyst", at: v.at, symbol: v.symbol, risk: v.risk, extraBps: v.extraBps, pause: v.pause, reason: v.reason.slice(0, 180), model: v.model.slice(0, 60), ...(votes ? { votes, agree: `${v.agree}/${v.of}` } : {}) });
  if (res.offline || !res.txId) return null;
  return res.txId;
}

let running: Promise<AnalystRun> | undefined;
export function runAnalyst(now = new Date()): Promise<AnalystRun> {
  running ??= analyse(now).finally(() => { running = undefined; });
  return running;
}

async function analyse(now: Date): Promise<AnalystRun> {
  const t0 = Date.now();
  const model = env.LLM_MODEL;
  const run: AnalystRun = { at: now.toISOString(), ok: false, model, latencyMs: 0 };
  try {
    const { user, inputs } = await buildPrompt(now);
    run.inputs = inputs;
    const members = panel();
    if (!members.length) throw new Error("LLM_API_KEY is not set");
    // Every model gets the same inputs at the same time; one failing doesn't hold up the rest.
    const answers = await Promise.all(members.map(async (p) => {
      const t = Date.now();
      try {
        const views = applyGuardrails(await callBooked(p, user, SYSTEM), p.model, now);
        return { p, views, latencyMs: Date.now() - t };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        console.warn(`analyst: ${p.model} failed (${error})`);
        return { p, views: null, latencyMs: Date.now() - t, error };
      }
    }));
    run.panel = answers.map((a) => ({ model: a.p.model, label: modelLabel(a.p.model), ok: !!a.views, latencyMs: a.latencyMs, ...(a.error ? { error: a.error.slice(0, 160) } : {}) }));
    const answered = answers.filter((a) => a.views);
    if (!answered.length) throw new Error(answers.map((a) => `${modelLabel(a.p.model)}: ${a.error}`).join("; ").slice(0, 300));
    run.model = answered.map((a) => a.p.model).join(", ");
    const views = SYMBOLS.flatMap((symbol) => {
      const votes = answered.flatMap((a) => a.views!.filter((v) => v.symbol === symbol));
      return votes.length ? [combine(votes, now)] : [];
    });
    const hcs: string[] = [];
    for (const v of views) {
      const prev = state.views[v.symbol];
      const changed = !prev || prev.risk !== v.risk || prev.pause !== v.pause || Math.abs(prev.extraBps - v.extraBps) >= 10 || Date.parse(prev.expiresAt) < now.getTime();
      state.views[v.symbol] = v;
      if (changed) {
        const tx = await announce(v).catch(() => null);
        if (tx) hcs.push(tx);
      }
    }
    run.ok = true;
    run.hcsTxIds = hcs;
  } catch (err) {
    run.error = err instanceof Error ? err.message : String(err);
  }
  run.latencyMs = Date.now() - t0;
  state.runs = [run, ...state.runs].slice(0, 50);
  save();
  return run;
}

/* ---------------- read side (used by the quote path) ---------------- */

function live(symbol: Symbol, now = new Date()): AnalystView | null {
  const v = state.views[symbol];
  return v && Date.parse(v.expiresAt) > now.getTime() ? v : null;
}

/** Extra half-spread for the quote engine, or undefined when there is nothing beyond normal drift. */
export function analystEventRisk(symbol: Symbol, now = new Date()): { label: string; extraBps: number } | undefined {
  const v = live(symbol, now);
  if (!v || v.extraBps <= 0) return undefined;
  return { label: `${v.reason} (AI analyst, ${v.risk})`, extraBps: v.extraBps };
}

export function analystPause(symbol: Symbol, now = new Date()): string | null {
  const v = live(symbol, now);
  return v?.pause ? `paused by the AI analyst: ${v.reason}` : null;
}

export function analystSummary(now = new Date()) {
  const members = panel();
  return {
    configured: members.length > 0,
    model: members.map((p) => modelLabel(p.model)).join(", ") || env.LLM_MODEL,
    provider: [...new Set(members.map((p) => new URL(p.baseUrl).hostname))].join(", ") || new URL(env.LLM_BASE_URL).hostname,
    panel: members.map((p) => ({ model: p.model, label: modelLabel(p.model), provider: new URL(p.baseUrl).hostname })),
    intervalMin: env.ANALYST_INTERVAL_MIN,
    views: SYMBOLS.map((s) => {
      const v = state.views[s];
      return v ? { ...v, live: Date.parse(v.expiresAt) > now.getTime() } : { symbol: s, risk: "none" as RiskLevel, extraBps: 0, pause: false, reason: "not analysed yet", live: false };
    }),
    lastRun: state.runs[0] ?? null,
    runs: state.runs.slice(0, 10),
    /** When the panel ran, for the activity timeline. */
    timeline: state.runs.slice(0, 50).map((r) => ({ at: r.at, ok: r.ok })),
  };
}

let stopLoop: (() => void) | undefined;
export function startAnalystLoop(): () => void {
  if (stopLoop || !panel().length) return stopLoop ?? (() => {});
  let stopped = false;
  let timer: NodeJS.Timeout;
  const run = async () => {
    await runAnalyst().catch(() => {});
    if (!stopped) timer = setTimeout(run, env.ANALYST_INTERVAL_MIN * 60_000).unref();
  };
  // Skip the boot run if a recent one is on disk (restarts shouldn't burn calls).
  const last = state.runs[0];
  const sinceMs = last ? Date.now() - Date.parse(last.at) : Infinity;
  const firstIn = last?.ok && sinceMs < env.ANALYST_INTERVAL_MIN * 60_000 ? env.ANALYST_INTERVAL_MIN * 60_000 - sinceMs : 10_000;
  timer = setTimeout(run, firstIn).unref();
  stopLoop = () => { stopped = true; clearTimeout(timer); stopLoop = undefined; };
  return stopLoop;
}
