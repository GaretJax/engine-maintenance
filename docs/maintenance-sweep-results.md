# Exploratory maintenance resource sweep

The sweep used the existing 132-engine validation fleet, the frozen reference
forest with 30-cycle failure probabilities, a 100-cycle replay, and 10 paired
service-duration draws. It evaluated 776 distinct policy/configuration pairs
(7,760 replays) across nine fixed shop scenarios. The grid included 5, 7, 10,
12, and 15 total bays. Settings and costs are illustrative.

## Comparison within each fixed scenario

The table shows the lowest mean-cost grid configuration **within each row's
scenario**, subject to using no more total bays and having no more **mean
failures** than that scenario's current configuration. This is an illustrative
filter, not a proposed operational failure limit. Current capacity is 10 bays
(7 regular where capacity is reserved); applicable current risk thresholds are
10% regular and 50% urgent. A dash denotes a threshold that does not apply.

| Fixed scenario | Candidate bays (total / regular) | Candidate risk (regular / urgent) | Mean failures, current → candidate | Mean cost, current → candidate |
| --- | ---: | ---: | ---: | ---: |
| Batch / shared | 10 / 10 | 55% / — | 0.00 → 0.00 | 1,966.00 → 1,773.50 |
| Rolling / shared | 10 / 10 | 55% / — | 0.00 → 0.00 | 2,033.38 → 1,762.78 |
| Optimized / shared | 10 / 10 | — / — | 0.00 → 0.00 | 1,844.17 → 1,844.17 |
| Batch / failures | 10 / 7 | 10% / — | 3.00 → 3.00 | 1,747.58 → 1,747.58 |
| Rolling / failures | 10 / 9 | 55% / — | 1.10 → 0.00 | 2,047.12 → 1,762.78 |
| Optimized / failures | 10 / 9 | — / — | 1.10 → 0.00 | 1,874.97 → 1,844.17 |
| Batch / high risk | 7 / 6 | 10% / 95% | 0.00 → 0.00 | 2,570.25 → 1,673.25 |
| Rolling / high risk | 7 / 4 | 10% / 95% | 0.00 → 0.00 | 2,211.12 → 1,553.17 |
| Optimized / high risk | 7 / 4 | — / 95% | 0.00 → 0.00 | 2,038.97 → 1,553.17 |

In the three high-risk scenarios, seven bays and a higher grounding threshold
had lower mean cost, higher active-cycle percentages, and no observed increase
in failures in this replay. Capacity and threshold changed together, so the
comparison does not isolate either effect. The 95% threshold is at the edge
of the grid, not an estimated optimum. In the other six scenarios, the
filtered comparisons retained 10 bays.

**Limitation:** We reused the same fleet and starting inspections to select
and report these candidates. More service-duration draws do not add independent
fleets, and zero observed failures here does not establish zero future risk.
The results depend on the assumed costs, finite replay length, forecast
model, and simulated engine mix. They do not rank the nine shop scenarios or
justify a particular capacity investment. See the [sweep command and report
fields](commands.md#scoring-calibration-and-maintenance) and the [sweep artifact
catalog](artifacts.md#exploratory-resource-sweep-maintenance-sweep) to reproduce
and inspect the full within-scenario trade-offs.
