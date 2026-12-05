/**
 * HashPack (and other Hedera wallets) via WalletConnect, using the official
 * @hashgraph/hedera-wallet-connect DAppConnector. Loaded lazily so the wallet stack only
 * downloads when someone clicks "Connect".
 *
 * Needs VITE_WALLETCONNECT_PROJECT_ID (free at https://cloud.reown.com).
 */
import type { DAppConnector } from "@hashgraph/hedera-wallet-connect";

export const WC_PROJECT_ID = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID as string | undefined;
const MAINNET = import.meta.env.VITE_HEDERA_NETWORK === "mainnet";

let connector: DAppConnector | null = null;

async function getConnector(): Promise<DAppConnector> {
  if (connector) return connector;
  if (!WC_PROJECT_ID) throw new Error("Wallet connection isn't configured yet (missing WalletConnect project id).");
  const wc = await import("@hashgraph/hedera-wallet-connect");
  const { LedgerId } = await import("@hiero-ledger/sdk");
  const c = new wc.DAppConnector(
    {
      name: "ClosedBell",
      description: "After-hours dealer for tokenized stocks on Hedera",
      url: window.location.origin,
      icons: [`${window.location.origin}/favicon.svg`],
    },
    MAINNET ? LedgerId.MAINNET : LedgerId.TESTNET,
    WC_PROJECT_ID,
    Object.values(wc.HederaJsonRpcMethod),
    [wc.HederaSessionEvent.ChainChanged, wc.HederaSessionEvent.AccountsChanged],
    [MAINNET ? wc.HederaChainId.Mainnet : wc.HederaChainId.Testnet],
  );
  await c.init({ logger: "error" });
  connector = c;
  return c;
}

/** Returns the connected account id (existing session or a new one from the modal). */
export async function connectWallet(): Promise<string> {
  const c = await getConnector();
  if (c.signers.length === 0) await c.openModal();
  const signer = c.signers[0];
  if (!signer) throw new Error("No account was shared by the wallet.");
  return signer.getAccountId().toString();
}

export async function restoreWallet(): Promise<string | null> {
  if (!WC_PROJECT_ID) return null;
  try {
    const c = await getConnector();
    return c.signers[0]?.getAccountId().toString() ?? null;
  } catch {
    return null;
  }
}

export async function disconnectWallet(): Promise<void> {
  if (connector) await connector.disconnectAll();
}

/** Adds the user's signature to desk-prepared transaction bytes and returns them, base64. */
export async function signPrepared(txBase64: string): Promise<string> {
  const c = await getConnector();
  const signer = c.signers[0];
  if (!signer) throw new Error("Connect a wallet first.");
  const wc = await import("@hashgraph/hedera-wallet-connect");
  const tx = wc.base64StringToTransaction(txBase64);
  const signed = await signer.signTransaction(tx);
  return wc.transactionToBase64String(signed);
}

/** Associates the given tokens with the connected account (needed once before receiving them). */
export async function associateTokens(tokenIds: string[]): Promise<string> {
  const c = await getConnector();
  const signer = c.signers[0];
  if (!signer) throw new Error("Connect a wallet first.");
  const { TokenAssociateTransaction } = await import("@hiero-ledger/sdk");
  const tx = await new TokenAssociateTransaction().setAccountId(signer.getAccountId()).setTokenIds(tokenIds).freezeWithSigner(signer);
  const res = await tx.executeWithSigner(signer);
  return res.transactionId.toString();
}

/** Sends a token from the connected account (e.g. cbUSD deposit or cbLP withdrawal) and returns the tx id. */
export async function sendToken(tokenId: string, to: string, units: bigint, memo: string): Promise<string> {
  const c = await getConnector();
  const signer = c.signers[0];
  if (!signer) throw new Error("Connect a wallet first.");
  const { TransferTransaction } = await import("@hiero-ledger/sdk");
  const from = signer.getAccountId();
  const tx = await new TransferTransaction()
    .addTokenTransfer(tokenId, from, -units)
    .addTokenTransfer(tokenId, to, units)
    .setTransactionMemo(memo)
    .freezeWithSigner(signer);
  const res = await tx.executeWithSigner(signer);
  return res.transactionId.toString();
}
