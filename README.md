# Orchard

The ZEC launchpad on Solana. Every coin trades against ZEC on a Meteora dynamic bonding curve,
harvests into a locked Meteora DAMM v2 pool, and half of every fee flows to Orchard holders as ZEC.

## Deploy (Vercel)
1. Import this folder as a new Vercel project (framework: Other). `vercel.json` serves `public/` and `api/`.
2. Connect a Blob store to the project (Storage, then Connect). This holds coin images, metadata and yield history.
3. Set environment variables:
   - `SOLANA_RPC` your Helius (or other) mainnet RPC URL. Needed for the holder snapshot.
   - `ORCHARD_ADMIN` the wallet that creates the config and claims Orchard fees.
   - `ORCHARD_TREASURY` optional, receives curve leftovers. Defaults to the admin.
   - `ORCH_MINT` the Orchard token mint, once launched.
   - `YIELD_EXCLUDE` optional, comma separated wallets to leave out of payouts (team, CEX, LP lockers).
   - Optional tuning: `HOLDER_SHARE` (0.8), `MIN_HOLD` (500000), `INITIAL_MCAP_ZEC` (8), `HARVEST_MCAP_ZEC` (120).
4. Open `/#/admin` with the admin wallet and press **Create config**. That opens the grove.

## Running Orchard Yield
On `/#/admin`: **Claim Orchard fees** pulls the Orchard share of fees from every pool into the admin wallet.
Then **Build and sign payouts** snapshots holders and pays ZEC pro rata. The epoch is logged on the public Yield page.

## The curve
- Quote token: ZEC (OmniBridge) `A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS`, 8 decimals
- Supply 1,000,000,000, immutable. Starts at 8 ZEC market cap, harvests at 120 ZEC (about 24.6 ZEC raised)
- Fee: 50% falling to 1% over the first 60 seconds, then 1% plus a volatility fee. Paid in ZEC.
- Split: 50% creator, 50% Orchard (80% of that to holders by default)
- Harvest: Meteora DAMM v2, 1% LP fee, 100% of liquidity permanently locked

## Project layout
- `public/index.html` page shell, fonts, logo symbol, nav
- `public/style.css` the platinum design system
- `public/app.js` router and every page: grove, coin, plant, yield, my coins, admin
- `api/_lib.js` RPC with fallback, Meteora client, ZEC constants, storage, admin auth
- `api/_curve.js` the Orchard curve and fee settings
- `api/_yield.js` holder snapshot and pending fee math
- `api/coins.js`, `api/coin.js` board and coin data read from chain
- `api/trade.js`, `api/launch.js`, `api/claim.js` build transactions for the wallet to sign
- `api/send.js` relays signed transactions and waits for confirmation
- `api/yield.js`, `api/admin.js` Orchard Yield stats, fee harvest and holder payouts
