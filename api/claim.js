// ------------------------------------------------------------------
// Orchard: the ZEC launchpad on Solana.
// api/claim.js
// Every coin trades against ZEC on a Meteora dynamic bonding curve,
// harvests into a locked Meteora DAMM v2 pool, and half of every fee
// flows to Orchard holders as ZEC. The server builds each transaction
// and the user's wallet only signs it. No private keys live here.
// ------------------------------------------------------------------
// Creators claim their 50% of trading fees, paid in ZEC.
//   GET  ?wallet -> every Orchard coin this wallet created, with unclaimed ZEC
//   POST {wallet, pool} -> claim tx
import BN from 'bn.js';
import { dbc, send, fail, pk, body, pack, metas, fromUnits, configAddress, ZEC_DEC } from './_lib.js';
export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  try {
    const client = dbc();
    if (req.method === 'GET') {
      const w = pk(req.query.wallet, 'wallet');
      const cfg = await configAddress();
      const pools = (await client.state.getPoolsByCreator(w)).filter(p => !cfg || p.account.poolState.config.toBase58() === cfg);
      const md = await metas(pools.map(p => p.account.poolState.baseMint.toBase58()));
      return send(res, 200, {
        coins: pools.map(p => {
          const s = p.account.poolState, mint = s.baseMint.toBase58();
          return { pool: p.publicKey.toBase58(), mint, name: md[mint]?.name || '', symbol: md[mint]?.symbol || '', image: md[mint]?.image || '', unclaimedZec: fromUnits(s.creatorQuoteFee, ZEC_DEC) };
        }),
      });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'Use GET or POST' });
    const b = body(req);
    const creator = pk(b.wallet, 'wallet'), pool = pk(b.pool, 'pool');
    const p = await client.state.getPool(pool);
    if (!p) return send(res, 404, { error: 'Pool not found' });
    if (!p.poolState.creator.equals(creator)) return send(res, 403, { error: 'Only the creator can claim these fees' });
    if (new BN(p.poolState.creatorQuoteFee.toString()).isZero()) return send(res, 400, { error: 'Nothing to claim yet' });
    const tx = await client.creator.claimCreatorTradingFee({
      creator, payer: creator, pool,
      maxBaseAmount: new BN(p.poolState.creatorBaseFee.toString()),
      maxQuoteAmount: new BN(p.poolState.creatorQuoteFee.toString()),
    });
    send(res, 200, await pack(tx, creator));
  } catch (e) { fail(res, e); }
}
