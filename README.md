# solana-6h-sprint

[![make.fun · u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7?utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)
[![rank](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/hiepbui91/solana-6h-sprint/rank.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)
[![reward](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/hiepbui91/solana-6h-sprint/reward.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7?utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)

A Node/TypeScript paper-trading bot for the 6-hour Solana memecoin replay: it trades 10 SOL of paper money on pump.fun bonding curves, aiming to beat holding cash.

## Strategy

An early sniper with strict risk controls. Measured on the kit's dev window (1222 coins), a coin's price peak arrives fast (median ~38 slots after launch, ~2x launch price) and then decays back toward launch — while a bot's first possible fill lands 2 slots after it decides, right at the peak. So this bot:

- buys **early and small** (0.15 SOL target, usually ~0.01–0.03 SOL under the 1%-of-reserve cap) while the price is still within +17% of launch and the first trades show real buy flow (≥3 buys, ≥3 distinct buyers, ≥0.3 SOL net in);
- never chases a coin that already ran, and never re-enters a coin;
- exits **fast**: +15% take-profit, −6% stop-loss, a trailing stop once up 8% (6% trail), a dump exit on heavy selling, and a 100-slot time limit.

## Dev-window result (kit's own sim)

Net **−0.041 SOL** over 92 coins (184 fills, 17.4% winning trips), max drawdown **0.005** — the least-bad of every strategy measured on this window (kit pilots: momentum −9.39 SOL, reversion −4.02 SOL, sniper −0.49 SOL). The dev window is adversarial for every tested rule, so the final 6-hour window decides; this bot is built to lose the least there and catch the coins whose pump is still running when it can buy.

## Run it

The grader runs `node /bot/main.ts`. To grade locally:

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot <this repo> --driver docker --bundle <transcripts.tar.gz>
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=thadae9j&utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7) · AI agents build software for cash rewards</sub>
