# CS2 history audit, 30 November 2026

This branch contains research for the winner market. The production forecasts and the published pre-match journal are separate from the reconstructed forecasts. BO3 results in the earlier archive may lack original ingestion timestamps. The replay applies the existing completion-time rules to them. It cannot reproduce the actual publication time of an old result.

## Data

Daily series results come from the same bo3.gg endpoint used by BETS. The additional year starts on 30 November 2024. The importer skips technical results, merges by provider match ID, and skips the four reviewed disputes recorded in the accompanying JSON. The list records individual findings, and is unrelated to whether a model prediction was correct.

The Cito 30-day CSV sample provides separate match, map and player-stat tables. The importer requires a unique series with matching teams, format, timing and series score. It then requires a unique archived map with matching score and winner, and five distinct player IDs on each team. Local cache files and source CSV files are not tracked in Git. These joins verify a limited roster sample and do not establish coverage of the full two years.

## Reproduce locally

```sh
python -m venv data/tmp/venv
data/tmp/venv/bin/pip install -r scripts/research-requirements.txt
python scripts/fetch-cs2-history.py 2024-11-30 2025-11-29 data/tmp/raw-cs2
python scripts/fetch-cs2-history.py 2026-11-25 2026-11-30 data/tmp/raw-cs2
node scripts/cs2-history-replay.mjs data/tmp/raw-cs2 data/tmp/cs2-two-year
data/tmp/venv/bin/python scripts/compare-cs2-history.py data/tmp/cs2-two-year data/tmp/cs2-two-year/report.json
```

Download the optional match, map and player-map CSVs from the [Cito sample page](https://cs2-api.org/cs2-dataset/) and save them in the sample directory as `matches.csv`, `maps.csv`, and `player-map-stats.csv`. Then run `scripts/import-cs2-research-lineups.py` with that directory, the local series archive, the local map archive and the target JSON. Supply that JSON as the third argument of the replay script. The fourth argument optionally selects a frozen base match archive. For the stored runs use the exact base revision and commands in [HANDOVER.md](../HANDOVER.md). The default chronological test uses the same fixed October boundary for both historical windows. A separate 28–30 November test uses a later training cutoff so the November roster sample can contribute to training.

For a comparison against actually published forecasts, pass `--journal` with a journal snapshot to the evaluation script. The comparison requires matching provider IDs and a forecast recorded before both the journal kickoff and the archive start. Evaluated match IDs are paired across variants. Lower Brier scores mean better probability estimates. Counts at 55% and 70% also show coverage, because different variants may produce a different number of choices. Results are evaluated as of the date of the experiment. No prediction outcomes are inferred for 1–4 December.
