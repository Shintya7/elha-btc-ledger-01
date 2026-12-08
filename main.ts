// Sentinel: a BTC Ledger bot for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most BTC".
//
// The bot trades ETH, SOL and RAY against BTC on 15-minute candles. It is a trend
// follower with a hard risk brake: it buys an asset only while the asset is in a
// confirmed uptrend (close 1% above its 12-hour average and that average rising by
// at least 0.35% over the last 2 hours — a bounce that only flattens the average is
// not a trend), and it exits the whole position only when the price gives back 8%
// from its peak since entry (trailing stop). The 1% band is hysteresis: at
// 15-minute noise of ~0.4% a step, a bare average crossing whipsaws, and each round
// trip costs 0.6% in fees. After an exit the asset rests for 6 hours before it can
// be bought again. It never buys in the last 3 hours, when a fill would leave no
// time to earn the fee back.
//
// Why this shape: the score is final BTC times (1 - worst drawdown), so a win that
// rides a crash down is worth less than a smaller win that never draws down. The
// trailing stop caps how far any position can fall from its best mark, and the
// trend filter keeps the bot out of falling assets entirely. Each trade costs
// 0.3% in and 0.3% out, so the bot trades rarely: at most one position per asset
// per trend episode, 30% of total holdings per entry.
//
// The ledger: the bot mirrors the replay's own books in BigInt, exactly as the
// rules state them, so its decisions never ask for money it does not have: the
// BTC balance, each position's quantity, each pending order, and every position
// marked at its latest close. A pending order settles on its asset's next line:
// it filled at that line's open when the line closes exactly one step after the
// decision, and it was rejected otherwise. Spends and quantities use the same
// floors the replay uses (fee 30 bps, floor at every step).
//
// Deterministic: no randomness, no clock, no network, no environment, no input
// beyond the candle lines. The same lines always give the same decisions.

const STEP_MS = 15 * 60_000;
const SMA_LEN = 48; // 48 candles = 12 hours
const SMA_RISE_LOOKBACK = 8; // the average must be higher than 8 candles ago
const SLOPE_BPS = 35; // the average must rise by at least this much over the lookback (a bounce that only flattens it is not a trend)
const BUY_PCT = 30; // percent of total holdings per entry
const STOP_BPS = 800; // 8% trailing stop from the peak since entry
const ENTRY_BPS = 100; // buy only when the close clears its average by this much (hysteresis)
const COOLDOWN_STEPS = 24; // steps to wait after an exit before re-entering the same asset
const NO_BUY_AFTER_STEP = 276; // no new buys in the last 12 steps (3 hours)
const FEE_BPS = 30n;
const BPS = 10_000n;
const QTY_PER_UNIT = 10n ** 12n;

const HOLD_LINE = '{"action":"hold"}\n';

/** One asset's state: its closes, its average history, its position, its pending order. */
interface AssetState {
  closes: bigint[]; // closes seen, oldest first
  smaHistory: bigint[]; // sum of the last SMA_LEN closes at each step (undefined until SMA_LEN closes)
  qty: bigint; // units held, in 10^-12 units
  latestClose: bigint; // latest close seen
  pending: { side: 'buy' | 'sell'; amount: bigint; t: number } | null; // amount: buy spend (pBTC) or sell qty
  peak: bigint; // highest close since the current position was entered (0 when flat)
  cooldownUntil: number; // step index before which no new entry is allowed (0 = none)
}

const assets = new Map<string, AssetState>();
let btc = 1_000_000_000_000n; // pBTC; starts at 1 BTC
let firstT: number | null = null;

/** Total holdings: BTC balance plus every position at its latest close, no fee. */
function totalHoldings(): bigint {
  let e = btc;
  for (const s of assets.values()) {
    if (s.qty > 0n) e += (s.qty * s.latestClose) / QTY_PER_UNIT;
  }
  return e;
}

/** The spend of pending buys still waiting to fill (their BTC is spoken for). */
function pendingBuySpend(): bigint {
  let sum = 0n;
  for (const s of assets.values()) {
    if (s.pending !== null && s.pending.side === 'buy') sum += s.pending.amount;
  }
  return sum;
}

function stateFor(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { closes: [], smaHistory: [], qty: 0n, latestClose: 0n, pending: null, peak: 0n, cooldownUntil: 0 };
    assets.set(asset, s);
  }
  return s;
}

