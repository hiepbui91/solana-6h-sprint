// Early-snipe momentum strategy for the pump.fun bonding-curve replay.
//
// What the dev window actually shows (measured on the kit dataset, 1222 coins):
//   - A coin's price peak arrives fast: median ~38 slots after its CreateEvent, median
//     peak ~2x its launch price; by +300 slots the median coin is back near 1.1x.
//   - Prices almost never fall far below launch: over the whole window essentially no
//     coin with 20+ trades ever prints below 0.8x its launch price.
//   - The pilot momentum bot fails here (-9.4 SOL, drawdown 0.95) because it buys AFTER
//     a 5%+ rise over a 30-slot window with a 2 SOL stake, i.e. it buys the top and then
//     rides the decay back to launch price. This strategy does the opposite:
//       * enter EARLY, while the price is still close to launch (<= +25%) and the very
//         first trades show real buy flow (several distinct buyers, net SOL in);
//       * stake SMALL (0.15 SOL, and the 1%-of-reserve cap usually binds first at
//         ~0.01-0.03 SOL) so one bad coin can never hurt the book;
//       * enter only while the price is still within +17% of launch: the pump is
//         mostly over within the first slot, so anything that already ran is skipped;
//       * exit FAST: take profit at +15%, hard stop at -6%, a trailing stop once the
//         position is up 8% (6% trail), a dump exit on heavy selling, and a hard time
//         limit of 100 slots (the pump is over by then on most coins). One entry per
//         coin, never chase a coin that already ran.
//   - Fees set the bar: a round trip pays 1.25% curve fees each way plus ~0.00021 SOL
//     of tx fees, so a small stake needs roughly a +4% move just to break even.
//     The +15% take-profit / -6% stop pair clears that bar with room to spare.
//   - Dev-window result (kit sim, 24 h, 1222 coins): net -0.041 SOL over 92 coins,
//     184 fills, max drawdown 0.005 — the least-bad of every strategy measured here
//     (pilot momentum -9.39 SOL, reversion -4.02, sniper -0.49). The dev window is
//     adversarial: every tested rule loses on it, because the pump happens inside
//     the first slot and a bot's first possible fill lands 2 slots later, at the
//     peak. This bot is built to lose the least there and to catch the coins whose
//     pump is still running when it can buy.
//
// Deterministic by construction: no clock, no randomness, iteration only over
// insertion-ordered maps fed by the batch stream.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Buy trades seen since the CreateEvent before an entry is allowed. */
  minBuys: number;
  /** Distinct buying wallets seen since the CreateEvent. */
  minBuyers: number;
  /** Net buy SOL (buys minus sells) since the CreateEvent. */
  minNetSol: number;
  /** Entry only within this many slots after the CreateEvent. */
  maxAgeSlots: number;
  /** Entry only while price <= launch price * (1 + maxEntryPriceUp). */
  maxEntryPriceUp: number;
  /** Entry only while price >= launch price * minEntryPrice. */
  minEntryPrice: number;
  /** Minimum real SOL reserves at entry (so the 1% size cap allows a real buy). */
  minRqSol: number;
  /** SOL staked in one coin. */
  stakeSol: number;
  /** Smallest buy worth sending. */
  minBuySol: number;
  /** Slippage on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Sell all once close value >= cost * (1 + takeProfit). */
  takeProfit: number;
  /** Sell all once close value <= cost * (1 - stopLoss). */
  stopLoss: number;
  /** Trailing stop arms once close value >= cost * (1 + trailArm). */
  trailArm: number;
  /** Once armed, sell when close value falls this far below its peak. */
  trail: number;
  /** Exit after this many slots held (unless the take-profit already fired). */
  maxHoldSlots: number;
  /** Net SOL over the fade window that triggers a dump exit (negative = selling). */
  fadeWindow: number;
  fadeNetSol: number;
  /** Most SOL at cost across all open positions at once. */
  maxExposureSol: number;
}

export const DEFAULT_PARAMS: Params = {
  minBuys: 3,
  minBuyers: 3,
  minNetSol: 0.3,
  maxAgeSlots: 60,
  maxEntryPriceUp: 0.17,
  minEntryPrice: 0.98,
  minRqSol: 1.0,
  stakeSol: 0.15,
  minBuySol: 0.01,
  buySlipBps: 10_000,
  takeProfit: 0.15,
  stopLoss: 0.06,
  trailArm: 0.08,
  trail: 0.06,
  maxHoldSlots: 100,
  fadeWindow: 20,
  fadeNetSol: -2,
  maxExposureSol: 0.75,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
}

