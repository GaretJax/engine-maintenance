"""Test CLI settings and sensor selection."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import pandas as pd
from click.testing import CliRunner

from engine_maintenance.cli import main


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
