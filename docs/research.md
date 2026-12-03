# Evaluation and forecast journal

The public app displays timestamps for forecasts actually written before a match, with one forecast per series in each review period. A later prematch estimate appends another entry. The public view uses the last eligible entry. Settlements and observed map counts are separate events. The SHA-256 chain covers appended events and anchors the legacy prefix. CI compares the prefix with the previous main revision. GitHub repository access and its Git history remain the trust boundary.

Each discipline uses its own result stream, rating state, settings, model weights and calibration. CS2 uses verified series and map-pool history. Dota 2 reconstructs best-of series from OpenDota map IDs, order, sides and verified winners. Best-of-two and unknown Dota formats are excluded from the binary series market. Player performance, patch and lineup stability use prior observed records when present. Team profiles in the match detail come from timestamped provider snapshots. Those profiles are not substituted for actual historical lineups. Tournament and format evidence, recent form, opponent strength, rest and head-to-head history are tracked alongside ratings. The report counts rows with usable map, patch and lineup evidence.

The historical replay applies results only after provider completion or, for old records missing finish time, after a 24-hour delay. A known ingestion timestamp further delays release. Old archives without arrival logs are a retrospective reconstruction and cannot attest when the provider first published each result. Simultaneous starts are grouped. Training, model selection, calibration and the final holdout use separate chronological windows. Rows whose labels cross a window boundary are embargoed. The pre-existing fixed Elo, form and head-to-head formula remains the historical control. The live control continues to include its previously available adjustments. Models use no bookmaker inputs.

Dynamic Elo, Glicko-2, TrueSkill, online Bradley–Terry and a beta-binomial strength model are evaluated alongside CatBoost and LightGBM. Machine-learning models are trained in Python and infer in JavaScript with numeric tree splits. Series winner probabilities are mirrored for side symmetry. Totals are trained separately for Bo3 and Bo5 when sample size permits. Historical format frequency and legacy independent maps are controls for totals. The published report gives denominators, Brier score, log loss, and calibration bins. For exact probability ties the backtest reports an abstention. The 65% and 70% confidence bands include their coverage.

The final holdout can veto activation. A model is not replaced by a different candidate after looking at the holdout. Publication requires 100 holdout series, 35 calibration series and probabilistic losses at least as good as the relevant controls. Winner model accuracy must also match the control. Where a model has no published approval, the active app uses its control and labels unvalidated map-total estimates as research. The separately stored card total is the only total eligible for live audit. An observed map count alone is never scored as a forecast.

## Reproduce the study

```sh
python3 -m pip install -r scripts/research-requirements.txt
mkdir -p data/tmp
node scripts/research-data.mjs
python3 scripts/train-research.py data/tmp/research-data.json data/tmp/research-models.json --parity data/tmp/research-parity.json
node scripts/verify-research.mjs data/tmp/research-models.json data/tmp/research-parity.json
npm test
npm run build:pages
```

The GitHub research workflow produces a candidate artifact. The versioned production artifact in `data/private/research-models.json` changes only when a reviewed candidate is committed. Its input hashes fingerprint the matches, recovered results and map archives. The recovered results supplement consists of normalized provider records, compressed to reduce repo size. It can be decoded with `readRecovered` from `scripts/research-archive.mjs`. Existing provider IDs, winners and dates are protected by the archive merge rules.

## One-year replay and result reconciliation

The year supplement consists of normalized bo3.gg and OpenDota captures. CS2 sampling in the earlier part of the year is intermittent. OpenDota omits unlinked or incomplete series. Reproduce the study without inventing any games:

```sh
node scripts/year-study.mjs - 2025-11-24 2026-11-24 data/tmp/year-study.json
python3 scripts/train-research.py data/tmp/year-study.json data/tmp/year-models.json --repeat --parity data/tmp/year-parity.json
node scripts/verify-research.mjs data/tmp/year-models.json data/tmp/year-parity.json
```

The active CS2 winner model was also evaluated on the same November cohort as the previous release. The Dota 2 challenger and revised map totals remain research candidates based on the recent shared test.

