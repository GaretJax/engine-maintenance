"""Test that the CLI passes configured paths to the dataset library."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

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
