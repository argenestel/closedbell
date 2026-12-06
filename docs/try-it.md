# Try ClosedBell in two minutes

Everything runs on Hedera testnet with test dollars, so it costs nothing.

1. **Open** https://closedbell-desk.vercel.app and pick a stock, for example NVDA.
2. **Connect a wallet.** MetaMask, Rabby or any browser wallet works. The app adds the Hedera Testnet network for you and asks for a free sign-in signature.
3. **Get test dollars.** Press **Get 1,000 test dollars**. The desk sends 1,000 cbUSD plus a little HBAR for fees, once a day per wallet.
4. **Buy.** Enter an amount (try $100) and press **Buy**. Your wallet asks you to approve exactly that amount, then the trade settles on Hedera in a few seconds. The receipt links to HashScan.
5. **Sell it back** the same way, or while the exchange is closed choose **At the open** to trade at Monday's opening price instead.
6. **Earn.** On the Earn page, deposit test dollars into the vault. You get shares, and every trade anyone makes adds to what they're worth.
7. **Watch the agents.** The Activity page shows every trade, when each AI agent ran, and what each of the four models thinks about each stock.

For agents: `GET https://closedbell-desk.vercel.app/llms.txt` explains how to quote, trade and buy the paid risk signal (0.05 HBAR over x402).
