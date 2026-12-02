"""Compare round-score features on a chronological replay of CS2 series."""

import json
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
from lightgbm import LGBMClassifier
from scipy.optimize import minimize_scalar
from scipy.special import expit, logit


def timestamp(value):
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=ZoneInfo("Europe/Moscow"))
    return round(dt.timestamp() * 1000)


def matrices(rows, extra):
    vectors = np.array([row["vector"] for row in rows])
    mirrored = np.array([row["mirrored"] for row in rows])
    if extra:
        margin = np.array([[row["margin"][key] for key in ("share", "adjusted", "both")] for row in rows])
        vectors = np.column_stack((vectors, margin))
        mirrored = np.column_stack((mirrored, margin * [-1, -1, 1]))
    return vectors, mirrored


def metrics(probabilities, actual):
    return {
        "n": len(actual),
        "hits": int(np.count_nonzero((probabilities != .5) & ((probabilities > .5) == actual))),
        "brier": float(np.mean((probabilities - actual) ** 2)),
    }


def daily_interval(dates, delta):
    days = np.array([datetime.fromisoformat(date).astimezone(ZoneInfo("Europe/Moscow")).date()
                     for date in dates])
    _, indices = np.unique(days, return_inverse=True)
    counts = np.bincount(indices)
    sums = np.bincount(indices, weights=delta)
    selection = np.random.default_rng(2026).integers(len(counts), size=(5000, len(counts)))
    means = sums[selection].sum(axis=1) / counts[selection].sum(axis=1)
    return np.quantile(means, [.025, .975]).tolist()


def main():
    data = json.loads(Path(sys.argv[1]).read_text())
    rows = [row for row in data["games"]["cs2"] if row["eligible"] and row["actual"] in (0, 1)]
    starts = [timestamp(row["date"]) for row in rows]
    periods = [("2026-08-01", "2026-09-01", "2026-10-01"),
               ("2026-09-01", "2026-10-01", "2026-11-01"),
               ("2026-10-01", "2026-11-01", "2026-12-01")]
    combined = {"actual": [], "baseline": [], "rounds": []}
    dates = []
    for previous, start, end in periods:
        cutoff, lower, upper = map(timestamp, (previous, start, end))
        train = [row for row, at in zip(rows, starts) if at < cutoff and row["available"] < cutoff]
        calibration = [row for row, at in zip(rows, starts) if cutoff <= at < lower and row["available"] < lower]
        test = [row for row, at in zip(rows, starts) if lower <= at < upper and row["available"] > at]
        labels = np.array([row["actual"] for row in train])
        cal_labels = np.array([row["actual"] for row in calibration])
        actual = np.array([row["actual"] for row in test])
        combined["actual"].extend(actual)
        dates.extend(row["date"] for row in test)
        output = {}
        for variant in ("baseline", "rounds"):
            extra = variant == "rounds"
            x, reverse = matrices(train, extra)
            model = LGBMClassifier(n_estimators=96, num_leaves=12, learning_rate=.035, reg_lambda=8.,
                min_child_samples=12, random_state=2026, n_jobs=2, verbosity=-1,
                deterministic=True, force_col_wise=True)
            model.fit(np.concatenate((x, reverse)), np.concatenate((labels, 1 - labels)))

            def logits(sample):
                direct, mirrored = matrices(sample, extra)
                p = (model.booster_.predict(direct) + 1 - model.booster_.predict(mirrored)) / 2
                return logit(np.clip(p, .001, .999))

            calibration_logits = logits(calibration)

            def objective(slope):
                z = slope * calibration_logits
                return np.mean(np.logaddexp(0, z) - cal_labels * z) + .015 * (slope - 1) ** 2

            slope = minimize_scalar(objective, bounds=(.05, 5), method="bounded").x
            probabilities = expit(slope * logits(test))
            output[variant] = metrics(probabilities, actual)
            combined[variant].extend(probabilities)
        print(json.dumps({"from": start, **output}), flush=True)
    actual = np.asarray(combined["actual"])
    baseline = np.asarray(combined["baseline"])
    rounds = np.asarray(combined["rounds"])
    delta = (rounds - actual) ** 2 - (baseline - actual) ** 2
    print(json.dumps({"combined": {
        "baseline": metrics(baseline, actual),
        "rounds": metrics(rounds, actual),
        "brierDelta95": daily_interval(dates, delta),
    }}), flush=True)


if __name__ == "__main__":
    main()