The fixture collector rechecks recent CS2 results by match ID and paginates recent OpenDota maps as needed. FACEIT ESEA cross-checking is available when `BETS_FACEIT_TOKEN` and `BETS_FACEIT_CHAMPIONSHIPS` are configured and the provider permits the use case. The operator can also point `BETS_RESULT_REVIEW_PATH` at an array of manually checked results. Each entry supplies `fixtureId`, both team names `a` and `b`, `winner`, `format`, `startedAt`, `finishedAt` or `observedAt`, and an HTTPS match source `url`. Optional `mapCount` is checked against the format. A forfeit can use `resultKind: "technical"`. Manual reviews are settlement evidence and are excluded from training. Contradictory evidence cannot create a new automatic settlement.

## Frozen model check on later series

The research workflow evaluates the committed production bundle before fitting a candidate. The same eligible series are scored by every winner model. Kickoff must be strictly after the bundle's availability timestamp. Each probability must be finite and complementary when team order is reversed. The report includes both input SHA-256 hashes, actual coverage, hits, Brier and log loss.

```sh
node scripts/research-holdout.mjs data/tmp/research-data.json data/private/research-models.json
```

[CI run for 1 December 2026](https://github.com/Ver-Dikt/Bets/actions/runs/46618830225) evaluated 139 of 175 later CS2 series and 11 of 15 later Dota 2 series for bundle `research-v1-46aa17d8f34f`. The replay reconstructs rating and other feature state as of kickoff from the same providers. It does not verify contemporaneous publication or provide independent-source label adjudication. There is too little later Dota 2 data to make an activation decision.

| Winner model | CS2 hits / 139 | CS2 Brier | CS2 log loss |
|---|---:|---:|---:|
| Control | 80 | .24048 | .67330 |
| Glicko-2 | 85 | .23873 | .67168 |
| TrueSkill | 84 | .24070 | .67698 |
| Bayesian | 79 | .24612 | .68567 |
| CatBoost | 86 | .23680 | .66679 |
| LightGBM | 83 | .24623 | .68695 |
| Rating blend | 82 | .23873 | .67073 |
| Hybrid blend | 86 | .23903 | .67176 |

The observed difference for CatBoost merits a new independent test. It is not a promotion decision because the later series have already been inspected for all candidates. The refreshed candidate also matched 41,935 Python and JavaScript probability outputs in CI.

## Archived CS2 lineups

The match card shows observed five-player combinations, changes between observations, and map participations and wins by team, map and player where its provider team ID is present in the [Cito CS2 30-day sample](https://cs2-api.org/cs2-dataset/). The archived subset contains 143 matched maps from 73 series and covers 77 teams. Reported additions and departures are changes between sampled lineups, with two such transitions observed. Individual map wins are team results with that player present. The material originates from Cito's open 30-day tables under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), matched and aggregated by BETS. This display does not contribute to match probabilities. Published sample statistics include K/D/A, ADR, KAST and rating from 128 maps with all ten player identities matching both verified lineups. Map participation and wins use the larger 143-map lineup sample. Observed picks and bans use 483 actions in 69 matched series. Four sequences with an ambiguous last action were excluded. The app preserves denominator and source for each sample.

The later cross-provider check evaluated 28 of 38 later CS2 series matched to Cito scores and team IDs. No linked winner disagreed. Glicko-2, CatBoost, the rating blend and the hybrid blend had Brier of 0.2101, 0.2130, 0.2096 and 0.2098 respectively, compared with 0.2172 for the control. This subset is small and restricted to matches with overlap. It provides a cross-source integrity check and preliminary performance evidence.

OpenDota Live rows expire in the app after 12 minutes from their provider observation. CS2 snapshots use the existing 45-minute freshness window. Both still depend on the fixture collector's cadence and provider availability. On the main snapshot for 1 December 2026 at 10:41 Moscow time, OpenDota Live returned zero qualifying rows, OddsLink had 56 quotes and zero matches linked, API-SPORT returned 401, and PARI and FACEIT were unconfigured.

## Moscow-day match schedule

The default schedule displays every available fixture for today and confirmed series finals. The collector looks up recently started CS2 matches by match ID even when no forecast existed and retains verified results across provider interruptions. The pages distinguish a confirmed finish, a live observation and a match awaiting a status update. The collector and Pages still publish snapshots, so updates may lag the source.

## Paired LightGBM and control comparison

The [December 1 run](https://github.com/Ver-Dikt/Bets/actions/runs/46623391786) evaluated fixed formulas on two cohorts. The after-freeze replay has 139 eligible CS2 series and the historical control. The journal cohort has 134 common CS2 series with a timestamped forecast before kickoff, a verified winner, and the same published model version. Its control includes the adjustments actually used in the app. The cohorts overlap and results are exploratory.

| Model or variant | Replay hits / 139 | Replay Brier | Journal hits / 134 | Journal Brier | Journal log loss |
|---|---:|---:|---:|---:|---:|
| LightGBM | 83 | 0.24623 | 77 | 0.24927 | 0.69356 |
| Control | 80 | 0.24048 | 83 | 0.23770 | 0.66765 |
| LightGBM with 25% control | 79 | 0.24261 | 80 | 0.24418 | 0.68211 |
| Half LightGBM, half control | 77 | 0.24044 | 77 | 0.24055 | 0.67409 |
| LightGBM, 25% shrinkage toward 50% | 83 | 0.24403 | 77 | 0.24626 | 0.68605 |
| Control with 25% Glicko-2 | 81 | 0.23880 | 81 | 0.23689 | 0.66603 |

On the journal cohort, the day-cluster bootstrap 95% interval for the Brier difference of Control with 25% Glicko-2 versus Control was −0.00395 to +0.00261. Smaller Brier and log loss are better and favor well-calibrated probabilities. A hit means the higher-probability side won. LightGBM's 70%+ group had 10 correct of 20 at mean forecast confidence 74.5%; the control's 70%+ group had four correct of four. The research artifact also gives denominators for 50–55%, 55–60% and 60–70%. Keep the live weights until the candidates are tested on a new chronological window.

All 11 eligible after-freeze Dota 2 series came from BLAST SLAM IX. The winner and map-count checks matched the [organizer's published final scores](https://blast.tv/dota/tournaments/blast-slam-ix/match) in all 11. The scored Dota cohort now has an external outcome check. It covers one tournament and has limited power for judging model quality.

On GitHub Pages, visible Today and Live views can fetch the public OpenDota feed directly every minute. A successful empty response clears the previous direct Live results. A failed request falls back to fresh published observations. Browser-origin probing verified OpenDota's CORS header; the tested bo3.gg endpoint responded to the server probe but omitted that header. CS2 therefore continues to use published snapshots on Pages.

## CS2 round form experiment

The experimental winner model adds three inputs from archived map scores. The inputs measure the difference in recent round share, the difference after adjusting for the pre-series Dynamic Elo estimate, and the smaller of the two teams' effective map counts. Map observations have a 45-day half-life and their contribution shrinks toward neutral with a six-map prior. A map enters the replay only after its parent series result is available and after any later recorded map observation.

Both LightGBM variants used the same training settings and series. For each of September, October, and November 2026 (Moscow time), the preceding month was reserved for calibration, and training used results already available before that calibration month. The experiment changes neither the deployed forecast nor the active model bundle.

| Test month | Series | Baseline hits | Round form hits | Baseline Brier | Round form Brier |
|---|---:|---:|---:|---:|---:|
| September | 1,084 | 676 | 699 | 0.22307 | 0.22046 |
| October | 1,093 | 678 | 689 | 0.22447 | 0.22304 |
| November | 892 | 547 | 548 | 0.22619 | 0.22686 |
| Total | 3,069 | 1,901 | 1,936 | 0.22448 | 0.22324 |

The paired difference in Brier was −0.00124. The 95% interval obtained by resampling whole match days was [−0.00281, +0.00042]. A new chronological holdout is needed to confirm the improvement. The archived lineup sample is too short to test replacement effects over these same three months.

```sh
node scripts/research-data.mjs /tmp/bets-round-baseline.json --cs2-only
node scripts/cs2-round-study.mjs /tmp/bets-round-baseline.json /tmp/bets-round-study.json
python scripts/compare-cs2-round-form.py /tmp/bets-round-study.json
```
