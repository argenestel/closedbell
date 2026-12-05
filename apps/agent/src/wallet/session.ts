/**
 * Wallet sign-in for browser (EVM) wallets: the user signs a one-time message (free, moves nothing),
 * the desk checks the signature and hands back a session token bound to that address. Trades and
 * vault moves then need the token plus an on-chain approval in the user's own wallet.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { getAddress, verifyMessage } from "ethers";
import { env } from "../config.js";
import { MIRROR } from "../hedera/client.js";

const SESSION_TTL_MS = 12 * 3_600_000;
const CHALLENGE_TTL_MS = 10 * 60_000;
const secretFile = resolve(import.meta.dirname, "../../data/session-secret");

let secret: Buffer | null = null;
function key(): Buffer {
  if (secret) return secret;
  if (process.env.SESSION_SECRET) return (secret = Buffer.from(process.env.SESSION_SECRET));
  if (existsSync(secretFile)) return (secret = Buffer.from(readFileSync(secretFile, "utf8").trim(), "hex"));
  const s = randomBytes(32);
  mkdirSync(dirname(secretFile), { recursive: true });
  writeFileSync(secretFile, s.toString("hex"));
  chmodSync(secretFile, 0o600);
  return (secret = s);
}

export function normalizeAddress(address: string): string | null {
  try {
    return getAddress(String(address).trim());
  } catch {
    return null;
  }
}

const challenges = new Map<string, { address: string; message: string; exp: number }>();

export function challenge(address: string, origin: string): { nonce: string; message: string } {
  const a = normalizeAddress(address);
  if (!a) throw new Error("not a wallet address");
  const now = Date.now();
  for (const [n, c] of challenges) if (c.exp < now) challenges.delete(n);
  if (challenges.size > 10_000) throw new Error("too many sign-in attempts; try again shortly");
  const nonce = randomBytes(12).toString("hex");
  const message = [
    `${origin.replace(/^https?:\/\//, "")} wants you to sign in to ClosedBell.`,
    "",
    "Signing is free and does not move any funds.",
    "",
    `Address: ${a}`,
    `Network: Hedera ${env.HEDERA_NETWORK}`,
    `Nonce: ${nonce}`,
    `Issued: ${new Date(now).toISOString()}`,
  ].join("\n");
  challenges.set(nonce, { address: a, message, exp: now + CHALLENGE_TTL_MS });
  return { nonce, message };
}

const sign = (payload: string) => createHmac("sha256", key()).update(payload).digest("base64url");

/** Verifies the signed challenge and returns a session token for the address. */
export function openSession(address: string, nonce: string, signature: string): { token: string; address: string; expiresAt: string } {
  const a = normalizeAddress(address);
  const c = challenges.get(String(nonce));
  if (!a || !c || c.address !== a || c.exp < Date.now()) throw new Error("sign-in request expired; try again");
  challenges.delete(String(nonce)); // one use
  let signer: string;
  try {
    signer = verifyMessage(c.message, String(signature));
  } catch {
    throw new Error("signature is not valid");
  }
  if (signer !== a) throw new Error("signature does not match the address");
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ a, exp })).toString("base64url");
  return { token: `${payload}.${sign(payload)}`, address: a, expiresAt: new Date(exp).toISOString() };
}

/** The address a valid, unexpired session token belongs to, or null. */
export function sessionAddress(token: string | undefined | null): string | null {
  if (!token) return null;
  const [payload, mac] = token.replace(/^Bearer\s+/i, "").split(".");
  if (!payload || !mac) return null;
  const want = Buffer.from(sign(payload));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const { a, exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { a: string; exp: number };
    return exp > Date.now() ? normalizeAddress(a) : null;
  } catch {
    return null;
  }
}

const accounts = new Map<string, { at: number; id: string | null }>();

/** Hedera account id behind an EVM address (null until the address has received something on Hedera). */
export async function accountOf(address: string, { fresh = false } = {}): Promise<string | null> {
  const a = normalizeAddress(address);
  if (!a) return null;
  const hit = accounts.get(a);
  if (!fresh && hit && (hit.id || Date.now() - hit.at < 5_000)) return hit.id;
  const res = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/accounts/${a.toLowerCase()}?transactions=false`);
  if (res.status === 404) {
    accounts.set(a, { at: Date.now(), id: null });
    return null;
  }
  if (!res.ok) throw new Error(`mirror node ${res.status}`);
  const id = ((await res.json()) as { account: string }).account;
  accounts.set(a, { at: Date.now(), id });
  return id;
}
