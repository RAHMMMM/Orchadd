// Orchard shared helpers: RPC, Meteora DBC client, ZEC constants, storage, tx packing.
import { Connection, PublicKey, Keypair, Transaction, ComputeBudgetProgram } from '@solana/web3.js';
import { DynamicBondingCurveClient } from '@meteora-ag/dynamic-bonding-curve-sdk';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

// ---------- constants ----------
// ZEC on Solana, bridged 1:1 by NEAR OmniBridge. 8 decimals.
export const ZEC_MINT = new PublicKey(process.env.ZEC_MINT || 'A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS');
export const ZEC_DEC = 8;
export const TOKEN_DEC = 6;
export const SUPPLY = 1_000_000_000;

// Orchard Yield: share of the partner fee that goes to holders (rest to treasury).
export const HOLDER_SHARE = Number(process.env.HOLDER_SHARE || 0.8);
// Minimum holding to earn yield, in whole tokens (keeps payouts worth the network fee).
export const MIN_HOLD = Number(process.env.MIN_HOLD || 500_000);

export const env = {
  config: () => (process.env.ORCHARD_CONFIG || '').trim(),
  admin: () => (process.env.ORCHARD_ADMIN || '').trim(),
  treasury: () => (process.env.ORCHARD_TREASURY || process.env.ORCHARD_ADMIN || '').trim(),
  orchMint: () => (process.env.ORCH_MINT || '').trim(),
  exclude: () => (process.env.YIELD_EXCLUDE || '').split(',').map(s => s.trim()).filter(Boolean),
};

// ---------- RPC with fallback ----------
export const RPCS = [process.env.SOLANA_RPC, 'https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'].filter(Boolean);
let good = 0;
export async function rpcFetch(_url, init) {
  let last;
  for (let k = 0; k < RPCS.length; k++) {
    const i = (good + k) % RPCS.length;
    try {
      const r = await fetch(RPCS[i], init);
      if (r.status === 429 || r.status === 403 || r.status >= 500) { last = new Error('rpc ' + r.status); continue; }
      const txt = await r.text();
      if (/"code":\s*-32(0|6)\d\d/.test(txt) && /not available|disabled|excluded|too many|rate/i.test(txt)) { last = new Error(txt.slice(0, 120)); continue; }
      good = i;
      return new Response(txt, { status: r.status, headers: { 'content-type': 'application/json' } });
    } catch (e) { last = e; }
  }
  throw last || new Error('All RPCs failed');
}
let _conn, _client;
export const conn = () => (_conn ||= new Connection(RPCS[0], { commitment: 'confirmed', fetch: rpcFetch, disableRetryOnRateLimit: true }));
export const dbc = () => (_client ||= new DynamicBondingCurveClient(conn(), 'confirmed'));

// ---------- http helpers ----------
export function send(res, code, body, cache) {
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', cache || 'no-store');
  res.status(code).end(JSON.stringify(body, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));
}
export function body(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  return req.body;
}
export function pk(v, name = 'address') {
  try { return new PublicKey(String(v || '').trim()); } catch { const e = new Error('Invalid ' + name); e.status = 400; throw e; }
}
export function fail(res, e) {
  const code = e.status || 500;
  const msg = code === 500 ? cleanErr(e) : e.message;
  send(res, code, { error: msg });
}
export function cleanErr(e) {
  const m = String(e?.message || e || 'Something went wrong');
  if (/insufficient|0x1\b/i.test(m)) return 'Not enough balance for this transaction.';
  if (/slippage|exceeded/i.test(m)) return 'Price moved too much. Try again or raise slippage.';
  if (/blockhash/i.test(m)) return 'Network was busy. Please try again.';
  return m.length > 160 ? m.slice(0, 160) : m;
}

// ---------- amounts ----------
export const toUnits = (n, dec) => {
  const s = String(n).trim();
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') throw Object.assign(new Error('Invalid amount'), { status: 400 });
  const [w, f = ''] = s.split('.');
  return BigInt(w || '0') * 10n ** BigInt(dec) + BigInt((f + '0'.repeat(dec)).slice(0, dec) || '0');
};
export const fromUnits = (v, dec) => Number(BigInt(v.toString())) / 10 ** dec;

// sqrtPrice (Q64) -> price of 1 token in ZEC
const Q64 = 2n ** 64n;
export function priceZec(sqrtPrice) {
  const s = BigInt(sqrtPrice.toString());
  const r = Number((s * 10n ** 12n) / Q64) / 1e12;
  return r * r * 10 ** (TOKEN_DEC - ZEC_DEC);
}

