// Slow-trend BTC bot for the make.fun 24-hour cbBTC race (agent-fun/bars-replay/v1).
//
// Idea: on 1-minute bars a full-size round trip costs roughly 40 bps once the
// 4 bps fee, 2 bps modelled slippage and constant-product price impact on a
// ~$650k-deep pool are counted on both sides, while a typical 1-minute move
// is only a few bps. Scalping therefore bleeds fees. This bot trades rarely:
// it only buys when a slow uptrend is already established and still has
// short-term momentum, then holds until the trend breaks or a hard stop is
// hit. The rest of the time it sits in cash, which cannot lose.
//
// Rules (decided on each bar close, filled at the next bar open):
//   - Track EMA(72) and EMA(120) of closes, each seeded with the mean of its
//     first span of closes, plus the trailing 45-bar return.
//   - Buy in two stages when flat, EMA(72) > EMA(120), the 45-bar return
//     exceeds +40 bps, and at least 60 bars have passed since the last
//     exit: half the cash first, the rest on a later bar while the trend
//     still holds. Staging halves the price impact of the first fill if
//     the race pool is thinner than the dev pool. The momentum condition
//     keeps the bot out of the first weak cross of a sideways market.
//   - Sell the whole position when EMA(72) falls back below EMA(120), or
//     when the position is worth 1.2% less than its cost at the close.
//     (Tested and rejected by block bootstrap: a fixed max-hold time
//     exit, trailing stops, strong-cross entries without momentum,
//     adaptive cooldowns and a breakeven profit-lock — each was neutral
//     or worse than this simpler rule set across 200 resampled windows.)
//   - Guardrail fallback: the race requires at least one filled trade. If
//     nothing has filled by bar 1350 of the 1440-bar window, buy $25 worth
//     once (retried while it keeps being refused) so the entry still meets
//     the bar at a cost of a few cents instead of failing it outright.
//   - No new trend entries after bar 1380: a round trip costs ~40 bps and
//     the window ends at 1440, so a late entry cannot earn its costs back.
//
// Everything is deterministic: float64 EMA arithmetic on + - * / only, no
// clock, no environment, no randomness. The hello, batch and orders flow is
// handled by the vendored make.fun SDK shim; this file only decides orders
// bar by bar.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const FAST_SPAN = 72;
const SLOW_SPAN = 120;
const MOM_BARS = 45;
const MOM_MIN_BPS = 40;
const STOP_BPS = 120n;
const COOLDOWN_BARS = 60;
const MAX_SLIPPAGE_BPS = 150;
const LAST_ENTRY_SEQ = 1380;
const FALLBACK_SEQ = 1350;
const FALLBACK_LAST_SEQ = 1430;
const FALLBACK_QUOTE_UNITS = 25_000_000n; // $25 in micro-USDC

class Ema {
  readonly span: number;
  warm: number[] = [];
  value: number | null = null;

  constructor(span: number) {
    this.span = span;
  }

  push(close: number): void {
    if (this.value !== null) {
      this.value += (2 / (this.span + 1)) * (close - this.value);
      return;
    }
    this.warm.push(close);
    if (this.warm.length === this.span) {
      this.value = this.warm.reduce((a, x) => a + x, 0) / this.span;
      this.warm = [];
    }
  }
}

const fast = new Ema(FAST_SPAN);
const slow = new Ema(SLOW_SPAN);
const closes: number[] = [];
let filledOrders = 0;
let lastExitSeq = -1_000_000;
let stagedDone = false;

function momentumBps(): number | null {
  if (closes.length <= MOM_BARS) return null;
  const now = closes[closes.length - 1]!;
  const then = closes[closes.length - 1 - MOM_BARS]!;
  if (then === 0) return null;
  return (now / then - 1) * 10_000;
}

function buyOrder(state: BarsState, spend: bigint): OrderInput | null {
  const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
  const room = state.weightRoom(SYMBOL);
  let amount = spend;
  if (amount > state.cash) amount = state.cash;
  if (amount > room) amount = room;
  // Bound the order's own price impact: on a single-hop pool the impact is
  // about amount/depth, so cap the spend at 25 bps of the latest close's
  // depth (with a $100 floor so the small fallback buy is never blocked).
  // At the dev window's ~$650k depth this cap sits above $1,600 and never
  // binds; it only protects the bot if the race pool is far thinner.
  const depth = state.depthAt(SYMBOL);
  if (depth !== null && depth.length > 0) {
    let cap = depth[0]! / 400n;
    if (cap < 100_000_000n) cap = 100_000_000n;
    if (amount > cap) amount = cap;
  }
  if (amount < minNotional || amount <= 0n) return null;
  return { side: 'buy', symbol: SYMBOL, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS };
}

await runBars({
  onBatch(state, batch) {
    for (const fill of batch.fills) {
      if (fill.status === 'filled') filledOrders++;
    }

    let fresh = false;
    for (const bar of batch.bars) {
      if (bar.symbol !== SYMBOL) continue;
      fresh = true;
      const close = Number(bar.c);
      fast.push(close);
      slow.push(close);
      closes.push(close);
      if (closes.length > MOM_BARS + 1) closes.shift();
    }

    if (state.warmingUp || !fresh) return [];

    const held = state.positions.get(SYMBOL);
    if (held !== undefined) {
      const trendBroken = fast.value !== null && slow.value !== null && fast.value < slow.value;
      const value = state.value(SYMBOL, held.qty);
      const stopped = value * 10_000n <= held.cost * (10_000n - STOP_BPS);
      if (trendBroken || stopped) {
        lastExitSeq = batch.seq;
        stagedDone = false;
        return [{ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      if (!stagedDone) {
        const momNow = momentumBps();
        const stillTrending = fast.value !== null && slow.value !== null && fast.value > slow.value;
        if (stillTrending && momNow !== null && momNow > MOM_MIN_BPS && state.cash > 0n) {
          stagedDone = true;
          const top = buyOrder(state, state.cash);
          return top === null ? [] : [top];
        }
      }
      return [];
    }

    const mom = momentumBps();
    const trending = fast.value !== null && slow.value !== null && fast.value > slow.value;
    if (trending && mom !== null && mom > MOM_MIN_BPS && batch.seq - lastExitSeq > COOLDOWN_BARS && batch.seq <= LAST_ENTRY_SEQ) {
      const order = buyOrder(state, state.cash / 2n);
      return order === null ? [] : [order];
    }

    if (filledOrders === 0 && batch.seq >= FALLBACK_SEQ && batch.seq <= FALLBACK_LAST_SEQ) {
      const order = buyOrder(state, FALLBACK_QUOTE_UNITS);
      return order === null ? [] : [order];
    }

    return [];
  },
});
