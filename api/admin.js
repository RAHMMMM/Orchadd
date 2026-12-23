// Admin actions. Every call carries a fresh signature from ORCHARD_ADMIN ("Orchard admin <unix seconds>").
//   config      -> tx that creates the Orchard ZEC curve config (admin = fee claimer)
//   saveConfig  -> store the config address once it is on chain
//   harvest     -> txs that claim the Orchard share of fees (ZEC) from every pool into the admin wallet
//   distribute  -> snapshot holders and build ZEC payout txs, pro rata, for amountZec
//   record      -> log a finished payout epoch for the public Yield page
import BN from 'bn.js';
import { Transaction, PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { dbc, conn, send, fail, pk, body, pack, newKeypair, checkAdmin, env, toUnits, fromUnits, blobPut, blobReady, blobGetJson, configAddress, ZEC_MINT, ZEC_DEC, HOLDER_SHARE } from './_lib.js';
import { curveParams } from './_curve.js';
import { holders, pendingPartnerFees, history } from './_yield.js';
export const config = { maxDuration: 60 };

const PER_TX = 5; // payouts per transaction (ATA create + transfer each)

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
    const b = body(req);
    const admin = checkAdmin(b);
    const client = dbc();

    if (b.action === 'config') {
      if (await configAddress()) return send(res, 409, { error: 'Orchard config already exists' });
      const cfg = newKeypair();
      const treasury = env.treasury() ? pk(env.treasury()) : admin;
      const tx = await client.partner.createConfig2({
        ...curveParams(), config: cfg.publicKey, feeClaimer: admin, leftoverReceiver: treasury, quoteMint: ZEC_MINT, payer: admin, transferFeeParameters: null,
      });
      return send(res, 200, { ...(await pack(tx, admin, [cfg])), config: cfg.publicKey.toBase58() });
    }

    if (b.action === 'saveConfig') {
      const cfg = pk(b.config, 'config');
      const pc = await client.state.getPoolConfig(cfg);
      if (!pc) return send(res, 404, { error: 'Config not found on chain yet' });
      if (!pc.feeClaimer.equals(admin)) return send(res, 403, { error: 'Config fee claimer is not the admin' });
      if (!pc.quoteMint.equals(ZEC_MINT)) return send(res, 400, { error: 'Config is not quoted in ZEC' });
      if (!blobReady()) return send(res, 200, { ok: true, note: 'Set ORCHARD_CONFIG=' + cfg.toBase58() + ' in Vercel env (storage not connected)' });
      const s = await blobGetJson('orchard/settings.json', {});
      await blobPut('orchard/settings.json', JSON.stringify({ ...s, config: cfg.toBase58(), savedAt: Date.now() }), 'application/json');
      return send(res, 200, { ok: true, config: cfg.toBase58() });
    }

    if (b.action === 'harvest') {
      const { pools, total } = await pendingPartnerFees();
      if (!pools.length) return send(res, 200, { txs: [], totalZec: 0 });
      const txs = [];
      for (let i = 0; i < pools.length; i += 3) {
        const t = new Transaction();
        for (const p of pools.slice(i, i + 3)) {
          const ix = await client.partner.claimPartnerTradingFee({ feeClaimer: admin, payer: admin, pool: p.pool, maxBaseAmount: new BN(p.baseFee.toString()), maxQuoteAmount: new BN(p.fee.toString()) });
          t.add(...ix.instructions);
        }
        txs.push(await pack(t, admin));
      }
      return send(res, 200, { txs, totalZec: fromUnits(total, ZEC_DEC), pools: pools.length });
    }

    if (b.action === 'distribute') {
      const amount = toUnits(String(b.amountZec || 0), ZEC_DEC);
      if (amount <= 0n) return send(res, 400, { error: 'Enter the ZEC amount to pay out' });
      const snap = await holders(true);
      if (!snap) return send(res, 400, { error: 'Set ORCH_MINT first' });
      if (!snap.eligible.length) return send(res, 400, { error: 'No eligible holders yet' });
      const src = getAssociatedTokenAddressSync(ZEC_MINT, admin, false, TOKEN_PROGRAM_ID);
      const bal = BigInt((await conn().getTokenAccountBalance(src)).value.amount);
      if (bal < amount) return send(res, 400, { error: `Admin wallet holds ${fromUnits(bal, ZEC_DEC)} ZEC, less than the payout` });
      const pay = snap.eligible.map(h => ({ owner: h.owner, raw: (amount * h.amt) / snap.eligibleSupply })).filter(p => p.raw >= 1000n); // drop dust under 0.00001 ZEC
      const txs = [];
      for (let i = 0; i < pay.length; i += PER_TX) {
        const t = new Transaction();
        for (const p of pay.slice(i, i + PER_TX)) {
          const owner = new PublicKey(p.owner);
          const ata = getAssociatedTokenAddressSync(ZEC_MINT, owner, false, TOKEN_PROGRAM_ID);
          t.add(createAssociatedTokenAccountIdempotentInstruction(admin, ata, owner, ZEC_MINT, TOKEN_PROGRAM_ID));
          t.add(createTransferCheckedInstruction(src, ZEC_MINT, ata, admin, p.raw, ZEC_DEC, [], TOKEN_PROGRAM_ID));
        }
        txs.push(await pack(t, admin, [], 60_000));
      }
      return send(res, 200, { txs, recipients: pay.length, payouts: pay.map(p => ({ owner: p.owner, zec: fromUnits(p.raw, ZEC_DEC) })), holderShare: HOLDER_SHARE });
    }

    if (b.action === 'record') {
      if (!blobReady()) return send(res, 503, { error: 'Storage not connected' });
      const h = await history();
      const paid = {};
      for (const p of (b.payouts || [])) paid[String(p.owner)] = Number(p.zec) || 0;
      const zec = Object.values(paid).reduce((s, v) => s + v, 0);
      h.epochs = [...(h.epochs || []), { t: Math.floor(Date.now() / 1000), zec, recipients: Object.keys(paid).length, sigs: (b.sigs || []).slice(0, 200), paid }].slice(-60);
      h.totalPaidZec = Number(h.totalPaidZec || 0) + zec;
      await blobPut('orchard/yield.json', JSON.stringify(h), 'application/json');
      return send(res, 200, { ok: true, totalPaidZec: h.totalPaidZec });
    }

    send(res, 400, { error: 'Unknown action' });
  } catch (e) { fail(res, e); }
}
