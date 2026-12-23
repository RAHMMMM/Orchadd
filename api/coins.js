// Live board: every pool on the Orchard config, read straight from chain.
import { HARVEST_MCAP_ZEC, INITIAL_MCAP_ZEC } from './_curve.js';
import { dbc, send, fail, configAddress, metas, priceZec, fromUnits, zecUsd, ZEC_DEC, SUPPLY } from './_lib.js';
export const config = { maxDuration: 30 };

let cache = { at: 0, v: null };

export async function loadCoins() {
  if (Date.now() - cache.at < 8000 && cache.v) return cache.v;
  const cfg = await configAddress();
  if (!cfg) return { live: false, coins: [], zecUsd: await zecUsd(), harvestMcapZec: HARVEST_MCAP_ZEC, startMcapZec: INITIAL_MCAP_ZEC };
  const client = dbc();
  const [pools, poolCfg, usd] = await Promise.all([client.state.getPoolsByConfig(cfg), client.state.getPoolConfig(cfg), zecUsd()]);
  const threshold = poolCfg ? BigInt(poolCfg.migrationQuoteThreshold.toString()) : 1n;
  const mints = pools.map(p => p.account.poolState.baseMint.toBase58());
  const md = await metas(mints);
  const coins = pools.map(p => {
    const s = p.account.poolState;
    const mint = s.baseMint.toBase58();
    const price = priceZec(s.sqrtPrice);
    const reserve = BigInt(s.quoteReserve.toString());
    const m = md[mint] || {};
    return {
      mint, pool: p.publicKey.toBase58(), creator: s.creator.toBase58(),
      name: m.name || 'Unnamed', symbol: m.symbol || '???', image: m.image || '', description: m.description || '',
      twitter: m.twitter || '', telegram: m.telegram || '', website: m.website || '',
      priceZec: price, mcapZec: price * SUPPLY, mcapUsd: price * SUPPLY * usd,
      raisedZec: fromUnits(reserve, ZEC_DEC),
      progress: Math.min(1, Number(reserve * 10000n / (threshold || 1n)) / 10000),
      harvested: !!s.isMigrated || reserve >= threshold,
      createdAt: Number(s.activationPoint?.toString() || 0),
      feesZec: fromUnits(BigInt(s.partnerQuoteFee.toString()) + BigInt(s.creatorQuoteFee.toString()), ZEC_DEC),
    };
  });
  coins.sort((a, b) => b.createdAt - a.createdAt);
  const v = { live: true, config: cfg, zecUsd: usd, harvestMcapZec: HARVEST_MCAP_ZEC, startMcapZec: INITIAL_MCAP_ZEC, harvestZec: fromUnits(threshold, ZEC_DEC), coins };
  cache = { at: Date.now(), v };
  return v;
}

export default async function handler(req, res) {
  try { send(res, 200, await loadCoins(), 'public, s-maxage=8, stale-while-revalidate=20'); }
  catch (e) { fail(res, e); }
}
