import { getAddress, solidityPacked } from "ethers";
import { addressSchema, entityIdSchema, type SwapPath } from "./types.js";

/** Hedera long-zero address: uint32 shard, uint64 realm, uint64 entity num. */
export function toEvmAddress(idOrAddress: string): string {
  if (addressSchema.safeParse(idOrAddress).success) return getAddress(idOrAddress);
  entityIdSchema.parse(idOrAddress);
  const [shard, realm, num] = idOrAddress.split(".").map(BigInt);
  if (shard >= 1n << 32n || realm >= 1n << 64n || num >= 1n << 64n) {
    throw new Error(`Hedera entity ID is out of range: ${idOrAddress}`);
  }
  return getAddress(`0x${shard.toString(16).padStart(8, "0")}${realm.toString(16).padStart(16, "0")}${num.toString(16).padStart(16, "0")}`);
}

/** Only for HTS/long-zero addresses, never for arbitrary contract aliases. */
export function tokenIdFromAddress(address: string): string {
  const hex = toEvmAddress(address).slice(2);
  return `${BigInt(`0x${hex.slice(0, 8)}`)}.${BigInt(`0x${hex.slice(8, 24)}`)}.${BigInt(`0x${hex.slice(24)}`)}`;
}

export function validatePath(path: SwapPath): { tokens: string[]; fees: number[] } {
  if (path.tokens.length < 2 || path.fees.length !== path.tokens.length - 1) {
    throw new Error("A V3 path needs at least two tokens and one fee per hop");
  }
  const tokens = path.tokens.map(toEvmAddress);
  const fees = [...path.fees];
  fees.forEach((fee, i) => {
    if (!Number.isInteger(fee) || fee <= 0 || fee >= 1_000_000) {
      throw new Error(`Invalid fee at hop ${i}: ${fee}`);
    }
    if (tokens[i] === tokens[i + 1]) throw new Error("A pool needs two different tokens");
  });
  return { tokens, fees };
}

/** Forward exact-input encoding: address (20 bytes), uint24 fee, address, ...
 * https://docs.saucerswap.finance/developers/v2/swap/swap-quote
 */
export function encodePath(path: SwapPath): string {
  const { tokens, fees } = validatePath(path);
  const types = ["address"];
  const values: (string | number)[] = [tokens[0]];
  for (let i = 0; i < fees.length; i++) {
    types.push("uint24", "address");
    values.push(fees[i], tokens[i + 1]);
  }
  return solidityPacked(types, values);
}
