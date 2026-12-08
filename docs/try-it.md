# Try ClosedBell in two minutes

Everything runs on Base Sepolia with test dollars, so it costs nothing. You never need ETH: the desk pays the gas.

1. **Open** https://closedbell-desk.vercel.app and pick a stock, for example NVDA.
2. **Connect a wallet.** MetaMask, Rabby, Coinbase Wallet or any browser wallet works. The app adds Base Sepolia for you and asks for a free sign-in signature.
3. **Get test dollars.** Press **Get 1,000 test cbUSD**. The desk sends 1,000 cbUSD, once a day per wallet.
4. **Buy.** Enter an amount (try $100) and press **Buy**. Your wallet asks you to sign for exactly that amount (signing is free), then the trade settles on Base in a few seconds. The receipt links to BaseScan.
5. **Sell it back** the same way, or while the exchange is closed choose **At the open** to trade at the next opening price instead.
6. **Earn.** On the Earn page, deposit test dollars into the vault. You get shares, and every trade anyone makes adds to what they're worth.
7. **Watch the agents.** The Activity page shows every trade, when each AI agent ran, and what each of the four models thinks about each stock.

For agents: `GET https://closedbell-desk.vercel.app/llms.txt` explains how to quote, trade and buy the paid risk signal ($0.01 in USDC over x402).
