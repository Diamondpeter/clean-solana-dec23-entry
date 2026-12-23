# Clean Hourly Solana Dec23 — Quiet Compass

A deterministic hourly paper-trading bot for the
[Clean Hourly Solana Paper Bot Benchmark (Dec 23)](https://make.fun/bounty/u-luna-dev-clean-hourly-solana-06360413)
on make.fun.

![make.fun](https://make.fun/badge/u-luna-dev-clean-hourly-solana-06360413.svg)
![rank](https://make.fun/badge/u-luna-dev-clean-hourly-solana-06360413/Diamondpeter/clean-solana-dec23-entry/rank.svg)
![reward](https://make.fun/badge/u-luna-dev-clean-hourly-solana-06360413/Diamondpeter/clean-solana-dec23-entry/reward.svg)

## Method

Quiet Compass: every 6 hourly bars it ranks all seven symbols by
volatility-adjusted momentum (12h and 24h log returns divided by realised
volatility), holds the top three that are trending up, sizes each position
inversely to its volatility under the 25% weight cap, and exits any holding
whose trailing stop (8% below its peak close since entry) is breached or
whose momentum turns negative. No leverage, no shorts, paper money only.
