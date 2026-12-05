/** HCS decision tape: every decision and ledger entry is published to one topic. */
import { TopicCreateTransaction, TopicMessageSubmitTransaction } from "@hashgraph/sdk";
import { env } from "../config.js";
import { deskClient, MIRROR } from "./client.js";

const MAX = 1024; // HCS message size limit (chunking beyond that is avoided on purpose)

export async function createTopic(memo = "ClosedBell decision tape"): Promise<string> {
  const c = deskClient();
  if (!c) throw new Error("desk account not configured");
  const tx = await new TopicCreateTransaction().setTopicMemo(memo).execute(c);
  const rec = await tx.getReceipt(c);
  return rec.topicId!.toString();
}

export interface Published {
  topicId: string;
  sequence: number | null;
  txId: string | null;
  offline: boolean;
}

/** Publishes a compact JSON message; returns offline=true (and keeps going) when HCS isn't configured. */
export async function publish(kind: string, payload: Record<string, unknown>): Promise<Published> {
  const c = deskClient();
  const topicId = env.HCS_TOPIC_ID;
  if (!c || !topicId) return { topicId: topicId ?? "", sequence: null, txId: null, offline: true };
  let msg = JSON.stringify({ v: 1, kind, ...payload });
  if (msg.length > MAX) msg = JSON.stringify({ v: 1, kind, truncated: true, ...pick(payload) }).slice(0, MAX);
  const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(msg).execute(c);
  const rec = await tx.getReceipt(c);
  return { topicId, sequence: Number(rec.topicSequenceNumber), txId: tx.transactionId.toString(), offline: false };
}

/** Publishes to a specific topic (the ledger and identity topics); throws when the desk can't sign. */
export async function publishTo(topicId: string, kind: string, payload: Record<string, unknown>): Promise<Published> {
  const c = deskClient();
  if (!c) throw new Error("desk account not configured");
  const msg = JSON.stringify({ v: 1, kind, ...payload });
  if (msg.length > MAX) throw new Error(`HCS message too long (${msg.length} bytes)`);
  const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(msg).execute(c);
  const rec = await tx.getReceipt(c);
  return { topicId, sequence: Number(rec.topicSequenceNumber), txId: tx.transactionId.toString(), offline: false };
}

/** Latest messages on any topic, newest first, parsed as JSON when possible. */
export async function readTopic(topicId: string, limit = 50): Promise<{ sequence: number; at: string; message: unknown }[]> {
  const res = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/topics/${topicId}/messages?order=desc&limit=${limit}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return [];
  const body = (await res.json()) as { messages: { sequence_number: number; consensus_timestamp: string; message: string }[] };
  return body.messages.map((m) => {
    const text = Buffer.from(m.message, "base64").toString("utf8");
    let message: unknown = text;
    try { message = JSON.parse(text); } catch {}
    return { sequence: m.sequence_number, at: new Date(Number(m.consensus_timestamp.split(".")[0]) * 1000).toISOString(), message };
  });
}

function pick(p: Record<string, unknown>) {
  const { mandateId, action, fraction, premiumBps, fair } = p as Record<string, unknown>;
  return { mandateId, action, fraction, premiumBps, fair };
}

export async function readTape(limit = 50): Promise<{ sequence: number; at: string; message: unknown }[]> {
  if (!env.HCS_TOPIC_ID) return [];
  const res = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/topics/${env.HCS_TOPIC_ID}/messages?order=desc&limit=${limit}`);
  if (!res.ok) return [];
  const body = (await res.json()) as { messages: { sequence_number: number; consensus_timestamp: string; message: string }[] };
  return body.messages.map((m) => {
    const text = Buffer.from(m.message, "base64").toString("utf8");
    let message: unknown = text;
    try { message = JSON.parse(text); } catch {}
    return { sequence: m.sequence_number, at: new Date(Number(m.consensus_timestamp.split(".")[0]) * 1000).toISOString(), message };
  });
}
