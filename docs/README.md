# Documentation and handoff

This is the implementation guide for the MIT 15.774 C-MAPSS project. The Python package, CLI, tests, settings, and prepared snapshot are in the `implementation/` repository. The course materials and proposal in the surrounding workspace are separate from this checkout.

| Read this for… | Document |
| --- | --- |
| How the stages fit together; rebuilding in order | [Pipeline](pipeline.md) |
| Every Click command, with inputs, outputs, and options | [Command reference](commands.md) |
| TOML keys, defaults, validation, paths, and what to rerun | [Settings](settings.md) |
| Parameter choices, assumptions, dispatch rules, and optimization | [Design decisions](decisions.md) |
| Every shipped data file, row counts, columns, and join keys | [Artifact catalog](artifacts.md) |
| What the UI can read or compute, and where the existing API stops | [UI handoff](ui-handoff.md) |
| Observed within-scenario comparisons on the snapshot fleet | [Exploratory sweep results](maintenance-sweep-results.md) |
| The static browser app and its data export | [Web explorer](../web/README.md) |

Use the committed snapshot to start exploring immediately. To regenerate it, use the [pipeline](pipeline.md) with an isolated `data_dir`. The downloaded source ZIP is deliberately not versioned; only `prepare-data` needs it. Joblib artifacts are executable on deserialization: load only trusted local copies in the locked Python environment, never files supplied by UI users.
