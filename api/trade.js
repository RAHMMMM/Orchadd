// Buy and sell on the curve with ZEC.
//   GET  ?mint&side=buy|sell&amount&slippage  -> quote
//   POST {mint, side, amount, slippage, wallet} -> unsigned tx (base64) for the wallet to sign
import BN from 'bn.js';
import { SwapMode } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { dbc, send, fail, pk, body, pack, toUnits, fromUnits, ZEC_DEC, TOKEN_DEC } from './_lib.js';
export const config = { maxDuration: 30 };

async function quote({ mint, side, amount, slippage }) {
  const client = dbc();
  const p = await client.state.getPoolByBaseMint(pk(mint, 'mint'));
  if (!p) throw Object.assign(new Error('Coin not found'), { status: 404 });
  const s = p.account.poolState;
  if (s.isMigrated) throw Object.assign(new Error('This coin has been harvested. Trade it on Meteora or Jupiter.'), { status: 409 });
  const poolCfg = await client.state.getPoolConfig(s.config);
  const buy = side !== 'sell';
  const amountIn = new BN(toUnits(amount, buy ? ZEC_DEC : TOKEN_DEC).toString());
  if (amountIn.isZero()) throw Object.assign(new Error('Enter an amount'), { status: 400 });
  const slippageBps = Math.max(10, Math.min(5000, Math.round(Number(slippage || 1) * 100)));
  const q = client.pool.swapQuote2({
    virtualPool: s, config: poolCfg, swapBaseForQuote: !buy, swapMode: SwapMode.ExactIn, amountIn,
    slippageBps, hasReferral: false, currentPoint: new BN(Math.floor(Date.now() / 1000)),
  });
  return {
    pool: p.publicKey, buy, amountIn, slippageBps, min: q.minimumAmountOut,
    view: {
      out: fromUnits(q.outputAmount, buy ? TOKEN_DEC : ZEC_DEC),
      minOut: fromUnits(q.minimumAmountOut, buy ? TOKEN_DEC : ZEC_DEC),
      feeZec: fromUnits(q.tradingFee || 0, buy ? ZEC_DEC : ZEC_DEC),
      outSymbol: buy ? 'token' : 'ZEC',
    },
  };
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const q = await quote(req.query);
      return send(res, 200, q.view);
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'Use GET or POST' });
    const b = body(req);
    const owner = pk(b.wallet, 'wallet');
    const q = await quote(b);
    const tx = await dbc().pool.swap2({
      owner, payer: owner, pool: q.pool, swapBaseForQuote: !q.buy, referralTokenAccount: null,
      swapMode: SwapMode.ExactIn, amountIn: q.amountIn, minimumAmountOut: q.min,
    });
    const packed = await pack(tx, owner);
    send(res, 200, { ...packed, quote: q.view });
  } catch (e) { fail(res, e); }
}
