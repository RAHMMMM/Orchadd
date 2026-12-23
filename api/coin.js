// One coin: pool state, curve progress, fees, and recent trades parsed from chain.
import { dbc, conn, send, fail, pk, metas, priceZec, fromUnits, zecUsd, ZEC_MINT, ZEC_DEC, TOKEN_DEC, SUPPLY, configAddress } from './_lib.js';
export const config = { maxDuration: 30 };

const tradeCache = new Map();

async function trades(pool, mint) {
  const hit = tradeCache.get(pool);
  if (hit && Date.now() - hit.at < 6000) return hit.v;
  const c = conn();
  const sigs = await c.getSignaturesForAddress(new (await import('@solana/web3.js')).PublicKey(pool), { limit: 60 });
  const ok = sigs.filter(s => !s.err);
  const out = [];
  for (let i = 0; i < ok.length; i += 20) {
    const txs = await c.getParsedTransactions(ok.slice(i, i + 20).map(s => s.signature), { maxSupportedTransactionVersion: 0 });
    txs.forEach((tx, k) => {
      if (!tx?.meta) return;
      const owner = tx.transaction.message.accountKeys.find(a => a.signer)?.pubkey?.toBase58();
      const delta = (m, dec) => {
        const f = arr => (arr || []).filter(b => b.mint === m && b.owner === owner).reduce((s, b) => s + Number(b.uiTokenAmount.amount), 0);
        return (f(tx.meta.postTokenBalances) - f(tx.meta.preTokenBalances)) / 10 ** dec;
      };
      const base = delta(mint, TOKEN_DEC), zec = delta(ZEC_MINT.toBase58(), ZEC_DEC);
      if (!base || !zec) return;
      out.push({ sig: ok[i + k].signature, t: tx.blockTime || 0, side: base > 0 ? 'buy' : 'sell', tokens: Math.abs(base), zec: Math.abs(zec), price: Math.abs(zec / base), wallet: owner });
    });
  }
  out.sort((a, b) => b.t - a.t);
  tradeCache.set(pool, { at: Date.now(), v: out });
  return out;
}

export default async function handler(req, res) {
  try {
    const mint = pk(req.query.mint, 'mint').toBase58();
    const client = dbc();
    const p = await client.state.getPoolByBaseMint(mint);
    if (!p) return send(res, 404, { error: 'Coin not found on Orchard' });
    const s = p.account.poolState;
    const cfg = await configAddress();
    if (cfg && s.config.toBase58() !== cfg) return send(res, 404, { error: 'This coin was not planted on Orchard' });
    const [poolCfg, md, usd, tr] = await Promise.all([client.state.getPoolConfig(s.config), metas([mint]), zecUsd(), trades(p.publicKey.toBase58(), mint).catch(() => [])]);
    const threshold = BigInt(poolCfg.migrationQuoteThreshold.toString());
    const reserve = BigInt(s.quoteReserve.toString());
    const price = priceZec(s.sqrtPrice);
    const m = md[mint] || {};
    const vol24 = tr.filter(x => x.t > Date.now() / 1000 - 86400).reduce((a, x) => a + x.zec, 0);
    send(res, 200, {
      mint, pool: p.publicKey.toBase58(), creator: s.creator.toBase58(), config: s.config.toBase58(),
      name: m.name || 'Unnamed', symbol: m.symbol || '???', image: m.image || '', description: m.description || '',
      twitter: m.twitter || '', telegram: m.telegram || '', website: m.website || '',
      priceZec: price, priceUsd: price * usd, mcapZec: price * SUPPLY, mcapUsd: price * SUPPLY * usd, zecUsd: usd,
      raisedZec: fromUnits(reserve, ZEC_DEC), harvestZec: fromUnits(threshold, ZEC_DEC),
      progress: Math.min(1, Number(reserve * 10000n / (threshold || 1n)) / 10000),
      harvested: !!s.isMigrated || reserve >= threshold, migrated: !!s.isMigrated,
      createdAt: Number(s.activationPoint?.toString() || 0),
      creatorFeesZec: fromUnits(s.creatorQuoteFee, ZEC_DEC), yieldFeesZec: fromUnits(s.partnerQuoteFee, ZEC_DEC),
      vol24Zec: vol24, trades: tr.slice(0, 50),
    }, 'public, s-maxage=5, stale-while-revalidate=15');
  } catch (e) { fail(res, e); }
}
