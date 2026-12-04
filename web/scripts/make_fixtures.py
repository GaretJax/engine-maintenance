"""Write small parity fixtures for the TypeScript simulator tests.

Run from the repository root: ``uv run --locked python web/scripts/make_fixtures.py``.
"""

import json
from pathlib import Path

import numpy as np
import pandas as pd

from engine_maintenance.maintenance import ReplayEngine
from engine_maintenance.maintenance_hindsight import hindsight_cost_bound
from engine_maintenance.maintenance_replay import draw_maintenance_durations
from engine_maintenance.settings import read_settings

root = Path(__file__).resolve().parents[2]
out = root / "web" / "tests" / "fixtures"
out.mkdir(parents=True, exist_ok=True)
jobs = pd.read_parquet(
    root / ".cmapss-data/maintenance-example/maintenance_jobs.parquet"
)
first = jobs.loc[jobs["replication"].eq(1)]
(out / "jobs_replication_1.json").write_text(
    json.dumps({c: first[c].tolist() for c in first.columns})
)

# RNG fixtures: duration draws for other seeds/ranges and lottery permutations.
settings = read_settings(root / "settings.toml")
config = settings.maintenance.config
rng_cases = []
for seed, low, high in [(1, 1, 10), (42, 2, 9), (15774, 3, 7), (2**40 + 7, 5, 5)]:
    from dataclasses import replace

    c = replace(config, min_duration=low, max_duration=high)
    rng_cases.append(
        {
            "seed": seed,
            "low": low,
            "high": high,
            "draws": [d for _, d in draw_maintenance_durations(c, 50, 3, seed)],
        }
    )
perms = []
for seed, replication in [(15774, 1), (15774, 7), (3, 2)]:
    g = np.random.default_rng([seed, replication])
    perms.append(
        {
            "seed": seed,
            "replication": replication,
            "perms": [
                g.permutation(list(range(n))).tolist() for n in (0, 1, 5, 40, 132, 7)
            ],
        }
    )

# Hindsight bounds under a few non-default prices and capacities.
replay = json.loads((root / "web/public/data/replay.json").read_text())
eng = replay["engines"]
cols = dict(zip(eng["columns"], eng["data"]))
engines = [
    ReplayEngine(s, i, f, a)
    for s, i, f, a in zip(
        cols["subset"], cols["engine_id"], cols["failure_at"], cols["start_age"]
    )
]
hind = []
for slots, cycles, failure, idle in [
    (10, 100, 10.0, 0.25),
    (5, 60, 25.0, 0.0),
    (15, 150, 4.0, 1.0),
]:
    from dataclasses import replace

    costs = replace(config.costs, failure=failure, idle=idle)
    c = replace(config, slots=slots, cycles=cycles, costs=costs)
    durations = next(draw_maintenance_durations(c, len(engines), 1, 15774))[1]
    hind.append(
        {
            "slots": slots,
            "cycles": cycles,
            "failure": failure,
            "idle": idle,
            "bound": hindsight_cost_bound(engines, durations, c),
        }
    )
(out / "rng_and_lp.json").write_text(
    json.dumps({"durations": rng_cases, "permutations": perms, "hindsight": hind})
)
print("fixtures written")
