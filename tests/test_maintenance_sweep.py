"""Check per-policy candidate grids and paired exploratory results."""

from unittest import TestCase

import numpy as np
from pandas import Index
from pandas.testing import assert_series_equal

from engine_maintenance.maintenance import (
    MaintenanceConfig,
    MaintenanceCosts,
    ReplayEngine,
)
from engine_maintenance.maintenance_replay import FleetReplay, compare_maintenance
from engine_maintenance.maintenance_settings import MaintenanceSearch
from engine_maintenance.maintenance_sweep import (
    REFERENCE_RISK,
    pareto_mask,
    sweep_maintenance,
)


class MaintenanceSweepTests(TestCase):
    """Exercise the sweep without dataset artifacts."""

    def test_pareto_frontier_keeps_tradeoffs_and_equal_rows(self) -> None:
        """No larger bay count, cost, or failures may count as an improvement."""
        values = np.array([[2.0, 2.0, 10.0], [2, 2, 11], [3, 1, 12], [2, 2, 10]])
        np.testing.assert_array_equal(pareto_mask(values), [True, False, True, True])

    def test_sweep_has_one_baseline_and_only_applicable_knobs_per_policy(self) -> None:
        """Check bay rounding, inert thresholds, and identical baseline draws."""
        base = MaintenanceConfig(
            4,
            2,
            2,
            50,
            1,
            1,
            2,
            0.8,
            MaintenanceCosts(1, 2, 10, 0.25),
            regular_risk=0.2,
        )
        search = MaintenanceSearch((2, 3), (50, 55, 70), (0.2, 0.9), (0.8,))
        replay = FleetReplay(
            (ReplayEngine("FD001", 1, 5), ReplayEngine("FD001", 2, 3)),
            {REFERENCE_RISK: np.full((4, 2), 0.7)},
        )
        scores, summary = sweep_maintenance(
            replay, base, search, replications=3, seed=10
        )
        self.assertEqual(len(scores), 3 * len(summary))
        baseline = summary.loc[summary["is_current"]].set_index("policy")
        self.assertEqual(len(baseline), 9)
        self.assertTrue(baseline.index.is_unique)
        by_policy = summary.groupby("policy").size().to_dict()
        self.assertEqual(by_policy["rolling_shared"], 4)
        self.assertEqual(by_policy["rolling_reserved_risk"], 3)
        self.assertEqual(by_policy["optimized_reserved_risk"], 3)
        optimized = summary["policy"].str.startswith("optimized_")
        self.assertTrue(summary.loc[optimized, "regular_risk"].isna().all())
        high_risk = summary["policy"].str.endswith("_reserved_risk")
        self.assertTrue(summary.loc[~high_risk, "urgent_risk"].isna().all())
        _, normal, _ = compare_maintenance(replay, base, replications=3, seed=10)
        normal = normal.loc[normal["model"].eq(REFERENCE_RISK)].set_index("policy")
        for metric in Index(["failures", "total_cost", "active_cycles_pct"]):
            assert_series_equal(baseline[metric], normal[metric])

    def test_search_rejects_invalid_probability_arrays(self) -> None:
        """Validate candidate settings rather than silently skipping bad grids."""
        with self.assertRaisesRegex(ValueError, r"maintenance\.search\.urgent_risks"):
            MaintenanceSearch((5,), (70,), (0.1,), (1.1,))
