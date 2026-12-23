// Orchard Yield helpers: holder snapshot of the Orchard token and pending ZEC across all pools.
import { PublicKey } from '@solana/web3.js';
import { conn, dbc, env, configAddress, fromUnits, blobGetJson, ZEC_DEC, MIN_HOLD, HOLDER_SHARE } from './_lib.js';

const TOKEN = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const TOKEN22 = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');

let snap = { at: 0, mint: '', v: null };
// Every wallet holding the Orchard token. Program-owned accounts (pools, vaults) are left out.
export async function holders(force = false) {
  const mint = env.orchMint();
  if (!mint) return null;
  if (!force && snap.v && snap.mint === mint && Date.now() - snap.at < 10 * 60_000) return snap.v;
  const c = conn();
  const mintPk = new PublicKey(mint);
  const info = await c.getAccountInfo(mintPk);
  if (!info) throw new Error('Orchard token mint not found');
  const program = info.owner.equals(TOKEN22) ? TOKEN22 : TOKEN;
  const dec = info.data[44];
  const filters = [{ memcmp: { offset: 0, bytes: mint } }];
  if (program.equals(TOKEN)) filters.push({ dataSize: 165 });
  const accts = await c.getProgramAccounts(program, { filters, dataSlice: { offset: 32, length: 40 } });
  const exclude = new Set(env.exclude());
  const by = new Map();
  for (const a of accts) {
    const owner = new PublicKey(a.account.data.subarray(0, 32));
    const amt = a.account.data.readBigUInt64LE(32);
    if (amt === 0n) continue;
    const o = owner.toBase58();
    if (exclude.has(o) || !PublicKey.isOnCurve(owner.toBytes())) continue;
    by.set(o, (by.get(o) || 0n) + amt);
  }
  const minRaw = BigInt(Math.floor(MIN_HOLD)) * 10n ** BigInt(dec);
  const list = [...by.entries()].map(([owner, amt]) => ({ owner, amt })).sort((a, b) => (b.amt > a.amt ? 1 : -1));
  const eligible = list.filter(h => h.amt >= minRaw);
  const eligibleSupply = eligible.reduce((s, h) => s + h.amt, 0n);
  const v = { mint, dec, program: program.toBase58(), holders: list.length, all: list, eligible, eligibleSupply, minRaw };
  snap = { at: Date.now(), mint, v };
  return v;
}

// Unclaimed Orchard share of fees across every pool (in ZEC units).
export async function pendingPartnerFees() {
  const cfg = await configAddress();
  if (!cfg) return { total: 0n, pools: [] };
  const pools = await dbc().state.getPoolsByConfig(cfg);
  const withFees = pools.map(p => ({ pool: p.publicKey, fee: BigInt(p.account.poolState.partnerQuoteFee.toString()), baseFee: BigInt(p.account.poolState.partnerBaseFee.toString()) })).filter(p => p.fee > 0n);
  return { total: withFees.reduce((s, p) => s + p.fee, 0n), pools: withFees };
}

export async function history() {
  return blobGetJson('orchard/yield.json', { totalPaidZec: 0, epochs: [] });
}

export const holderShare = HOLDER_SHARE;
export const pendingForHolders = total => fromUnits(BigInt(Math.floor(Number(total) * HOLDER_SHARE)), ZEC_DEC);
