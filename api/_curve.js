// The Orchard curve. Every coin is quoted in ZEC on a Meteora dynamic bonding curve.
//
//   Plant    : coin launches at INITIAL_MCAP_ZEC market cap
//   Grow     : price rises along the curve as people buy with ZEC
//   Harvest  : at HARVEST_MCAP_ZEC the curve fills and liquidity moves to a Meteora DAMM v2 pool,
//              100% of that liquidity locked forever
//
// Fees (paid in ZEC, every trade):
//   first 60s : anti sniper fee falls from 50% to 1%
//   after     : 1% base fee, plus a dynamic fee when the market is volatile
//   split     : 50% to the coin's creator, 50% to Orchard Yield (holders of the Orchard token)
import {
  buildCurveWithMarketCap, TokenType, TokenDecimal, ActivationType, CollectFeeMode,
  MigrationOption, MigrationFeeOption, BaseFeeMode,
} from '@meteora-ag/dynamic-bonding-curve-sdk';
import { ZEC_DEC, SUPPLY } from './_lib.js';

export const INITIAL_MCAP_ZEC = Number(process.env.INITIAL_MCAP_ZEC || 8);
export const HARVEST_MCAP_ZEC = Number(process.env.HARVEST_MCAP_ZEC || 120);

export const CURVE_SPEC = {
  token: {
    tokenType: TokenType.SPLToken,
    tokenBaseDecimal: TokenDecimal.SIX,
    tokenQuoteDecimal: ZEC_DEC,
    tokenAuthorityOption: 1, // Immutable: no one can mint more
    totalTokenSupply: SUPPLY,
    leftover: 0,
  },
  fee: {
    baseFeeParams: {
      baseFeeMode: BaseFeeMode.FeeSchedulerExponential,
      feeSchedulerParam: { startingFeeBps: 5000, endingFeeBps: 100, numberOfPeriod: 60, totalDuration: 60 },
    },
    dynamicFeeEnabled: true,
    collectFeeMode: CollectFeeMode.QuoteToken, // all fees land in ZEC
    creatorTradingFeePercentage: 50,
    poolCreationFee: 0,
    enableFirstSwapWithMinFee: true, // the creator's launch buy skips the anti sniper fee
  },
  migration: {
    migrationOption: MigrationOption.MET_DAMM_V2,
    migrationFeeOption: MigrationFeeOption.FixedBps100,
    migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
  },
  liquidityDistribution: {
    partnerPermanentLockedLiquidityPercentage: 50,
    partnerLiquidityPercentage: 0,
    creatorPermanentLockedLiquidityPercentage: 50,
    creatorLiquidityPercentage: 0,
  },
  lockedVesting: { totalLockedVestingAmount: 0, numberOfVestingPeriod: 0, cliffUnlockAmount: 0, totalVestingDuration: 0, cliffDurationFromMigrationTime: 0 },
  activationType: ActivationType.Timestamp,
  initialMarketCap: INITIAL_MCAP_ZEC,
  migrationMarketCap: HARVEST_MCAP_ZEC,
};

export const curveParams = () => buildCurveWithMarketCap(CURVE_SPEC);