interface Tape {
  created: number | null;
  launchPrice: number;
  trades: Trade[];
  /** Decided: entered once, aged out, or ran away — never consider again. */
  decided: boolean;
  entries: number;
}

interface Held {
  opened: number;
  peakValue: number;
  invested: number;
  exiting: boolean;
  filled: boolean;
  lastValue: number;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, launchPrice: 0, trades: [], decided: false, entries: 0 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Close value of `tokens` on this curve now, in SOL, curve + tx fees deducted. */
  const closeValue = (state: BotState, mint: Pubkey, tokens: bigint, txSol: number): number => {
    const curve = state.curves.get(mint);
    if (curve === undefined) return 0;
    const vt = Number(curve.virtual_token_reserves);
    const vq = Number(curve.virtual_quote_reserves);
    const n = Number(tokens);
    if (vt + n <= 0) return 0;
    return ((n * vq) / (vt + n) / LAMPORTS) * (1 - CURVE_FEE) - txSol;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.launchPrice = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol: Number(e.sol_amount) / LAMPORTS,
            user: e.user,
          });
          traded.add(e.mint);
        }
      }
      // Keep tapes short: only the entry window plus the fade window matter.
      const keep = Math.max(p.maxAgeSlots, p.fadeWindow) + 5;
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }

      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) {
        pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
      }
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const txSol = Number(state.txFeeLamports()) / LAMPORTS;

      // Exits first: a slot freed here can be re-entered on the same batch.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            tapeOf(mint).decided = true;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const value = closeValue(state, mint, pos.token_amount, txSol);
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        h.lastValue = value;
        let exit = h.exiting;
        const t = tapeOf(mint);
        if (!exit && value >= cost * (1 + p.takeProfit)) exit = true;
        if (!exit && value <= cost * (1 - p.stopLoss)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + p.trailArm) && value <= h.peakValue * (1 - p.trail)) exit = true;
        if (!exit && flow(t, now, p.fadeWindow) <= p.fadeNetSol) exit = true;
        if (!exit && now - h.opened > p.maxHoldSlots) exit = true;
        if (!exit) continue;
        h.exiting = true;
        let sellPending = false;
        for (const po of state.pending.values()) {
          if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
        }
        if (sellPending) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // Then entries: one small snipe per fresh coin with real early buy flow.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let exposure = 0;
      for (const [mint, h] of held) {
        exposure += Math.max(h.invested, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      }
      for (const mint of traded) {
        if (orders.length >= cap) break;
        if (slotsLeft <= 0 || exposure >= p.maxExposureSol) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (held.has(mint) || pendingByMint.has(mint)) continue;
        const t = tapes.get(mint)!;
        if (t.decided || t.entries > 0) continue;
        if (t.created === null || t.launchPrice <= 0) continue;
        const age = now - t.created;
        if (age > p.maxAgeSlots) {
          t.decided = true;
          continue;
        }
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (rqSol < p.minRqSol) continue;
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const rel = price / t.launchPrice;
        if (rel > 1 + p.maxEntryPriceUp) {
          // Already ran without us: never chase it.
          t.decided = true;
          continue;
        }
        if (rel < p.minEntryPrice) {
          // Fading before we got in: the surge is over.
          t.decided = true;
          continue;
        }
        let buys = 0;
        let net = 0;
        const buyers = new Set<string>();
        for (const tr of t.trades) {
          if (tr.buy) {
            buys++;
            buyers.add(tr.user);
            net += tr.sol;
          } else {
            net -= tr.sol;
          }
        }
        if (buys < p.minBuys || buyers.size < p.minBuyers || net < p.minNetSol) continue;
        const capSol = Number(state.maxBuyLamports(mint)) / LAMPORTS;
        let amount = Math.min(capSol, p.stakeSol, p.maxExposureSol - exposure);
        if (amount > free - txSol) amount = free - txSol;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        free -= amount + txSol;
        exposure += amount;
        slotsLeft--;
        held.set(mint, { opened: now, peakValue: 0, invested: amount, exiting: false, filled: false, lastValue: 0 });
        t.entries++;
      }
      return orders;
    },
  };
}
