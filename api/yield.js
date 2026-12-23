// ------------------------------------------------------------------
// Orchard: the ZEC launchpad on Solana.
// api/yield.js
// Every coin trades against ZEC on a Meteora dynamic bonding curve,
// harvests into a locked Meteora DAMM v2 pool, and half of every fee
// flows to Orchard holders as ZEC. The server builds each transaction
// and the user's wallet only signs it. No private keys live here.
// ------------------------------------------------------------------
// Public Orchard Yield stats, plus a wallet's share when ?wallet is given.
import { send, fail, pk, env, fromUnits, MIN_HOLD, HOLDER_SHARE, zecUsd } from './_lib.js';
import { holders, pendingPartnerFees, history, pendingForHolders } from './_yield.js';
export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  try {
    const [pend, hist, usd] = await Promise.all([pendingPartnerFees().catch(() => ({ total: 0n, pools: [] })), history(), zecUsd()]);
    const out = {
      orchMint: env.orchMint() || null, holderShare: HOLDER_SHARE, minHold: MIN_HOLD, zecUsd: usd,
      pendingZec: pendingForHolders(pend.total), poolsEarning: pend.pools.length,
      totalPaidZec: hist.totalPaidZec || 0, epochs: (hist.epochs || []).slice(-20).reverse(),
      holders: null, eligible: null,
    };
    let snap = null;
    try { snap = await holders(); } catch {}
    if (snap) { out.holders = snap.holders; out.eligible = snap.eligible.length; }
    if (req.query.wallet && snap) {
      const w = pk(req.query.wallet, 'wallet').toBase58();
      const held = snap.all.find(h => h.owner === w);
      const me = snap.eligible.find(h => h.owner === w);
      const share = me && snap.eligibleSupply > 0n ? Number(me.amt * 1_000_000n / snap.eligibleSupply) / 1_000_000 : 0;
      out.me = {
        wallet: w, eligible: !!me, balance: held ? fromUnits(held.amt, snap.dec) : 0, share,
        estNextZec: share * out.pendingZec,
        paidZec: (hist.epochs || []).reduce((s, e) => s + Number(e.paid?.[w] || 0), 0),
      };
    }
    send(res, 200, out, req.query.wallet ? 'no-store' : 'public, s-maxage=20, stale-while-revalidate=60');
  } catch (e) { fail(res, e); }
}
