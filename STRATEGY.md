# Sentinel — how the bot decides

Sentinel trades ETH, SOL and RAY against BTC on 15-minute candles, starting from
1 BTC of paper money. It is a trend follower with a hard risk brake, built around
one fact: the score is final BTC times (1 − worst drawdown), so a win that rides
a crash down is worth less than a smaller win that never draws down.

## The rules, in order

1. **Trend filter (entry).** An asset is bought only while it is in a confirmed
   uptrend: its close is at least 1% above its 12-hour simple moving average
   (48 candles), and that average has risen at least 0.35% over the last
   2 hours (8 candles). The average must be *rising*, not just flat: a bounce
   that only flattens a falling average is not a trend, and the bot stays out.
2. **Position size.** Each entry buys 30% of total holdings (BTC balance plus
   every position at its latest close). At most one position per asset per
   trend episode, so at most about 90% of holdings is ever invested and some
   BTC always stays in reserve.
3. **Exit.** The whole position is sold only on the trailing stop: when the
   close has given back 8% from the highest close since entry. A pullback
   under the average is *not* an exit — in the practice window the assets'
   pullbacks ran to 4.7% and every one recovered, so selling a dip gives the
   0.6% round-trip fee away and buys back higher. The stop is also the crash
   brake: any 8% giveback from the peak cuts the position, whatever the
   average says.
4. **Cooldown.** After an exit, the asset rests 6 hours (24 steps) before it
   can be bought again, so a whipsaw cannot re-enter immediately.
5. **Endgame.** No new buys in the last 3 hours (12 steps): a fill that late
   leaves no time to earn the 0.3% fee back before the closing sale.

## The ledger

The bot mirrors the replay's own books in exact integer arithmetic (BigInt,
no floats anywhere), so its decisions never ask for money it does not have:
the BTC balance, each position's quantity, each pending order, every position
marked at its latest close. A pending order settles on its asset's next line —
it filled at that line's open when the line closes exactly one step after the
decision, and it was rejected otherwise. Spends and quantities use the same
floors the replay uses (0.3% fee, floor at every step). At most one order per
asset is ever pending, so fills are unambiguous.

## Why this shape, tested

The kit's momentum baseline (buy an up candle, sell a down candle) scores
0.621 on the practice window: 440 trades, 21.2% drawdown — the fee and the
whipsaw eat it. A bare average crossing does the same at smaller scale. The
hysteresis bands (1% to enter, a rising average, an 8% stop instead of an
average exit) cut the practice window to 3 trades and a 1.79% drawdown.

Offline results on the kit's practice window (2026-12-01T00:15Z–2026-12-04T00:00Z,
288 steps, scored with the harness's own engine):

| run | score | final BTC | worst drawdown | trades |
| --- | --- | --- | --- | --- |
| Sentinel (this bot) | 1.040048 | 1.059013 | 1.79% | 3 buys, 0 sells |
| Buy-and-hold everything (33% each, reference) | 1.054376 | 1.080864 | 2.45% | 3 buys |
| Kit momentum baseline | 0.620892 | 0.787967 | 21.20% | 440 |
| Hold (never trades) | 1.000000 | 1.000000 | 0.00% | 0 |

The gap to buy-and-hold is the price of the trend filter: the bot enters
about 12 hours in, after the average confirms, instead of at the first open.

Robustness was checked on the time-reversed practice window (same prices,
falling instead of rising): Sentinel makes 1 trade, finishes at 0.997436 BTC
with a 1.60% drawdown, score 0.981439. It stays nearly flat in a falling
market instead of buying every bounce — the slope requirement keeps it out —
while still clearing the one-filled-trade bar for prize eligibility.

## Determinism

No randomness, no clock, no network, no environment, no input beyond the
candle lines. The same lines always give the same decisions: two full runs
over the 864-line practice window produce byte-identical decision logs.

## Run it

```sh
node main.ts
```

Reads one candle line per line on stdin (`{"asset":"ETH","t":…,"open":"…",
"high":"…","low":"…","close":"…","volume":"0"}`), answers each with exactly
one decision line on stdout (`{"action":"hold"}` or `{"action":"buy","pct":30}`
or `{"action":"sell","pct":100}`), then exits at end of input. Node 22.18 or
later, standard library only, no install step.
