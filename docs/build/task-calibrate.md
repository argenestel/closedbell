# Task: calibrate the closed-market spread from real gap data (opencode/DeepSeek)

Repo: /home/arg/projects/agenticfi. Quote engine: apps/agent/src/dealer/quote.ts (pure; DAILY_VOL table,
driftDays(), stalenessZ). Tests: apps/agent/src/dealer/quote.test.ts.

Problem: a 1-year backtest showed the NVDA weekend half-spread is too tight — Friday-close -> Monday-open gaps
exceeded the quoted half-spread ~27% of the time. Target: gaps exceed the closed-market half-spread at most ~10%
of the time for overnight and weekend closures, per symbol, without making quotes absurdly wide.

Deliverables
1. apps/agent/scripts/backtest-gaps.ts — fetches 2y of daily OHLC for AAPL NVDA TSLA SPY QQQ MSFT GOOGL AMZN from
   https://query1.finance.yahoo.com/v8/finance/chart/<SYM>?range=2y&interval=1d (send a normal User-Agent header).
   For each close->next-open gap, compute the closure length (overnight vs weekend/holiday by calendar days),
   the half-spread the CURRENT quote engine would charge at that point in time (call quote() with a MarketState
   whose referenceTime = previous close 16:00 America/New_York, now = 5 min before... use now = next open minus
   10 minutes, cashOpen false, nextOpen far enough to avoid the pre-open ramp — or include it, document which),
   and the hit rate |gap| > halfSpread. Print a table per symbol: realized daily vol, overnight hit %, weekend hit %,
   median half-spread bps. Also print the same table for a proposed calibration.
   Add package.json script "backtest:gaps": "tsx scripts/backtest-gaps.ts".
2. Update DAILY_VOL with values measured from the data (round sensibly) and, if needed, adjust driftDays() /
   stalenessZ so the hit rate target holds (e.g. weekend closures carry more variance than 0.25/day; a fat-tail
   multiplier is fine). Keep maxHalfSpreadBps at 400. Explain the choice in a comment.
3. Write docs/calibration.md: method, before/after table, the residual risk (gaps the desk still loses on), and
   that the desk also pauses 5 minutes before the open.
4. Update quote.test.ts expectations if numbers changed; all tests must pass: cd apps/agent && pnpm test.

Rules: do NOT run git, do NOT read/edit .env, do NOT edit desk.ts, risk.ts, server.ts. Finish with a summary
including the before/after hit rates.
