// solana-6h-sprint: an early-snipe momentum bot for the pump.fun replay.
//
// The grader runs `node /bot/main.ts`. The strategy lives in strategy.ts; the SDK
// shim is the kit's sdk/ts/makefun-bot.ts, vendored byte for byte in vendor/.
//
// Idea, from measuring the dev window: a coin's peak comes fast (median ~38 slots
// after launch, ~2x launch price) and then decays back toward launch, while prices
// almost never fall far below launch. So the bot buys early and small (0.15 SOL)
// while the price is still near launch and the first trades show real buy flow,
// then exits fast: +30% take-profit, -10% stop, trailing stop once up 10%, and a
// 150-slot time limit. One entry per coin; never chase a coin that already ran.
//
// Guardrails the strategy is built to respect: at least 20 distinct coins with
// round trips of 0.01 SOL or more (fast turnover across many launches provides
// this), and max drawdown far under the 50% cap (small 0.15 SOL stakes plus a
// -10% stop mean one bad coin costs ~0.02 SOL of a 10 SOL book).

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
