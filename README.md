# elha-btc-ledger-01

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Shintya7/elha-btc-ledger-01/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Shintya7/elha-btc-ledger-01/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Sentinel trades ETH, SOL and RAY against BTC on 15-minute candles, starting from 1 BTC of paper money. It buys only a confirmed uptrend — close 1% above its 12-hour average with that average rising — and exits only on an 8% trailing stop from the peak since entry, so it rides trends, never sells a dip, and cuts any position that gives back 8%. On the kit's practice window it scores 1.040048 BTC (final 1.059013 BTC, worst drawdown 1.79%) on just 3 trades. See STRATEGY.md for the full rules and the test evidence.

## Run it

```sh
node main.ts
```

Reads one candle line per line on stdin and answers each with exactly one decision line on stdout, then exits at end of input. Node 22.18 or later, standard library only, no install step.

---

<sub>Entered on [make.fun](https://make.fun/?ref=px0jp2xy&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
