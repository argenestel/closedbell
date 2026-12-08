import type { PnlSummary } from "./api";

export type Fill = PnlSummary["fills"][number];

/** Block explorer for the desk's network (Base Sepolia unless the desk says Base). */
export const explorer = (network: string) => (network === "base" ? "https://basescan.org" : "https://sepolia.basescan.org");
export const txLink = (network: string, tx: string) => `${explorer(network)}/tx/${tx}`;
export const addressLink = (network: string, address: string) => `${explorer(network)}/address/${address}`;

/** What the vault kept on a fill: the distance from fair value, times the tokens. */
export const fillEdge = (f: Fill) => f.spreadUsd ?? Math.abs(f.price - f.fairValue) * f.tokens;
