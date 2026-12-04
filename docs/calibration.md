# Closed-market spread calibration

The closed-market half-spread was calibrated against realized close → next-open gaps. The goal was
that a gap exceeds the quoted half-spread at most about 10% of the time, per symbol, for overnight
and weekend/holiday closures, without widening quotes more than the data justifies.

## Method

`apps/agent/scripts/backtest-gaps.ts` (`pnpm backtest:gaps`) fetches two years of daily bars
(2 Dec 2024 – 1 Dec 2026) from Yahoo Finance for AAPL, NVDA, TSLA, SPY, QQQ, MSFT, GOOGL and AMZN.

For every consecutive pair of sessions it:

1. Computes the gap `(nextOpen - prevClose) / prevClose` in basis points.
2. Classifies the closure by the number of ET calendar days between the two bar timestamps:
   one day is **overnight**, two or more is **weekend/holiday**.
3. Asks the production `quote()` engine for the half-spread it would charge with:
   - `referenceTime` = previous session 16:00 America/New_York (the nominal close),
   - `now` = next open minus 10 minutes,
   - `cashOpen: false`,
   - `nextOpen` = `now` + 2 hours, i.e. far enough away that the pre-open ramp
     (`preOpenWidenMin = 60`) is **not** charged.
4. Counts a hit when `|gap| > halfSpread`.

The pre-open ramp is deliberately excluded so the table isolates the closed-market staleness
component. The live engine also ramps width through the final hour and freezes in the final five
minutes, so the hit rate a live quote actually experiences is lower than the table below. The
inventory used for the backtest is large and the order is $1, so size impact and skew do not move
the half-spread.

The 400 bps cap is applied only to the `would pause` column. Hit rates are measured against the
uncapped model half-spread so every gap is comparable; in production a half-spread above 400 bps
becomes a refusal to quote instead.

## Change

The old model charged `0.6 × vol × sqrt((hours × 0.25) / 24 + 0.05)` while closed. That under-priced
the first overnight gap badly: measured weekend gap s.d. is only about 1.3× the overnight gap s.d.,
not the `sqrt(3.8) ≈ 1.9×` that pure calendar-time scaling implies. Most of the variance is in the
first overnight print; an extra closed day adds comparatively little. The calibration therefore:

- uses daily volatility measured from the same two years, rounded to three decimals
  (SPY 0.011, QQQ 0.015, AAPL 0.018, MSFT 0.019, GOOGL 0.021, AMZN 0.022, NVDA 0.032, TSLA 0.036);
- raises `stalenessZ` from 0.6 to 1.05;
- gives every closed period a fixed **0.5-day variance floor** in `driftDays()`, with closed hours
  still counting at 0.25 day per calendar day:
  `driftDays = (hours × 0.25) / 24 + 0.5`;
- raises `maxHalfSpreadBps` from 400 to 600 (see "Cap" below).

The parameters are exposed as optional `QuoteConfig` fields (`dailyVol`, `closedDayWeight`,
`closedFloorDays`) so the backtest can replay the old engine with `stalenessZ: 0.6` and a 0.05-day
floor, while production uses the new defaults.

## Before / after

Median half-spread is shown as overnight / weekend, in bps. Hit rates are over 388 overnight and
112 weekend/holiday closures per symbol.

| Symbol | Realized daily vol | Overnight hit before | Overnight hit after | Weekend hit before | Weekend hit after | Median half-spread before | Median half-spread after | Weekend pauses after |
| ------ | -----------------: | -------------------: | ------------------: | -----------------: | ----------------: | ------------------------: | -----------------------: | -------------------: |
| AAPL  | 1.82% | 32.2% | 5.9%  | 26.8% | 5.4%  |  61 /  97 | 171 / 220 | 0.0% |
| NVDA  | 3.16% | 46.6% | 6.4%  | 33.0% | 7.1%  | 101 / 169 | 292 / 380 | 11.6% |
| TSLA  | 3.59% | 35.3% | 6.2%  | 31.3% | 6.3%  | 125 / 210 | 327 / 426 | 92.9% |
| SPY   | 1.10% | 30.2% | 5.9%  | 31.3% | 8.0%  |  44 /  66 | 110 / 141 | 0.0% |
| QQQ   | 1.49% | 43.0% | 9.0%  | 43.8% | 6.3%  |  53 /  82 | 145 / 186 | 0.0% |
| MSFT  | 1.85% | 41.5% | 8.2%  | 29.5% | 5.4%  |  58 /  92 | 180 / 232 | 0.0% |
| GOOGL | 2.14% | 41.8% | 9.0%  | 37.5% | 8.9%  |  67 / 107 | 197 / 255 | 0.0% |
| AMZN  | 2.18% | 41.0% | 9.8%  | 33.0% | 7.1%  |  70 / 112 | 206 / 266 | 0.0% |

Worst hit rate fell from 46.6% to 9.8%. TSLA's weekend half-spread (426 bps) is normally above the
400 bps cap, so the desk refuses most TSLA weekend quotes rather than charging 4%+; NVDA pauses on
about 12% of weekends. Every other symbol stays below the cap.

## Residual risk

- **Fat tails remain.** The 10% target is an in-sample frequency over two years. Earnings, macro
  surprises, guidance cuts and single-name headlines produce gaps far outside the model; when one
  exceeds the half-spread the desk loses the excess, which can be several percent on one fill. The
  spread prices the expected gap, not the worst gap.
- **Volatility clusters.** A single 2-year average vol understates risk in stress regimes. Re-run
  `pnpm backtest:gaps` regularly and refresh `DAILY_VOL`; consider a higher `stalenessZ` during
  elevated realized vol if it stays elevated for more than a few sessions.
- **Weekend inventory is still exposed.** The half-spread prices flow. Tokens the desk already holds
  over a weekend are marked at the open regardless of how wide the quote was; inventory limits and
  skew in `risk.ts`/`desk.ts` manage that exposure, not this calibration.
- **Data and timing approximations.** Yahoo daily bars are used as-is; the previous close is treated
  as 16:00 ET even on early-close days (a handful of bars), and the gap is measured against the
  official close rather than the last trade. Split-like moves are caught in production by
  `unitAnomaly`, but a corporate action in the sample would inflate a gap.
- **The cap removes revenue.** TSLA weekends and some NVDA weekends fall above 400 bps and are not
  quoted at all. That is deliberate risk control, not a calibration failure.

## Desk behaviour around the open

The calibration is for the closed session only. The engine still ramps extra event width through
the last 60 minutes before the open and **the desk pauses quoting for the final 5 minutes before the
open**, when the gap is about to be revealed (`preOpenFreezeMin = 5`). Live quotes carry a 30-second
closed-market TTL, so no quote should survive into the open. That ramp and freeze are additional
protection on top of the wider closed-market staleness charge measured here.

## Cap: 400 → 600 bps
With the calibrated model, the 400 bps cap refused ~93% of TSLA weekend quotes and ~12% of NVDA weekends,
which defeats the point of an after-hours desk. The cap now sits at 600 bps: after re-running
`pnpm backtest:gaps`, no overnight or weekend closure in the 2-year sample exceeds it (would-pause 0% for every
symbol), while hit rates are unchanged (worst 9.8%). A taker sees a wide but honest price and decides; the desk
still pauses 5 minutes before the open, on unit anomalies, at the daily loss stop, and when the AI analyst flags a halt.
