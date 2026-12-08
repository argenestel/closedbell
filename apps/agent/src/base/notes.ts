/**
 * The desk's public record on Base. Every decision (the "tape"), each hourly revenue and cost entry (the
 * "ledger") and the desk's profile is emitted by the ClosedBellDesk contract as a Note(kind, data) event, so
 * anyone can read it from the chain. The desk keeps an index of what it wrote in data/notes-<network>.json to
 * serve the app quickly; each entry carries its transaction hash.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { env, networkConfig } from "../config.js";
import { desk, send, txUrl } from "./chain.js";

export type Channel = "tape" | "ledger" | "profile";
export interface Note { channel: Channel; sequence: number; at: string; kind: string; txHash: string | null; message: unknown }
export interface Published { topicId: string; sequence: number | null; txId: string | null; url: string | null; offline: boolean }

const MAX = 4096; // keep each note small enough to read in an explorer
const KEEP = 3000;
const file = resolve(import.meta.dirname, `../../data/notes-${env.NETWORK}.json`);
let notes: Note[] | null = null;

function load(): Note[] {
  if (notes) return notes;
  notes = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Note[]) : [];
  return notes;
}

function save() {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(load().slice(-KEEP)));
  renameSync(tmp, file);
}

function record(channel: Channel, kind: string, message: unknown, txHash: string | null, at = new Date().toISOString()): Note {
  const all = load();
  const sequence = all.filter((n) => n.channel === channel).reduce((m, n) => Math.max(m, n.sequence), 0) + 1;
  const n: Note = { channel, sequence, at, kind, txHash, message };
  all.push(n);
  save();
  return n;
}

async function write(channel: Channel, kind: string, payload: Record<string, unknown>, strict: boolean): Promise<Published> {
  let msg = JSON.stringify({ v: 1, kind, ...payload });
  if (msg.length > MAX) {
    if (strict) throw new Error(`note too long (${msg.length} bytes)`);
    msg = JSON.stringify({ v: 1, kind, truncated: true, ...pick(payload) }).slice(0, MAX);
  }
  if (!networkConfig()) return { topicId: channel, sequence: null, txId: null, url: null, offline: true };
  const sent = await send(`note ${channel}/${kind}`, (o) => desk().note(channel === "tape" ? kind : channel, msg, o));
  const n = record(channel, kind, JSON.parse(msg), sent.hash, sent.at);
  return { topicId: channel, sequence: n.sequence, txId: sent.hash, url: txUrl(sent.hash), offline: false };
}

/** A decision on the tape. */
export function publish(kind: string, payload: Record<string, unknown>): Promise<Published> {
  return write("tape", kind, payload, false);
}

/** An entry on the ledger or the profile channel; throws when it can't be written. */
export function publishTo(channel: Channel, kind: string, payload: Record<string, unknown>): Promise<Published> {
  return write(channel, kind, payload, true);
}

/**
 * Index an event that is already on-chain in its own right (a fill, a deposit) on the tape without a second
 * transaction: the entry points at the settlement itself.
 */
export function indexOnTape(kind: string, payload: Record<string, unknown>, txHash: string, at?: string): Published {
  const n = record("tape", kind, { v: 1, kind, ...payload }, txHash, at);
  return { topicId: "tape", sequence: n.sequence, txId: txHash, url: txUrl(txHash), offline: false };
}

/** Latest entries on a channel, newest first. */
export async function readTopic(channel: Channel, limit = 50): Promise<{ sequence: number; at: string; message: unknown; txHash: string | null; url: string | null }[]> {
  return load()
    .filter((n) => n.channel === channel)
    .slice(-limit)
    .reverse()
    .map((n) => ({ sequence: n.sequence, at: n.at, message: n.message, txHash: n.txHash, url: n.txHash ? txUrl(n.txHash) : null }));
}

export function readTape(limit = 50) {
  return readTopic("tape", limit);
}

function pick(p: Record<string, unknown>) {
  const { action, symbol, risk, side, reason, fraction } = p as Record<string, unknown>;
  return { action, symbol, risk, side, reason, fraction };
}