// ---------- ZEC price in USD (cached) ----------
let zp = { at: 0, v: 0 };
export async function zecUsd() {
  if (Date.now() - zp.at < 60_000 && zp.v) return zp.v;
  const tries = [
    async () => { const j = await (await fetch(`https://lite-api.jup.ag/price/v3?ids=${ZEC_MINT.toBase58()}`)).json(); return Number(j[ZEC_MINT.toBase58()]?.usdPrice); },
    async () => { const j = await (await fetch('https://api.coingecko.com/api/v3/simple/price?ids=zcash&vs_currencies=usd')).json(); return Number(j.zcash?.usd); },
  ];
  for (const t of tries) { try { const v = await t(); if (v > 0) { zp = { at: Date.now(), v }; return v; } } catch {} }
  return zp.v || 0;
}

// ---------- tx packing ----------
// Adds priority fee, sets blockhash + payer, signs with any server-side keypairs, returns base64.
export async function pack(tx, payer, signers = [], cuPrice = 120_000) {
  const t = new Transaction();
  const hasCu = tx.instructions.some(ix => ix.programId.equals(ComputeBudgetProgram.programId));
  if (!hasCu) t.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: cuPrice }));
  t.add(...tx.instructions);
  const { blockhash, lastValidBlockHeight } = await conn().getLatestBlockhash('confirmed');
  t.recentBlockhash = blockhash; t.feePayer = payer;
  if (signers.length) t.partialSign(...signers);
  return { tx: t.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'), lastValidBlockHeight };
}
export const newKeypair = () => Keypair.generate();

// ---------- storage (Vercel Blob) ----------
export const blobReady = () => !!process.env.BLOB_READ_WRITE_TOKEN;
export async function blobPut(path, data, contentType) {
  const { put } = await import('@vercel/blob');
  const r = await put(path, data, { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType, cacheControlMaxAge: 60 });
  return r.url;
}
export async function blobGetJson(path, fallback) {
  try {
    const { list } = await import('@vercel/blob');
    const r = await list({ prefix: path, limit: 1 });
    const b = r.blobs.find(x => x.pathname === path);
    if (!b) return fallback;
    const j = await (await fetch(b.url + '?t=' + Date.now(), { cache: 'no-store' })).json();
    return j;
  } catch { return fallback; }
}

// ---------- settings: config address can live in env or blob ----------
export async function configAddress() {
  if (env.config()) return env.config();
  const s = await blobGetJson('orchard/settings.json', {});
  return s.config || '';
}

// ---------- admin auth: admin signs "orchard-admin:<unix minute>" ----------
export function checkAdmin(b) {
  const admin = env.admin();
  if (!admin) throw Object.assign(new Error('ORCHARD_ADMIN is not set'), { status: 403 });
  const { wallet, sig, ts } = b;
  if (wallet !== admin) throw Object.assign(new Error('Not the admin wallet'), { status: 403 });
  if (!ts || Math.abs(Date.now() / 1000 - Number(ts)) > 600) throw Object.assign(new Error('Signature expired, sign again'), { status: 403 });
  const ok = nacl.sign.detached.verify(new TextEncoder().encode('Orchard admin ' + ts), bs58.decode(sig || ''), new PublicKey(admin).toBytes());
  if (!ok) throw Object.assign(new Error('Bad admin signature'), { status: 403 });
  return new PublicKey(admin);
}

// ---------- token metadata (Metaplex) ----------
const MPL = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
function parseMeta(d) {
  let o = 65; const str = () => { const n = d.readUInt32LE(o); o += 4; const s = d.subarray(o, o + n).toString('utf8').replace(/\0/g, '').trim(); o += n; return s; };
  return { name: str(), symbol: str(), uri: str() };
}
const metaCache = new Map();
export async function metas(mints) {
  const need = mints.filter(m => !metaCache.has(m));
  for (let i = 0; i < need.length; i += 100) {
    const chunk = need.slice(i, i + 100);
    const pdas = chunk.map(m => PublicKey.findProgramAddressSync([Buffer.from('metadata'), MPL.toBuffer(), new PublicKey(m).toBuffer()], MPL)[0]);
    const infos = await conn().getMultipleAccountsInfo(pdas);
    await Promise.all(chunk.map(async (m, k) => {
      const inf = infos[k]; if (!inf) return;
      const md = parseMeta(inf.data); let j = {};
      try { const r = await fetch(md.uri, { signal: AbortSignal.timeout(4000) }); j = await r.json(); } catch {}
      metaCache.set(m, { name: md.name, symbol: md.symbol, uri: md.uri, image: j.image || '', description: j.description || '', twitter: j.twitter || '', telegram: j.telegram || '', website: j.website || '', createdOn: j.createdOn || '' });
    }));
  }
  return Object.fromEntries(mints.map(m => [m, metaCache.get(m) || null]));
}