/** Settle the asset's pending order against this line: filled at its open when this line is the very next step. */
function settle(s: AssetState, line: { t: number; open: bigint }): void {
  const p = s.pending;
  if (p === null) return;
  s.pending = null;
  if (line.t !== p.t + STEP_MS) return; // rejected: no candle at the next step; nothing changed
  if (p.side === 'buy') {
    const afterFee = (p.amount * (BPS - FEE_BPS)) / BPS;
    const q = (afterFee * QTY_PER_UNIT) / line.open;
    if (q === 0n) return; // rejected at the fill: quantity floored to 0
    btc -= p.amount;
    s.qty += q;
  } else {
    const gross = (p.amount * line.open) / QTY_PER_UNIT;
    const proceeds = (gross * (BPS - FEE_BPS)) / BPS;
    btc += proceeds;
    s.qty -= p.amount;
  }
}

/** Sum of the last SMA_LEN closes, or null when fewer closes exist. */
function smaSum(s: AssetState): bigint | null {
  if (s.closes.length < SMA_LEN) return null;
  let sum = 0n;
  for (let i = s.closes.length - SMA_LEN; i < s.closes.length; i++) sum += s.closes[i]!;
  return sum;
}

/** The decision for one candle line. */
function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD_LINE;
  }
  if (c === null || typeof c !== 'object') return HOLD_LINE;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD_LINE;
  }
  const assetName = asset as string;
  const tNum = t as number;
  const openPrice = BigInt(open as string);
  const closePrice = BigInt(close as string);
  if (openPrice <= 0n || closePrice <= 0n) return HOLD_LINE;

  if (firstT === null) firstT = tNum;
  const step = Math.round((tNum - firstT) / STEP_MS);

  const s = stateFor(assetName);
  settle(s, { t: tNum, open: openPrice });
  s.latestClose = closePrice;
  s.closes.push(closePrice);
  if (s.closes.length > SMA_LEN + SMA_RISE_LOOKBACK) s.closes.shift();
  const sum = smaSum(s);
  if (sum !== null) s.smaHistory.push(sum);
  if (s.smaHistory.length > SMA_RISE_LOOKBACK + 1) s.smaHistory.shift();

  const holding = s.qty > 0n || (s.pending !== null && s.pending.side === 'buy');
  if (holding && s.qty > 0n && closePrice > s.peak) s.peak = closePrice;

  // Exit: the trailing stop only. A pullback under the average is not an exit: in
  // the practice window the assets' pullbacks ran to 4.7% and every one recovered,
  // so selling a dip gives the fee away and buys back higher. The stop cuts the
  // position when it has given back 8% from its peak since entry, whatever the
  // average says, which is also the crash brake.
  if (s.qty > 0n && s.pending === null && sum !== null) {
    const stoppedOut = s.peak > 0n && closePrice * BPS <= s.peak * (BPS - BigInt(STOP_BPS));
    if (stoppedOut) {
      const e = totalHoldings();
      const left = s.qty;
      const q = (e * QTY_PER_UNIT) / closePrice;
      if (q !== 0n && left > 0n) {
        const sellQty = q >= left ? left : q;
        s.pending = { side: 'sell', amount: sellQty, t: tNum };
        s.peak = 0n;
        s.cooldownUntil = step + COOLDOWN_STEPS;
        return '{"action":"sell","pct":100}\n';
      }
    }
    return HOLD_LINE;
  }

  // Entry: confirmed uptrend, flat, nothing pending, past any cooldown, and early enough to earn the fee back.
  if (!holding && s.pending === null && step >= s.cooldownUntil && step < NO_BUY_AFTER_STEP && sum !== null && s.smaHistory.length > SMA_RISE_LOOKBACK) {
    const aboveAverage = closePrice * BigInt(SMA_LEN) * BPS > sum * (BPS + BigInt(ENTRY_BPS));
    const prevSum = s.smaHistory[s.smaHistory.length - 1 - SMA_RISE_LOOKBACK]!;
    const rising = sum * BPS > prevSum * (BPS + BigInt(SLOPE_BPS));
    if (aboveAverage && rising) {
      const e = totalHoldings();
      const spend = (e * BigInt(BUY_PCT)) / 100n;
      if (spend > 0n && spend <= btc - pendingBuySpend()) {
        s.pending = { side: 'buy', amount: spend, t: tNum };
        s.peak = closePrice;
        return `{"action":"buy","pct":${BUY_PCT}}\n`;
      }
    }
  }
  return HOLD_LINE;
}

/** Every line of stdin, split on "\n" alone and decoded as UTF-8; each answered before the next is read. */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(decide(line))) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
