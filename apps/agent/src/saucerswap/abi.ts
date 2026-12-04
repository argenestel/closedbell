import { Interface } from "ethers";

// Minimal interfaces from SaucerSwap's V2 core/periphery, linked in:
// https://docs.saucerswap.finance/developers/v2/swap/swap-quote
// https://docs.saucerswap.finance/developers/v2/liquidity/fetch-pool-token-ratio
export const factoryInterface = new Interface([
  "function getPool(address tokenA,address tokenB,uint24 fee) view returns (address pool)",
  "event PoolCreated(address indexed token0,address indexed token1,uint24 indexed fee,int24 tickSpacing,address pool)",
]);
export const poolInterface = new Interface([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function liquidity() view returns (uint128)",
  "function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16 observationIndex,uint16 observationCardinality,uint16 observationCardinalityNext,uint8 feeProtocol,bool unlocked)",
]);
export const tokenInterface = new Interface([
  "function balanceOf(address account) view returns (uint256)",
]);
export const quoterInterface = new Interface([
  "function quoteExactInput(bytes path,uint256 amountIn) returns (uint256 amountOut,uint160[] sqrtPriceX96AfterList,uint32[] initializedTicksCrossedList,uint256 gasEstimate)",
]);
