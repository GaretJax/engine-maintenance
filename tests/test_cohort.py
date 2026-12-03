"""Test inspection draws and their alignment to training cycles."""

from unittest import TestCase

import pandas as pd

from engine_maintenance.cohort import draw_inspections, select_inspections
from engine_maintenance.settings import Settings


class InspectionCohortTests(TestCase):
    """Verify cohort membership and inspection matching."""

    def setUp(self) -> None:
        """Create engines that fail before, at, and after a fixed inspection age."""
        self.splits = pd.DataFrame(
            {
                "subset": ["FD001", "FD001", "FD001", "FD001", "FD003"],
                "engine_id": [1, 2, 3, 4, 3],
                "partition": [
                    "fit",
                    "calibration",
                    "validation",
                    "validation",
                    "calibration",
                ],
                "cycles_to_failure": [8, 2, 3, 7, 6],
            }
        )
        self.train = pd.DataFrame(
            {
                "subset": ["FD001", "FD001", "FD003"],
                "engine_id": [4, 4, 3],
                "partition": ["validation", "validation", "calibration"],
                "cycle": [2, 3, 3],
                "rul": [5, 4, 3],
            }
        )
        self.draws = draw_inspections(
            self.splits, Settings(inspection_min=3, inspection_max=3)
        )

    def test_draws_keep_failures_but_cohort_does_not(self) -> None:
        """Draw exactly once per non-fit engine and exclude failure at inspection."""
        self.assertEqual(self.draws["engine_id"].tolist(), [2, 3, 4, 3])
        self.assertEqual(self.draws["inspection_cycle"].tolist(), [3, 3, 3, 3])
        self.assertEqual(self.draws["in_cohort"].tolist(), [False, False, True, True])
        cohort = select_inspections(self.train, self.draws)
        self.assertEqual(cohort["engine_id"].tolist(), [4, 3])
        self.assertEqual(cohort["cycle"].tolist(), [3, 3])
        self.assertEqual(cohort["rul"].tolist(), [4, 3])

    def test_missing_cycle_is_an_error(self) -> None:
        """Reject an eligible draw without its corresponding training row."""
        with self.assertRaisesRegex(ValueError, "no matching training cycle"):
            select_inspections(self.train.iloc[:2], self.draws)

    def test_duplicate_cycle_is_an_error(self) -> None:
        """Reject ambiguous matches rather than duplicating an inspection."""
        with self.assertRaisesRegex(ValueError, "one-to-one"):
            select_inspections(pd.concat([self.train, self.train]), self.draws)
