"""Test CLI settings and sensor selection."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import pandas as pd
from click.testing import CliRunner

from engine_maintenance.cli import main
from engine_maintenance.settings import read_settings

MAINTENANCE_TOML = """\
data_dir = "prepared"
risk_horizon = 30
seed = 15774

[maintenance]
cycles = 60
review_interval = 5
slots = 10
regular_percent = 70
min_duration = 3
max_duration = 7
failure_overhead = 5
weekend_days = 2
preventive_budget_per_dispatch = 60.0
regular_risk = 0.10
urgent_risk = 0.50
risk_horizon = 20
replications = 4
seed = 0
output_dir = "reports"

[maintenance.costs]
service = 1.0
downtime = 2.0
failure = 10.0
idle = 0.25
setup = 3.0
"""


class MaintenanceCommandTests(TestCase):
    """Verify that maintenance scenario inputs come from the selected TOML."""

    def test_maintenance_uses_settings_without_subcommand_flags(self) -> None:
        """Resolve paths from the settings file and pass parsed inputs to replay."""
        with TemporaryDirectory() as tmp:
            project = Path(tmp).resolve()
            nested = project / "nested"
            nested.mkdir()
            settings_path = project / "settings.toml"
            settings_path.write_text(MAINTENANCE_TOML, encoding="utf-8")
            maintenance = read_settings(settings_path).maintenance
            assert maintenance is not None
            with (
                patch("engine_maintenance.cli.Path.cwd", return_value=nested),
                patch(
                    "engine_maintenance.maintenance_replay.save_maintenance_comparison",
                    return_value=(pd.DataFrame(columns=pd.Index(["policy"])), 12.0, ()),
                ) as save,
            ):
                result = CliRunner().invoke(
                    main, ["simulate-maintenance"], env={"CMAPSS_SETTINGS": None}
                )

            self.assertEqual(result.exit_code, 0, result.output)
            output = " ".join(result.output.split())
            self.assertIn("20-cycle risk, 4 paired", output)
            self.assertIn(
                "Hindsight cost lower bound (rolling / shared): 12.00", output
            )
            save.assert_called_once()
            self.assertEqual(save.call_args.args[0], project / "prepared")
            self.assertEqual(save.call_args.args[2], maintenance.config)
            self.assertEqual(maintenance.config.regular_slots, 7)
            self.assertEqual(maintenance.config.weekend_days, 2)
            self.assertEqual(maintenance.config.preventive_budget_per_dispatch, 60.0)
            self.assertEqual(maintenance.config.costs.setup, 3.0)
            self.assertEqual(
                save.call_args.kwargs,
                {
                    "horizon": 20,
                    "replications": 4,
                    "output_dir": project / "reports",
                    "seed": 0,
                },
            )

    def test_sweep_displays_eligible_improvements_and_warns(self) -> None:
        """Show a per-policy comparison and warn on stderr about fleet reuse."""
        high_risk = "rolling_reserved_risk"
        shared = "optimized_shared"
        summary = pd.DataFrame(
            {
                "config_id": [1, 2, 3, 4, 5, 6],
                "policy": [high_risk] * 4 + [shared] * 2,
                "is_current": [True, False, False, False, True, False],
                "on_frontier": [False, True, True, True, True, True],
                "slots": [10, 7, 12, 5, 10, 7],
                "regular_slots": [7, 4, 8, 3, 10, 7],
                "regular_risk": [0.10] * 4 + [None, None],
                "urgent_risk": [0.50, 0.95, 0.95, 0.95, None, None],
                "failures": [1.1, 0.1, 0.0, 2.0, 0.0, 1.0],
                "total_cost": [2000.0, 1500.0, 1000.0, 500.0, 1200.0, 900.0],
            }
        )
        with TemporaryDirectory() as tmp:
            settings_path = Path(tmp) / "settings.toml"
            settings_path.write_text(
                MAINTENANCE_TOML + "\n[maintenance.search]\n"
                "bays = [7, 10]\nregular_percents = [70]\n"
                "regular_risks = [0.10]\nurgent_risks = [0.50, 0.95]\n",
                encoding="utf-8",
            )
            with patch(
                "engine_maintenance.maintenance_sweep.save_maintenance_sweep",
                return_value=(summary, ()),
            ):
                result = CliRunner().invoke(
                    main,
                    ["--settings", str(settings_path), "sweep-maintenance"],
                    env={"COLUMNS": "110"},
                )
        self.assertEqual(result.exit_code, 0, result.output)
        self.assertIn("Warning: Exploratory sensitivity analysis", result.stderr)
        self.assertIn("same engines and initial inspections", result.stderr)
        self.assertIn("does not establish zero future risk", result.stderr)
        self.assertIn("no more bays or mean failures", " ".join(result.stdout.split()))
        self.assertIn(
            "Rolling / high risk 7/4 10%/95% 1.10 → 0.10 2,000.00 → 1,500.00 500.00",
            " ".join(result.stdout.split()),
        )
        self.assertIn(
            "Optimized / shared 10/10 —/— 0.00 → 0.00 1,200.00 → 1,200.00 0.00",
            " ".join(result.stdout.split()),
        )

    def test_simulation_requires_a_maintenance_table(self) -> None:
        """Fail before loading artifacts if no scenario was configured."""
        with TemporaryDirectory() as tmp:
            settings_path = Path(tmp) / "settings.toml"
            settings_path.touch()
            result = CliRunner().invoke(
                main, ["--settings", str(settings_path), "simulate-maintenance"]
            )
        self.assertEqual(result.exit_code, 1, result.output)
        self.assertIn("Add a [maintenance] table", result.output)

    def test_rejects_invalid_maintenance_settings(self) -> None:
        """Report malformed tables, misspelled keys, and invalid typed values."""
        invalid_cases = (
            (MAINTENANCE_TOML, "maintenance = 1\n", "must be a TOML table"),
            ("slots = 10", "slots = true", "maintenance.slots must be an integer"),
            ("slots = 10\n", "", "missing settings in [maintenance]: slots"),
            ("weekend_days = 2", "weekend_days = 8", "maintenance.weekend_days"),
            (
                "idle = 0.25",
                "idel = 0.25",
                "unknown settings in [maintenance.costs]: idel",
            ),
            ("idle = 0.25", 'idle = "free"', "maintenance.costs.idle must be a finite"),
        )
        with TemporaryDirectory() as tmp:
            settings_path = Path(tmp) / "settings.toml"
            for old, new, message in invalid_cases:
                with self.subTest(message=message):
                    settings_path.write_text(
                        MAINTENANCE_TOML.replace(old, new, 1), encoding="utf-8"
                    )
                    with self.assertRaises(ValueError) as raised:
                        read_settings(settings_path)
                    self.assertIn(message, str(raised.exception))


class PrepareDataTests(TestCase):
    """Verify that prepare-data uses the selected settings file."""

    def test_data_dir_is_relative_to_ancestor_settings_file(self) -> None:
        """Use the configured data directory, not the current working directory."""
        with TemporaryDirectory() as tmp:
            project = Path(tmp).resolve()
            working_dir = project / "nested"
            working_dir.mkdir()
            (project / "settings.toml").write_text(
                'data_dir = "prepared"\n', encoding="utf-8"
            )

            with (
                patch("engine_maintenance.cli.Path.cwd", return_value=working_dir),
                patch(
                    "engine_maintenance.dataset.prepare_dataset", return_value=()
                ) as prepare,
            ):
                result = CliRunner().invoke(
                    main, ["prepare-data"], env={"CMAPSS_SETTINGS": None}
                )

            self.assertEqual(result.exit_code, 0, result.output)
            prepare.assert_called_once()
            self.assertEqual(prepare.call_args.args[0], project / "prepared")


class AuditDataTests(TestCase):
    """Verify wildcard selections in the sensor plot CLI."""

    def test_sensor_wildcards_skip_nonfit_engines_and_deduplicate(self) -> None:
        """Expand wildcards across available fit engines and all 21 sensors."""
        with TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            settings = data_dir / "settings.toml"
            settings.touch()
            pd.DataFrame(
                {
                    "subset": ["FD002", "FD003", "FD003"],
                    "engine_id": [1, 4, 5],
                    "partition": ["fit", "fit", "validation"],
                }
            ).to_parquet(data_dir / "train_cycles.parquet")
            (data_dir / "subset_inventory.csv").write_text(
                "subset,operating_conditions\nFD002,6\nFD003,1\n", encoding="utf-8"
            )
            with (
                patch(
                    "engine_maintenance.validation.audit_sensors",
                    return_value=pd.DataFrame(),
                ),
                patch("engine_maintenance.validation.save_sensor_plot") as save,
            ):
                result = CliRunner().invoke(
                    main,
                    [
                        "--settings",
                        str(settings),
                        "audit-data",
                        "--sensor",
                        "*",
                        "*",
                        "10",
                        "--sensor",
                        "FD002",
                        "1",
                        "*",
                    ],
                )
            self.assertEqual(result.exit_code, 0, result.output)
            paths = [call.args[1].name for call in save.call_args_list]
            self.assertCountEqual(
                paths,
                [
                    "FD003_engine_4_sensor_10.png",
                    *(
                        f"FD002_engine_1_sensor_{number:02d}.png"
                        for number in range(1, 22)
                    ),
                ],
            )
