# Engine Maintenance Explorer (web)

A static TypeScript app for exploring the snapshot: pick a shop-floor model, prices, shop-floor parameters and a forecaster, then simulate the maintenance replay in the browser. Models are pre-computed by the Python CLI and frozen; the shop floor is re-simulated live for every change. No server is needed.

Stack: React 19, Vite, Tailwind CSS 4, ECharts, zustand, and HiGHS (WebAssembly) for the hindsight LP bound.

## Quick start

```sh
cd web
npm ci
npm run dev        # http://localhost:5173
npm run build      # static site in web/dist (relative paths, any static host)
npm test           # bit-exact parity with the Python replay
npm run typecheck
```

`web/public/data/` holds the exported snapshot and is committed. Regenerate it after changing models, calibration or `[maintenance]` settings:

```sh
uv run --locked engine-maintenance --settings settings.toml export-web
```

The default output is `web/public/data` beside `settings.toml`; `--output DIR` writes elsewhere.

## Deployment

Pushes to `main` that touch `web/` run `.github/workflows/web.yml`: typecheck, parity tests and build, then `wrangler deploy` of `dist/` as a static-assets-only Cloudflare Worker at <https://cmapss.stoppani.name> (`wrangler.jsonc`). Pull requests run the same checks without deploying, and the workflow can be started by hand from the Actions tab on `main`.

The deploy job needs two repository secrets:

| Secret | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | An API token with *Workers Scripts: Edit* on the account and *Workers Routes: Edit* and *DNS: Edit* on the `stoppani.name` zone |
| `CLOUDFLARE_ACCOUNT_ID` | The account that owns the `stoppani.name` zone |

The zone must be active on Cloudflare; Wrangler creates the `cmapss` custom domain record on the first deploy. `public/_headers` makes hashed `assets/` immutable and revalidates `data/`. To deploy from a workstation instead: `npx wrangler login`, then `npm run deploy`.

## What is exported

| File | Contents |
| --- | --- |
| `manifest.json` | Version, risk horizon, seed, replications, models, policies, default scenario and prices, sweep search space, and the CLI's exploratory-limitation text |
| `replay.json` | The 132 validation engines (subset, id, start age, failure cycle) and the CLI's reference duration draws |
| `risks.f64` | Calibrated `H`-cycle failure probabilities, float64 `[model][elapsed cycle][engine]`, NaN when not operating |
| `rul.f32` | Point RUL forecasts, same layout, float32 |
| `histories.f32` | Raw and normalized sensor histories of the replay engines, with offsets in the manifest |
| `models.json` | Features, importances (forest impurity, ridge coefficients) and hyperparameters per model and subset |
| `tables/*.json` | CLI reports in column form `{columns, data}` |

## How the simulation matches the CLI

`src/sim/` is a port of `engine_maintenance.maintenance` and the replay helpers:

- `rng.ts` reproduces NumPy's `SeedSequence`, `PCG64`, bounded integers and `permutation`, so paired duration draws and the random-slots lottery match the CLI draw for draw.
- `simulate.ts` follows the Python order of operations exactly. Optimized dispatch uses the exact highest-gain prefix (all job costs are equal within a dispatch), with branch and bound as a fallback for unequal costs.
- `hindsight.ts` builds the same LP and solves it with HiGHS.

`tests/parity.test.ts` checks this against fixtures from `scripts/make_fixtures.py` and the snapshot: all 570 `maintenance_runs` rows, the replication-1 job log, all 776 sweep configurations (7,760 runs) and the hindsight bounds. A replay of 132 engines over 100 cycles takes about 1.4 ms.

## App structure

