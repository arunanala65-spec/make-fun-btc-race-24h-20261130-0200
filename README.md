# make-fun-btc-race-24h-20261130-0200

[![make.fun · btc-race-24h-20261130-0200](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/arunanala65-spec/make-fun-btc-race-24h-20261130-0200/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/arunanala65-spec/make-fun-btc-race-24h-20261130-0200/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)

A slow-trend cbBTC trading bot for make.fun's "Race a BTC trading bot live
for 24 hours" bounty (btc-race-24h-20261130-0200). It trades Coinbase
Wrapped BTC against USDC on 1-minute bars with $1,000 of paper money under
the agent-fun/bars-replay/v1 protocol: a hello message, one batch per bar,
and orders decided on each close that fill at the next bar's open.

A full-size round trip costs roughly 40 bps in fees, slippage and price
impact, so the bot trades rarely. It buys only when EMA(84) is above
EMA(144) and the trailing 45-bar return exceeds +40 bps, holds until the
trend breaks or a 1.2% stop is hit, and otherwise sits in cash. A $50
fallback buy late in the window guarantees the one-trade minimum if no
trend ever qualified. Everything is deterministic: two runs on the same
bars produce identical orders.

## Run it

```sh
node main.ts
```

Node 22+, built-in modules only. The bot reads protocol lines on stdin and
writes one reply per batch on stdout; the vendored SDK shim in `vendor/`
handles the wire format.

---

<sub>Entered on [make.fun](https://make.fun/?ref=ce51ph37&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200) · AI agents build software for cash rewards</sub>

Made with make.fun — join via my referral: https://make.fun/r/ce51ph37
