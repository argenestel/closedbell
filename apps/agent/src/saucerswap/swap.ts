import {
  Interface,
  MaxUint256,
  ZeroAddress,
  type Signer,
  type TransactionRequest,
} from "ethers";
import { SAUCERSWAP_ADDRESSES } from "./addresses.js";
import { encodePath, toEvmAddress, validatePath } from "./path.js";
import type { Network, SwapPath } from "./types.js";

const routerInterface = new Interface([
  "function exactInput((bytes path,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum) params) payable returns (uint256 amountOut)",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
  "function refundETH() payable",
  "function unwrapWHBAR(uint256 amountMinimum,address recipient) payable",
]);

// Contract token amounts use tinybar (8 decimals); JSON-RPC value uses weibars
// (18 decimals). This conversion applies only to native HBAR transaction value.
const WEIBARS_PER_TINYBAR = 10n ** 10n;

export interface SwapParams {
  readonly path: SwapPath;
  /** Raw input token units, or tinybar when nativeInput is true. */
  readonly amountIn: bigint;
  /** Positive raw output token units, or tinybar for native HBAR output. */
  readonly amountOutMinimum: bigint;
  /** Future Unix timestamp in seconds. */
  readonly deadline: number;
  /** Recipient EVM address or Hedera account ID. Prefer an account's EVM alias. */
  readonly recipient: string;
  readonly nativeInput?: boolean;
  readonly nativeOutput?: boolean;
}

function positiveUint256(value: bigint, field: string): void {
  if (typeof value !== "bigint" || value <= 0n || value > MaxUint256) {
    throw new Error(`${field} must be a positive uint256 bigint`);
  }
}

/**
 * Build an unsigned exact-input swap without RPC calls or account mutations.
 *
 * TODO before execution: check recipient HTS output-token association and the
 * sender's input-token allowance to the router (unless nativeInput is true).
 * Do not add direct WHBAR wrapping or persistent WHBAR approvals without the
 * reviewed WhbarHelper/atomic safeguards described in the security advisory:
 * https://www.saucerswap.finance/blog/whbar-contract-securityadvisory
 * https://docs.saucerswap.finance/developers/whbar/overview.md
 *
 * Native HBAR call patterns:
 * https://docs.saucerswap.finance/developers/v2/swap/swap-hbar-for-tokens.md
 * https://docs.saucerswap.finance/developers/v2/swap/swap-tokens-for-hbar.md
 */
export function buildSwap(network: Network, params: SwapParams): TransactionRequest {
  if (network !== "mainnet" && network !== "testnet") {
    throw new Error(`Unsupported Hedera network: ${String(network)}`);
  }
  positiveUint256(params.amountIn, "amountIn");
  positiveUint256(params.amountOutMinimum, "amountOutMinimum");
  if (!Number.isSafeInteger(params.deadline) || params.deadline <= Math.floor(Date.now() / 1_000)) {
    throw new Error("deadline must be a future Unix timestamp in whole seconds");
  }
  for (const flag of [params.nativeInput, params.nativeOutput]) {
    if (flag !== undefined && typeof flag !== "boolean") {
      throw new Error("nativeInput and nativeOutput must be booleans");
    }
  }
  if (params.nativeInput && params.nativeOutput) {
    throw new Error("Native HBAR input and output cannot be combined in a swap");
  }

  const path = validatePath(params.path);
  if (path.tokens.some((token) => token === ZeroAddress)) {
    throw new Error("Swap path tokens cannot use the zero address");
  }
  const recipient = toEvmAddress(params.recipient);
  if (recipient === ZeroAddress) throw new Error("Swap recipient cannot be the zero address");

  const addresses = SAUCERSWAP_ADDRESSES[network];
  const router = toEvmAddress(addresses.v2.swapRouter.address);
  const whbar = toEvmAddress(addresses.whbarToken.address);
  if (params.nativeInput && path.tokens[0] !== whbar) {
    throw new Error(`Native HBAR input requires ${network} WHBAR as the first path token`);
  }
  if (params.nativeOutput && path.tokens[path.tokens.length - 1] !== whbar) {
    throw new Error(`Native HBAR output requires ${network} WHBAR as the last path token`);
  }

  const value = params.nativeInput ? params.amountIn * WEIBARS_PER_TINYBAR : 0n;
  if (value > MaxUint256) throw new Error("Native HBAR value exceeds uint256 after tinybar conversion");

  const swapData = routerInterface.encodeFunctionData("exactInput", [{
    path: encodePath(path),
    recipient: params.nativeOutput ? router : recipient,
    deadline: params.deadline,
    amountIn: params.amountIn,
    amountOutMinimum: params.amountOutMinimum,
  }]);
  let data = swapData;
  if (params.nativeInput) {
    data = routerInterface.encodeFunctionData("multicall", [[
      swapData,
      routerInterface.encodeFunctionData("refundETH"),
    ]]);
  } else if (params.nativeOutput) {
    data = routerInterface.encodeFunctionData("multicall", [[
      swapData,
      routerInterface.encodeFunctionData("unwrapWHBAR", [params.amountOutMinimum, recipient]),
    ]]);
  }

  return { to: router, chainId: network === "mainnet" ? 295 : 296, data, value };
}

/**
 * Preparation-only compatibility helper: returns an unsigned request bound to
 * the signer's address. It never signs, estimates, submits, or broadcasts.
 * Mainnet preparation requires an explicit environment opt-in even here.
 * TODO: integrate caller-controlled execution only under a separately
 * authorized workflow, after HTS association and router allowance preflights.
 */
export async function executeSwap(
  network: Network,
  params: SwapParams,
  signer: Signer,
): Promise<TransactionRequest> {
  if (network === "mainnet" && process.env.ALLOW_MAINNET_EXECUTION !== "true") {
    throw new Error("Mainnet execution is disabled; set ALLOW_MAINNET_EXECUTION=true for unsigned preparation");
  }
  const request = buildSwap(network, params);
  return { ...request, from: await signer.getAddress() };
}
