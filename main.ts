// Quiet Compass — Clean Hourly Solana (Dec 23) paper bot.
// Hello, batch, orders, bar: the bot speaks agent-fun/bars-replay/v1 through
// the vendored shim. Every 6 hourly bars it ranks the seven symbols by
// volatility-adjusted momentum and holds the top three trending names,
// sized inversely to volatility under the weight cap. A trailing stop and
// a negative-momentum exit guard each holding between rebalances.
import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, OrderInput } from './vendor/makefun-bars.ts';

const REBALANCE_EVERY = 12;     // bars between ranking rounds
const SCORE_THRESHOLD = 1.0;    // only strong trends qualify
const HOLDINGS = 3;             // names held at once
const STOP_FRACTION = 0.08;     // trailing stop below peak close since entry
const MAX_SLIPPAGE_BPS = 300;   // generous bound; impact on deep pools is tiny
const MIN_NOTIONAL = 2_000_000n; // 2 USDC, above the harness minimum

const closes = new Map<string, number[]>();
const peakSinceEntry = new Map<string, number>();
let barCount = 0;

function logReturns(prices: number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < prices.length; i++) out.push(Math.log(prices[i] / prices[i - 1]));
  return out;
}

function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const varSum = xs.reduce((a, b) => a + (b - mean) ** 2, 0);
  return Math.sqrt(varSum / (xs.length - 1));
}

// Momentum score: 12h log return per unit of hourly volatility.
function score(prices: number[]): { score: number; vol: number } | null {
  if (prices.length < 13) return null;
  const n = prices.length;
  const r12 = Math.log(prices[n - 1] / prices[n - 13]);
  const vol = stdev(logReturns(prices.slice(-13)));
  if (vol <= 0) return null;
  return { score: r12 / (vol * Math.sqrt(12)), vol };
}

function decide(state: BarsState): OrderInput[] {
  barCount++;
  for (const [symbol, bar] of state.latest) {
    const meta = state.symbols.get(symbol);
    if (!meta) continue;
    const price = Number(BigInt(bar.c)) / 10 ** meta.price_scale;
    const hist = closes.get(symbol) ?? [];
    if (hist[hist.length - 1] !== price || barCount === 1) hist.push(price);
    if (hist.length > 96) hist.shift();
    closes.set(symbol, hist);
    if (state.positions.has(symbol)) {
      peakSinceEntry.set(symbol, Math.max(peakSinceEntry.get(symbol) ?? price, price));
    }
  }
  if (state.warmingUp) return [];

  const orders: OrderInput[] = [];
  const held = [...state.positions.keys()];

  // Trailing-stop exits run every bar, not just at rebalance.
  const stopped = new Set<string>();
  for (const symbol of held) {
    const hist = closes.get(symbol) ?? [];
    const peak = peakSinceEntry.get(symbol);
    const last = hist[hist.length - 1];
    if (peak !== undefined && last !== undefined && last < peak * (1 - STOP_FRACTION)) {
      const qty = state.positions.get(symbol)?.qty ?? 0n;
      if (qty > 0n) {
        orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        stopped.add(symbol);
        peakSinceEntry.delete(symbol);
      }
    }
  }

  if (barCount % REBALANCE_EVERY !== 0) return orders;

  // Rank every symbol with enough history; keep only up-trending names.
  const ranked = [...closes.entries()]
    .map(([symbol, hist]) => ({ symbol, s: score(hist) }))
    .filter((x): x is { symbol: string; s: { score: number; vol: number } } =>
      x.s !== null && x.s.score > SCORE_THRESHOLD)
    .sort((a, b) => b.s.score - a.s.score)
    .slice(0, HOLDINGS);
  const wanted = new Set(ranked.map((x) => x.symbol));

  // Sell holdings that fell out of the top three.
  for (const symbol of held) {
    if (stopped.has(symbol) || wanted.has(symbol)) continue;
    const qty = state.positions.get(symbol)?.qty ?? 0n;
    if (qty > 0n) {
      orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      peakSinceEntry.delete(symbol);
    }
  }

  // Buy wanted names not yet held, inverse-volatility sized, cap-aware.
  // Sells in this same reply do not fund buys, so size off current cash.
  const fresh = ranked.filter((x) => !state.positions.has(x.symbol) && !stopped.has(x.symbol));
  if (fresh.length > 0 && state.cash > MIN_NOTIONAL) {
    const invVolSum = fresh.reduce((a, x) => a + 1 / x.s.vol, 0);
    const budget = (state.cash * 95n) / 100n;
    for (const x of fresh) {
      const share = (1 / x.s.vol) / invVolSum;
      let spend = BigInt(Math.floor(Number(budget) * share));
      const room = state.weightRoom(x.symbol);
      if (spend > room) spend = room;
      if (spend >= MIN_NOTIONAL) {
        orders.push({ side: 'buy', symbol: x.symbol, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }
  }
  return orders;
}

await runBars({ onBatch: (state) => decide(state) });
