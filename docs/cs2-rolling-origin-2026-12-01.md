# CS2 rolling-origin research — 2026-12-01

Base repository: d92c9373cf97dd49b5e438a56722d9a60aaa2e0c. Production main at 3c265f263183fe058770ffa3e4c43144be8405e7. Production was not changed.

## Independent execution
Inputs: user-supplied BETS-CS2-research-inputs-2026-11-30(1).zip (SHA-256 9dcac0c0aa763394b20e4d3534c481b1891e41020df9d6b30748cae37def3118); all 377 file checksums independently verified. Both transfer ZIPs passed ZIP CRC. Snapshot and 371 raw daily exports were merged by provider ID, excluding technical, disputed and conflicting matches. No third-party raw dumps published.

Protocol: 2026-05-01 to 2026-11-30 UTC, fixed monthly expanding-origin folds; features before kickoff using known finish/observation time or 24h fallback, strictly earlier availability. Stable provider team IDs; at least 10 prior outcomes per team in both rating histories. Same 6403 unique matches across all 12 variants; 8829 eligible-date clean completed candidates, 2426 not included on common history criterion. Accuracy treats exact ties as no hit. Reduced-feature independent replay (rating difference, form, H2H, rest, experience and format); not a replay of the exact current published model. No odds or ROI. History starts fixed 2024-11-30 vs 2025-11-30, rather than a sliding rating window. Supervised training cutoff each month; recent means trailing 365 days. Short-history all and recent are identical here. No hyperparameter optimization on test. No separate untouched future holdout or post-calibration.

Data counters: raw 15423, raw non-finished 894; invalid 16 across ingestion; snapshot CS2 16796, snapshot technical 1046, eligible overlap 651, clean CS2 29592, 16 winner/score conflicts, 1898 unique IDs in quarantine set (includes technical and four previous disputes). Snapshot Dota maps 18087, zero seriesId fields in this public snapshot; no Dota series/total backtest claimed.

## Results
| Candidate | Hits / 6403 | Brier | Log loss | >=70% n / hits |
|---|---:|---:|---:|---:|
| logistic_long_365d | 3992 | .2279057445 | .6474048762 | 1339 / 998 |
| logistic_long_all | 3997 | .2279641939 | .6474816819 | 1305 / 973 |
| lgbm_long_365d | 3998 | .227991 | .647584 | 1250 / 929 |
| lgbm_long_all | 4015 | .228090 | .647818 | 1244 / 917 |
| legacy_long | 4012 | .230884 | .653791 | 326 / 258 |
| dynamic_long | 3911 | .232731 | .657402 | 529 / 402 |
| logistic_short_365d / all | 3894 | .2330771362 | .6583417053 | 953 / 704 |
| lgbm_short_365d / all | 3862 | .2338005220 | .6598645591 | 1122 / 823 |
| dynamic_short | 3874 | .234811 | .661773 | 505 / 382 |
| legacy_short | 3884 | .235247 | .662868 | 229 / 182 |

Monthly test counts May–Nov: 1007,522,565,958,1164,1190,997. Long ratings+365d training compared to long all training shows almost identical probability loss. Long+365d logistic vs long legacy difference log loss -0.006386; exploratory paired day bootstrap (214 days, 3000 draws seed 42) 95% CI [-.00951254,-.00323559]. Against short+365d logistic, difference -0.010937 and CI [-.01451293,-.00717932]. This is a joint history+training data comparison, not a pure rating effect: the short-history recent training rows are fewer, notably 3326 vs 10952 in May. Long history vs short legacy is a rating-only comparison with the same heuristic. No confirmatory multiple-comparison correction; results are exploratory. Logistic at >=70%: 998/1339 (74.53%), 20.91% common cohort coverage, not a future guarantee. Long LightGBM has only 3 more hits than long legacy on this cohort.

## Next steps
Keep existing production model and journal. Reproduce using the committed script and private archive; retain generated per-match report locally/private, not raw dumps on public GitHub. Compare on exact same training IDs when isolating rating history, add full-feature production model, Glicko-2/TrueSkill/BT/CatBoost and independent Dota series + totals (private source contains series metadata). Separate new untouched future test and calibration; verify all CI tests and Pages build before promotion. No claims of profitability. Save artifacts/decision records in GitHub; keep secrets and restricted input data separate.

## Verification and download
The committed provider normalizer and regression test were reconstructed locally from GitHub; Git blob hashes matched exactly (provider 7489900f9846d51f0fda1ef167d6ad8df93b92b3, tests bd0c9e9e29c78ded2e2292d3272da366c68484c0). Node 22: 5 tests passed, zero failed. Historical replay quarantine patch is in 31c3d95f8dcf22f55627276aa28b1a8da6defa9d. Draft PR #2 runs the existing full CI; not merged.
Reproduction: unpack the input ZIP into a private directory ROOT preserving data/tmp paths; use requirements in scripts/research-requirements.txt, then run TZ=UTC OPENBLAS_NUM_THREADS=2 OMP_NUM_THREADS=2 python scripts/cs2-rolling-origin.py ROOT. The script writes ROOT/rolling_report.json including match-level probabilities, folds, and metrics. Keep source dumps and bulk match-level report outside the public repository unless redistribution is verified.
