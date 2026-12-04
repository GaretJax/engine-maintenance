"""Verify maintenance queue priority, time accounting, and paired comparisons."""

from dataclasses import replace
from unittest import TestCase

import numpy as np
from pandas import Series
from pandas.testing import assert_frame_equal

from engine_maintenance.maintenance import (
    OPTIMIZED_SHARED,
    POLICIES,
    REFERENCE_POLICIES,
    MaintenanceConfig,
    MaintenanceCosts,
    MaintenancePolicy,
    ReplayEngine,
    simulate_maintenance,
)
from engine_maintenance.maintenance_dispatch import choose_preventive_starts
from engine_maintenance.maintenance_hindsight import hindsight_cost_bound
from engine_maintenance.maintenance_replay import (
    NO_FORECAST_MODEL,
    FleetReplay,
    compare_maintenance,
)
from engine_maintenance.risk_calibration import LogisticCurve


class MaintenanceTests(TestCase):
    """Exercise the simulator without fitting models or opening data files."""

    def setUp(self) -> None:
        """Set up six simulated cycles and simple accounting rates."""
        self.config = MaintenanceConfig(
            6,
            3,
            1,
            100,
            1,
            2,
            3,
            0.8,
            MaintenanceCosts(3, 2, 10, 7, setup=1),
            regular_risk=0.5,
        )

    def test_grounded_engine_is_protected_from_failure_and_served_first(self) -> None:
        """Charge grounding and occupied bay time separately from failure."""
        engines = (
            ReplayEngine("FD001", 1, 10),
            ReplayEngine("FD001", 2, 2),
            ReplayEngine("FD001", 3, 1),
        )
        risks = np.array(
            [[0.95, 0.1, 0.1], [0.1, 0.9, np.nan], *[[0.1, np.nan, np.nan]] * 4]
        )
        policy = MaintenancePolicy(
            "rolling_reserved_risk", batch=False, reserved=True, ground_high_risk=True
        )
        run = simulate_maintenance(engines, risks, [3, 2, 2], self.config, policy)
        self.assertEqual(
            [
                (job.engine.engine_id, job.reason, job.start, job.end)
                for job in run.jobs
            ],
            [(1, "high-risk", 0, 3), (2, "high-risk", 3, 5), (3, "failed", 5, 8)],
        )
        self.assertEqual(
            (run.failures, run.high_risk_triggers, run.completed), (1, 2, 2)
        )
        self.assertEqual(
            (run.grounded_wait_cycles, run.failed_wait_cycles, run.service_cycles),
            (2, 4, 6),
        )
        self.assertEqual(run.down_cycles, 12)
        self.assertEqual(
            run.cost_breakdown(self.config.costs),
            {
                "maintenance_cost": 21.0,
                "downtime_cost": 24.0,
                "failure_cost": 10.0,
                "idle_bay_cost": 0.0,
                "total_cost": 55.0,
            },
        )

    def test_reserved_bay_cannot_be_borrowed_by_preventive_job(self) -> None:
        """A failed job uses a regular bay only when no preventive job needs it."""
        config = replace(
            self.config, cycles=5, slots=2, regular_percent=50, failure_overhead=2
        )
        engines = tuple(
            ReplayEngine("FD001", i, failure)
            for i, failure in enumerate((10, 1, 1, 10), start=1)
        )
        risks = np.array([[0.9, 0.1, 0.1, 0.4], *[[0.9, np.nan, np.nan, 0.7]] * 4])
        policy = MaintenancePolicy(
            "rolling_reserved_failures", batch=False, reserved=True
        )
        run = simulate_maintenance(engines, risks, [2, 2, 2, 2], config, policy)
        self.assertEqual(
            [(job.engine.engine_id, job.bay_type, job.start) for job in run.jobs],
            [
                (1, "regular", 0),
                (2, "reserved", 1),
                (4, "regular", 2),
                (3, "regular", 4),
            ],
        )
        self.assertEqual(run.idle_reserved_cycles, 1)
        self.assertEqual(
            run.service_cycles + run.idle_bay_cycles, config.cycles * config.slots
        )

    def test_batch_dispatch_waits_for_review_and_counts_final_failure(self) -> None:
        """Honor the fixed review clock even if a reserved bay is empty."""
        config = replace(
            self.config, cycles=6, slots=2, regular_percent=50, failure_overhead=3
        )
        engines = (ReplayEngine("FD001", 1, 1), ReplayEngine("FD001", 2, 6))
        risks = np.array([[0.1, 0.1], *[[np.nan, 0.1]] * 5])
        run = simulate_maintenance(
            engines,
            risks,
            [2, 2],
            config,
            MaintenancePolicy("batch_reserved_failures", batch=True, reserved=True),
        )
        self.assertEqual([(job.start, job.end) for job in run.jobs], [(3, 8)])
        self.assertEqual(
            (run.failures, run.waiting_failed_at_end, run.failed_wait_cycles), (2, 1, 2)
        )
        self.assertEqual(
            (run.completed, run.service_cycles, run.idle_bay_cycles), (0, 3, 9)
        )
        self.assertEqual(run.cost_breakdown(config.costs)["idle_bay_cost"], 63.0)

    def test_weekend_allowance_extends_bay_occupancy_not_review_interval(self) -> None:
        """A batch job can span a review; the next job still starts on a review."""
        config = replace(self.config, cycles=15, review_interval=5, weekend_days=2)
        engines = (ReplayEngine("FD001", 1, 20), ReplayEngine("FD001", 2, 20))
        risks = np.full((15, 2), 0.7)
        run = simulate_maintenance(
            engines,
            risks,
            [2, 2],
            config,
            MaintenancePolicy("batch_shared", batch=True),
        )
        self.assertEqual([(job.start, job.end) for job in run.jobs], [(0, 7), (10, 17)])
        self.assertEqual(
            (run.completed, run.service_cycles, run.idle_bay_cycles), (1, 12, 3)
        )

    def test_failed_jobs_add_overhead_before_weekend_allowance(self) -> None:
        """Apply the same padded corrective duration with or without reserved bays."""
        config = replace(self.config, cycles=20, failure_overhead=5, weekend_days=2)
        engines = (ReplayEngine("FD001", 1, 1),)
        risks = np.array([[0.1], *[[np.nan]] * 19])
        for policy in (
            MaintenancePolicy("rolling_shared", batch=False),
            MaintenancePolicy("batch_shared", batch=True),
            MaintenancePolicy("batch_reserved_failures", batch=True, reserved=True),
            REFERENCE_POLICIES[1],
        ):
            with self.subTest(policy=policy.name):
                run = simulate_maintenance(engines, risks, [3], config, policy)
                start = config.review_interval if policy.batch else 1
                self.assertEqual(
                    [(job.start, job.end) for job in run.jobs], [(start, start + 11)]
                )
                self.assertEqual(run.service_cycles, 11)

    def test_bay_utilization_percent_includes_idle_reserved_capacity(self) -> None:
        """Use all available bay-cycles as the denominator in both reports."""
        config = replace(self.config, slots=2, regular_percent=50)
        engines = (ReplayEngine("FD001", 1, 10),)
        replay = FleetReplay(engines, {"model": np.full((6, 1), 0.7)})
        scores, summary, _ = compare_maintenance(
            replay, config, replications=2, seed=15
        )
        for frame in (scores, summary):
            batch = frame.loc[frame["policy"].eq("batch_reserved_failures")]
            self.assertFalse(batch.empty)
            self.assertTrue(batch["service_cycles"].eq(3).all())
            self.assertTrue(batch["idle_reserved_cycles"].eq(6).all())
            self.assertTrue(batch["bay_utilization"].eq(0.25).all())
            self.assertTrue(batch["bay_utilization_pct"].eq(25.0).all())

    def test_active_cycles_percent_excludes_waiting_and_service(self) -> None:
        """Count aircraft as active again once maintenance is complete."""
        config = replace(self.config, min_duration=3, max_duration=3)
        engines = (
            ReplayEngine("FD001", 1, 10),
            ReplayEngine("FD001", 2, 2),
            ReplayEngine("FD001", 3, 1),
        )
        risks = np.array(
            [[0.95, 0.1, 0.1], [0.1, 0.9, np.nan], *[[0.1, np.nan, np.nan]] * 4]
        )
        scores, summary, _ = compare_maintenance(
            FleetReplay(engines, {"model": risks}), config, replications=2, seed=15
        )
        for frame in (scores, summary):
            rows = frame.loc[frame["policy"].eq("rolling_reserved_risk")]
            self.assertFalse(rows.empty)
            self.assertTrue(rows["down_cycles"].eq(13).all())
            np.testing.assert_allclose(rows["active_cycles_pct"], 100 * 5 / 18)

    def test_all_oldest_uses_operating_age_before_failed_queue(self) -> None:
        """Fill open bays by age, then accept failed work if there is room."""
        oldest, _, _ = REFERENCE_POLICIES
        config = replace(self.config, slots=2)
        engines = (
            ReplayEngine("FD001", 1, 10, start_age=80),
            ReplayEngine("FD001", 2, 10, start_age=200),
            ReplayEngine("FD001", 3, 10, start_age=180),
            ReplayEngine("FD001", 4, 1, start_age=70),
            ReplayEngine("FD001", 5, 10, start_age=80),
        )
        run = simulate_maintenance(engines, None, [2] * len(engines), config, oldest)
        self.assertEqual(
            [(job.engine.engine_id, job.start, job.reason) for job in run.jobs],
            [
                (2, 0, "preventive"),
                (3, 0, "preventive"),
                (1, 2, "preventive"),
                (5, 2, "preventive"),
                (4, 4, "failed"),
            ],
        )

    def test_run_to_failure_repairs_only_after_observed_failure(self) -> None:
        """Leave bays idle until a failure and repair the oldest failure first."""
        _, run_to_failure, _ = REFERENCE_POLICIES
        engines = (
            ReplayEngine("FD001", 1, 3, start_age=200),
            ReplayEngine("FD001", 2, 1, start_age=60),
            ReplayEngine("FD001", 3, 2, start_age=120),
            ReplayEngine("FD001", 4, 10, start_age=180),
        )
        run = simulate_maintenance(
            engines, None, [3, 3, 2, 3], self.config, run_to_failure
        )
        self.assertEqual(
            [
                (job.engine.engine_id, job.start, job.end, job.reason)
                for job in run.jobs
            ],
            [(2, 1, 5, "failed"), (3, 5, 8, "failed")],
        )
        self.assertEqual(
            (run.failures, run.waiting_failed_at_end, run.idle_bay_cycles), (3, 1, 1)
        )

    def test_random_slots_uses_a_uniform_draw_without_replacement(self) -> None:
        """Sample distinct operating engines without looking at age or risk."""
        _, _, random_slots = REFERENCE_POLICIES
        engines = tuple(ReplayEngine("FD001", i, 10, start_age=i) for i in range(5))
        config = replace(self.config, slots=2)
        run = simulate_maintenance(
            engines,
            None,
            [2] * 5,
            config,
            random_slots,
            lottery=np.random.default_rng(7),
        )
        expected = np.random.default_rng(7).permutation(5)[:2].tolist()
        self.assertEqual(
            [job.engine.engine_id for job in run.jobs if job.start == 0], expected
        )

    def test_calibrated_risk_threshold_matches_rul_cutoff(self) -> None:
        """A decreasing calibration preserves RUL priority and the inclusive cutoff."""
        engines = tuple(ReplayEngine("FD001", i, 10) for i in range(1, 4))
        forecasts = np.array(
            [[3.0, 2.0, 10.0], [3.0, 2.0, 10.0], *[[3.0, 9.0, 1.0]] * 4]
        )
        curve = LogisticCurve(center=3, scale=1, slope=-1, intercept=0)
        threshold = float(curve.predict(Series([3.0])).iloc[0])
        risks = (
            curve.predict(Series(forecasts.ravel())).to_numpy().reshape(forecasts.shape)
        )
        run = simulate_maintenance(
            engines,
            risks,
            [2, 2, 2],
            replace(self.config, regular_risk=threshold),
            MaintenancePolicy("rolling_shared", batch=False),
        )
        self.assertEqual(
            [(job.engine.engine_id, job.start) for job in run.jobs],
            [(2, 0), (3, 2), (1, 4)],
        )

    def test_binary_dispatch_respects_slots_and_spending(self) -> None:
        """Choose two cheaper jobs over the job with the largest individual gain."""
        probabilities = np.array([0.9, 0.6, 0.6, 0.0])
        costs = np.array([6.0, 3.0, 3.0, 1.0])
        for slots, budget, expected in ((2, 6.0, (1, 2)), (1, 6.0, (0,)), (3, 0.0, ())):
            with self.subTest(slots=slots, budget=budget):
                self.assertEqual(
                    choose_preventive_starts(
                        probabilities,
                        costs,
                        20.0,
                        open_slots=slots,
                        spending_limit=budget,
                    ),
                    expected,
                )
        self.assertEqual(
            choose_preventive_starts(
                probabilities, costs, 20.0, open_slots=4, spending_limit=None
            ),
            (0, 1, 2),
        )

    def test_dispatch_estimate_does_not_use_realized_durations(self) -> None:
        """Keep the same first start even when the hidden durations change."""
        config = replace(self.config, slots=2, preventive_budget_per_dispatch=7.5)
        engines = tuple(ReplayEngine("FD001", i, 10) for i in range(1, 4))
        risks = np.tile([0.8, 0.95, 0.1], (config.cycles, 1))
        for durations, expected_end in (([2, 3, 2], 3), ([3, 2, 2], 2)):
            with self.subTest(durations=durations):
                run = simulate_maintenance(
                    engines, risks, durations, config, OPTIMIZED_SHARED
                )
                self.assertEqual(
                    [
                        (job.engine.engine_id, job.end)
                        for job in run.jobs
                        if job.start == 0
                    ],
                    [(2, expected_end)],
                )
                self.assertNotIn(3, [job.engine.engine_id for job in run.jobs])

    def test_optimized_failures_reserves_bays_for_failed_engines(self) -> None:
        """Use regular bays for selected preventive work before failure overflow."""
        config = replace(self.config, slots=2, regular_percent=50)
        policy = next(
            policy
            for policy in POLICIES
            if policy.name == "optimized_reserved_failures"
        )
        engines = tuple(
            ReplayEngine("FD001", i, failure)
            for i, failure in enumerate((10, 1, 1, 10), start=1)
        )
        risks = np.array(
            [
                [0.9, 0.1, 0.1, 0.1],
                [0.9, np.nan, np.nan, 0.1],
                *[[0.9, np.nan, np.nan, 0.7]] * 4,
            ]
        )
        run = simulate_maintenance(engines, risks, [2] * 4, config, policy)
        self.assertEqual(
            [
                (job.engine.engine_id, job.reason, job.bay_type, job.start)
                for job in run.jobs
            ],
            [
                (1, "preventive", "regular", 0),
                (2, "failed", "reserved", 1),
                (4, "preventive", "regular", 2),
                (3, "failed", "reserved", 4),
            ],
        )

    def test_optimized_high_risk_leaves_grounded_dispatch_first(self) -> None:
        """Urgent work can overflow and leaves only unused regular bays for optimization."""
        config = replace(
            self.config, slots=3, regular_percent=67, preventive_budget_per_dispatch=7.5
        )
        policy = next(
            policy for policy in POLICIES if policy.name == "optimized_reserved_risk"
        )
        engines = tuple(ReplayEngine("FD001", i, 10) for i in range(1, 5))
        risks = np.tile([0.99, 0.9, 0.7, 0.75], (config.cycles, 1))
        run = simulate_maintenance(engines, risks, [2] * 4, config, policy)
        self.assertEqual(
            [
                (job.engine.engine_id, job.reason, job.bay_type, job.start)
                for job in run.jobs
            ],
            [
                (1, "high-risk", "reserved", 0),
                (2, "high-risk", "regular", 0),
                (4, "preventive", "regular", 0),
                (3, "preventive", "regular", 2),
            ],
        )

    def test_estimated_bay_cycles_include_overhead_and_rounding(self) -> None:
        """Matches averaging each duration, including a range longer than a week."""
        config = replace(
            self.config, max_duration=23, weekend_days=2, failure_overhead=5
        )
        for failed in (False, True):
            expected = np.mean(
                [
                    config.job_duration(base, failed=failed)
                    for base in range(config.min_duration, config.max_duration + 1)
                ]
            )
            self.assertAlmostEqual(config.mean_job_duration(failed=failed), expected)

    def test_hindsight_bound_respects_capacity_and_endpoint_failures(self) -> None:
        """Only one of two failing engines can be prevented with one bay."""
        config = replace(
            self.config,
            cycles=2,
            min_duration=1,
            failure_overhead=0,
            costs=MaintenanceCosts(1, 2, 10, 0),
        )
        engines = (ReplayEngine("FD001", 1, 1), ReplayEngine("FD001", 2, 1))
        self.assertAlmostEqual(hindsight_cost_bound(engines, [1, 1], config), 15.0)
        self.assertAlmostEqual(
            hindsight_cost_bound(engines, [1, 1], replace(config, slots=2)), 6.0
        )
        endpoint_engine = (ReplayEngine("FD001", 1, 2),)
        self.assertAlmostEqual(hindsight_cost_bound(endpoint_engine, [2], config), 3.0)

    def test_replay_pairs_base_durations_across_models_and_policies(self) -> None:
        """Identical risk profiles give identical results within each random draw."""
        engines = (ReplayEngine("FD001", 1, 10), ReplayEngine("FD001", 2, 10))
        risks = np.full((6, len(engines)), 0.9)
        scores, summary, jobs = compare_maintenance(
            FleetReplay(engines, {"model_a": risks, "model_b": risks}),
            self.config,
            replications=4,
            seed=15,
        )
        self.assertEqual(len(scores), 4 * (9 * 2 + 3))
        self.assertEqual(len(summary), 9 * 2 + 3)
        optimized = scores.loc[scores["policy"].str.startswith("optimized_")]
        self.assertEqual(optimized["policy"].nunique(), 3)
        self.assertEqual(
            optimized.groupby(["model", "policy"]).size().tolist(), [4] * 6
        )
        references = scores.loc[scores["model"].eq(NO_FORECAST_MODEL)]
        self.assertEqual(
            references.groupby("policy").size().to_dict(),
            {"all_oldest": 4, "random_slots": 4, "run_to_failure": 4},
        )
        assert_frame_equal(
            jobs.loc[jobs["policy"].eq("all_oldest")]
            .drop(columns=["model", "policy"])
            .reset_index(drop=True),
            jobs.loc[jobs["policy"].eq("rolling_shared") & jobs["model"].eq("model_a")]
            .drop(columns=["model", "policy"])
            .reset_index(drop=True),
        )
        for frame in (scores, jobs):
            assert_frame_equal(
                frame.loc[frame["model"].eq("model_a")]
                .drop(columns="model")
                .reset_index(drop=True),
                frame.loc[frame["model"].eq("model_b")]
                .drop(columns="model")
                .reset_index(drop=True),
            )
