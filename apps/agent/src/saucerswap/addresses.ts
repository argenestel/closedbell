export type Network = "mainnet" | "testnet";

export interface DeploymentVerification {
  readonly status: "verified" | "unverified";
  readonly mirrorUrl: string;
  /** Present only after a successful live response confirms the deployment. */
  readonly verifiedAt?: string;
  readonly reason?: string;
}

export interface ContractDeployment {
  readonly id: string;
  /** Long-zero Solidity address derived from the documented Hedera ID.
   * Mirror Node evm_address has not been observed; inspect verification.status.
   */
  readonly address: `0x${string}`;
  readonly sourceUrl: string;
  readonly verification: DeploymentVerification;
}

export interface SaucerSwapDeployments {
  readonly v1: {
    readonly factory: ContractDeployment;
    readonly router: ContractDeployment;
  };
  readonly v2: {
    readonly factory: ContractDeployment;
    readonly quoterV2: ContractDeployment;
    readonly swapRouter: ContractDeployment;
    readonly nonfungiblePositionManager: ContractDeployment;
  };
  /** Wrapper contract; swap paths use whbarToken instead. */
  readonly whbar: ContractDeployment;
  /** HTS token address used for native HBAR in V1/V2 swap paths. */
  readonly whbarToken: ContractDeployment;
}

// Official network reference:
// https://docs.hedera.com/evm/tutorials/intermediate/json-rpc-connections
export const RPC_URLS: Readonly<Record<Network, string>> = {
  mainnet: "https://mainnet.hashio.io/api",
  testnet: "https://testnet.hashio.io/api",
};

/** Mirror origins; append /api/v1 for REST resources. */
export const MIRROR_URLS: Readonly<Record<Network, string>> = {
  mainnet: "https://mainnet-public.mirrornode.hedera.com",
  testnet: "https://testnet-public.mirrornode.hedera.com",
};

const DEPLOYMENTS_SOURCE = "https://docs.saucerswap.finance/developers/contracts.md";
const UNVERIFIED_REASON =
  "Live Mirror Node GET was inaccessible from the research environment. " +
  "The address is derived from the documented numeric Hedera ID, not a verified evm_address response.";

function documentedDeployment(
  network: Network,
  id: `0.0.${string}`,
  resource: "contracts" | "tokens" = "contracts",
): ContractDeployment {
  // All deployments below have shard=0 and realm=0. SaucerSwap's official
  // quoting examples use ContractId.toSolidityAddress() for contract calls:
  // https://docs.saucerswap.finance/developers/v2/swap/swap-quote.md
  const address = `0x${BigInt(id.slice(4)).toString(16).padStart(40, "0")}` as const;
  return {
    id,
    address,
    sourceUrl: `${DEPLOYMENTS_SOURCE}#hedera-${network}`,
    verification: {
      status: "unverified",
      mirrorUrl: `${MIRROR_URLS[network]}/api/v1/${resource}/${id}`,
      reason: UNVERIFIED_REASON,
    },
  };
}

/** Canonical documented deployments, researched 2026-12-01.
 * https://docs.saucerswap.finance/developers/contracts.md
 * V1 uses RouterV3 and has no QuoterV2 or NFT position manager.
 * Mainnet V2 uses NonfungiblePositionManagerV2 (not deprecated V1).
 * Neither network is marked mirror-verified; see addresses.verification.json.
 */
export const SAUCERSWAP_ADDRESSES: Readonly<Record<Network, SaucerSwapDeployments>> = {
  mainnet: {
    v1: {
      factory: documentedDeployment("mainnet", "0.0.1062784"),
      router: documentedDeployment("mainnet", "0.0.3045981"),
    },
    v2: {
      factory: documentedDeployment("mainnet", "0.0.3946833"),
      quoterV2: documentedDeployment("mainnet", "0.0.3949424"),
      swapRouter: documentedDeployment("mainnet", "0.0.3949434"),
      nonfungiblePositionManager: documentedDeployment("mainnet", "0.0.4053945"),
    },
    whbar: documentedDeployment("mainnet", "0.0.1456985"),
    whbarToken: documentedDeployment("mainnet", "0.0.1456986", "tokens"),
  },
  testnet: {
    v1: {
      factory: documentedDeployment("testnet", "0.0.9959"),
      router: documentedDeployment("testnet", "0.0.19264"),
    },
    v2: {
      factory: documentedDeployment("testnet", "0.0.1197038"),
      quoterV2: documentedDeployment("testnet", "0.0.1390002"),
      swapRouter: documentedDeployment("testnet", "0.0.1414040"),
      nonfungiblePositionManager: documentedDeployment("testnet", "0.0.1308184"),
    },
    whbar: documentedDeployment("testnet", "0.0.15057"),
    whbarToken: documentedDeployment("testnet", "0.0.15058", "tokens"),
  },
};