| Path | Role |
| --- | --- |
| `src/state/store.ts` | Working scenario, baseline choice, and named scenarios persisted in `localStorage` |
| `src/analysis/` | Scenario ↔ simulator mapping, baselines, grid enumeration |
| `src/workers/` | Web Worker pool with chunked jobs, progress and cancellation; falls back to the main thread if workers are unavailable |
| `src/tabs/` | The project and data set page (the landing page) and the pipeline overview (a five-phase flow from data preparation and modeling to decision, analysis (links to the business pages) and results against a no-forecast or age-only baseline, with a forecaster selector; the project page covers the proposal's question and approach, how the app implements it, and the C-MAPSS data with its numbers), business tabs (dashboard, studio, landscape, optimizer, my scenarios) and data-science tabs (data, forecast models with a comparison and one section per model, forecast explorer, CLI snapshot, caveats) |
| `src/charts/` | Shop-floor graphics (bay Gantt, bay board, fleet heatmap, state area, outcome Sankey) and the tornado charts of what changed between two configurations (Dashboard vs baseline, Optimizer selected → optimized, forecasters relative to a chosen row) |
| `src/help/` | Contextual help: topic registry (`topics/`), the right-side drawer and the `?` buttons, and `references.ts`, the further-reading catalogue |

## Simple and Full views

A switch at the top of the navigation picks the view; Simple is the default, and the choice is stored with the scenario in `localStorage`.

- **Full** shows every setting, chart and page.
- **Simple** hides the advanced parts and uses plainer wording: no replay assumptions, price presets only (no price inputs), no optimized dispatch (a short-sighted rule that ignores downtime and the option to wait, so it can cost more than a well-set threshold; a scenario that already uses it gets a one-click switch to a risk threshold), no spend cap or unused-parameter rows; on the Dashboard no hindsight baseline, per-draw comparison, "What changed" tornados, Maintenance activity or All KPIs table; no duration-draw choice in the Scenario studio; no Parameter landscape, Optimizer, CLI snapshot or Caveats pages; and on Forecast models no comparison overview, with each model reduced to its description, average error, risk score and predicted-vs-real chart. Links to hidden pages are hidden too.

Components take plain-language variants as props: `PageHeader plain=…`, `Card plain=…` and `Section plain=…` replace the lead or subtitle in the simple view; `useSimple()` and `tabVisible()` in `src/state/store.ts` drive the rest.

## Contextual help

Muted `?` discs next to titles, charts, KPIs and form fields open a right-side drawer. Each topic gives the data source, method, how to read the element, caveats, related topics and further reading. *Help topics* in the navigation lists them all, with search, plus a reading list of the papers, documentation and data behind the methods.

Topics live in `src/help/topics/*.ts` and accept `**bold**`, `*italic*`, `` `code` `` and `[[topic.id|label]]` links. Components take a `help="topic.id"` prop (`Card`, `PageHeader`, `Field`, `Kpi`) or render `<HelpButton topic="…" />`. Readings are cited by id from `references.ts`; add an entry only after checking that its DOI or URL resolves. `tests/help.test.ts` fails on any help id, link, related topic or reading id that does not exist.

## Comparison rules

A shop-floor model (the service schedule, batch reviews or rolling, and the replay assumptions) together with a price set is a *lens*: an alternative view of reality. The app never ranks lenses against each other. Inside a lens, the policy (preventive dispatch and bay reservation), the shop-floor parameters and the forecaster are the variables to compare and optimize: the Dashboard offers the other policies of the schedule as baselines, the optimizer can search them, and saved scenarios are grouped by lens whatever their policy. Saved scenarios and baselines from another lens are shown but disabled for comparison.

The replay has no warm-up: every run starts with the fleet at its inspection ages and no history of the policy, so low preventive thresholds inherit a backlog at cycle 0. This is documented (Caveats tab, Project page, `caveats.warmup` help topic) but not corrected.

The CLI's warnings are kept next to the numbers they qualify: the replay fleet was also used for selection, so results are exploratory and optimistic (winner's curse). The hindsight bound is a cost bound only, valid for rolling/shared dispatch without grounding.

Binary arrays are also served as `<name>.wasm` by hosts that only accept standard web media types; the data loader tries that name when the plain one fails.
