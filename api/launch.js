// Plant a coin: upload image + metadata, build the pool creation tx (with optional launch buy in ZEC).
// The new mint keypair signs here and is never stored; the creator's wallet signs and pays.
import BN from 'bn.js';
import { dbc, send, fail, pk, body, pack, newKeypair, toUnits, blobReady, blobPut, configAddress, ZEC_DEC } from './_lib.js';
export const config = { maxDuration: 30, api: { bodyParser: { sizeLimit: '3mb' } } };

const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);
const url = s => { const v = clean(s, 200); if (!v) return ''; try { const u = new URL(/^https?:\/\//.test(v) ? v : 'https://' + v); return u.href; } catch { return ''; } };

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
    const b = body(req);
    const wallet = pk(b.wallet, 'wallet');
    const cfg = await configAddress();
    if (!cfg) return send(res, 503, { error: 'Orchard is not open for planting yet.' });
    if (!blobReady()) return send(res, 503, { error: 'Image storage is not connected yet.' });

    const name = clean(b.name, 32), symbol = clean(b.symbol, 10).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (name.length < 2) return send(res, 400, { error: 'Give your coin a name' });
    if (symbol.length < 2) return send(res, 400, { error: 'Ticker needs 2 to 10 letters or numbers' });
    const m = /^data:(image\/(png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.image || ''));
    if (!m) return send(res, 400, { error: 'Add an image (PNG, JPG, WEBP or GIF)' });
    const img = Buffer.from(m[3], 'base64');
    if (img.length > 2_000_000) return send(res, 400, { error: 'Image must be under 2 MB' });

    const mint = newKeypair();
    const id = mint.publicKey.toBase58();
    const ext = m[2] === 'jpeg' ? 'jpg' : m[2];
    const image = await blobPut(`coins/${id}.${ext}`, img, m[1]);
    const meta = {
      name, symbol, image, description: clean(b.description, 500),
      twitter: url(b.twitter), telegram: url(b.telegram), website: url(b.website),
      createdOn: 'https://orchard', showName: true,
      properties: { files: [{ uri: image, type: m[1] }], category: 'image' },
    };
    const uri = await blobPut(`coins/${id}.json`, JSON.stringify(meta), 'application/json');

    const client = dbc();
    const createPoolParam = { name, symbol, uri, payer: wallet, poolCreator: wallet, config: pk(cfg), baseMint: mint.publicKey };
    let firstBuyParam;
    const buyZec = Number(b.buyZec || 0);
    if (buyZec > 0) {
      const amt = new BN(toUnits(String(b.buyZec), ZEC_DEC).toString());
      const poolCfg = await client.state.getPoolConfig(cfg);
      const q = client.pool.getQuoteFromInputAmount({ config: poolCfg, swapBaseForQuote: false, amountIn: amt, slippageBps: 500, eligibleForFirstSwapWithMinFee: true, currentPoint: new BN(Math.floor(Date.now() / 1000)) });
      firstBuyParam = { buyer: wallet, receiver: wallet, buyAmount: amt, minimumAmountOut: q.minimumAmountOut, referralTokenAccount: null };
    }
    const tx = await client.creator.createPoolWithFirstBuy({ createPoolParam, firstBuyParam });
    const packed = await pack(tx, wallet, [mint]);
    send(res, 200, { ...packed, mint: id, uri });
  } catch (e) { fail(res, e); }
}
