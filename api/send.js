// ------------------------------------------------------------------
// Orchard: the ZEC launchpad on Solana.
// api/send.js
// Every coin trades against ZEC on a Meteora dynamic bonding curve,
// harvests into a locked Meteora DAMM v2 pool, and half of every fee
// flows to Orchard holders as ZEC. The server builds each transaction
// and the user's wallet only signs it. No private keys live here.
// ------------------------------------------------------------------
// Relays wallet-signed transactions through our RPC and waits for confirmation.
import { conn, send, fail, body } from './_lib.js';
export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
    const { tx, lastValidBlockHeight } = body(req);
    const raw = Buffer.from(String(tx || ''), 'base64');
    if (raw.length < 64 || raw.length > 1300) return send(res, 400, { error: 'Bad transaction' });
    const c = conn();
    const sig = await c.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 3, preflightCommitment: 'confirmed' });
    const start = Date.now();
    while (Date.now() - start < 50_000) {
      const st = (await c.getSignatureStatuses([sig])).value[0];
      if (st?.err) return send(res, 400, { error: 'Transaction failed on chain', sig });
      if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return send(res, 200, { sig, ok: true });
      if (lastValidBlockHeight && (await c.getBlockHeight('confirmed')) > lastValidBlockHeight) return send(res, 408, { error: 'Transaction expired, please try again', sig });
      await new Promise(r => setTimeout(r, 1200));
    }
    send(res, 202, { sig, ok: false, pending: true });
  } catch (e) {
    const logs = e?.transactionLogs || e?.logs;
    fail(res, Object.assign(new Error(logs ? simLog(logs) : e.message), { status: 400 }));
  }
}
function simLog(logs) {
  const s = logs.join('\n');
  if (/insufficient|0x1\b/i.test(s)) return 'Not enough balance for this transaction.';
  if (/ExceededSlippage|slippage/i.test(s)) return 'Price moved too much. Try again or raise slippage.';
  return 'Transaction simulation failed.';
}
