"""Evaluate alternative historical coverage on fixed, paired CS2 test windows."""

import argparse
from datetime import datetime, timedelta
import importlib.util
import json
import math
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np


def training_module():
    spec = importlib.util.spec_from_file_location(
        "train_research", Path(__file__).with_name("train-research.py")
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MOSCOW = ZoneInfo("Europe/Moscow")


def parse(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def hits(probabilities, labels):
    return ((probabilities > .5) & (labels == 1)) | ((probabilities < .5) & (labels == 0))


def describe(probabilities, labels):
    if not len(labels):
        return {"matches": 0}
    probability = np.clip(probabilities, .001, .999)
    correct = hits(probability, labels)
    confidence = np.maximum(probability, 1 - probability)
    report = {
        "matches": len(labels),
        "correct": int(correct.sum()),
        "brier": float(np.mean((probability - labels) ** 2)),
        "logLoss": float(-np.mean(labels * np.log(probability) + (1 - labels) * np.log(1 - probability))),
    }
    for low, high, label in [(.55, 1.01, "55+"), (.60, .65, "60–65"), (.70, 1.01, "70+")]:
        mask = (confidence >= low) & (confidence < high)
        report[label] = {"matches": int(mask.sum()), "correct": int(correct[mask].sum())}
        if mask.any():
            report[label]["meanConfidence"] = float(confidence[mask].mean())
    return report


def paired(reference, candidate, labels):
    baseline_hits = hits(reference, labels)
    challenger_hits = hits(candidate, labels)
    improved = int((~baseline_hits & challenger_hits).sum())
    regressed = int((baseline_hits & ~challenger_hits).sum())
    n = improved + regressed
    p_value = min(1., 2 * sum(math.comb(n, i) for i in range(min(improved, regressed) + 1)) / 2**n)
    return {"improved": improved, "regressed": regressed, "exactPairedP": p_value}


def archived_probabilities(journal, pooled, excluded):
    latest = {}
    for event in json.loads(journal.read_text())["events"]:
        if event["type"] != "forecast":
            continue
        r = event["record"]
        if r.get("game") != "cs2" or not r.get("fixtureId", "").startswith("bo3-"):
            continue
        match_id = "cs-" + r["fixtureId"][4:]
        if match_id in pooled and match_id not in excluded and parse(r["createdAt"]) < parse(r["kickoff"]):
            if match_id not in latest or parse(latest[match_id]["createdAt"]) < parse(r["createdAt"]):
                latest[match_id] = r
    result = {}
    for match_id, r in latest.items():
        row = pooled[match_id][0]
        ids = list(map(str, row.get("teamIds") or ()))
        forecast_ids = list(map(str, r.get("providerIds") or ()))
        if not r.get("model", "").startswith("lightGBM@") or len(ids) != 2 or len(forecast_ids) != 2:
            continue
        if ids != forecast_ids and ids != forecast_ids[::-1]:
            continue
        if not r.get("control") or abs((parse(row["date"]) - parse(r["kickoff"])).total_seconds()) > 4 * 3600:
            continue
        if parse(r["createdAt"]) >= parse(row["date"]):
            continue
        probabilities = r["probabilityA"], r["control"]["probabilityA"]
        result[match_id] = probabilities if ids == forecast_ids else tuple(1 - p for p in probabilities)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay_dir", type=Path)
    parser.add_argument("report", type=Path)
    parser.add_argument("--journal", type=Path)
    parser.add_argument("--exclude", action="append", default=[], metavar="MATCH_ID")
    parser.add_argument("--training-cutoff", type=parse, default=parse("2026-09-08T03:10:00+00:00"))
    parser.add_argument("--calibration-start", type=parse, default=parse("2026-09-30T10:15:00+00:00"))
    parser.add_argument("--test-start", type=parse, default=parse("2026-10-22T14:20:00+00:00"))
    args = parser.parse_args()
    trainer = training_module()
    selection_start = args.training_cutoff
    calibration_start = args.calibration_start
    test_start = args.test_start
    first_recent = datetime(2026, 11, 25, tzinfo=MOSCOW)
    end_recent = datetime(2026, 12, 1, tzinfo=MOSCOW)
    if not selection_start <= calibration_start < test_start < end_recent:
        parser.error("Expected chronological training, calibration and test cutoffs")
    variants, coverage = {}, {}
    for file in sorted(args.replay_dir.glob("*-month*.json")):
        data = json.loads(file.read_text())
        rows = [row for row in data["rows"] if row["eligible"]]
        train = [row for row in rows if row["available"] < selection_start.timestamp() * 1000
                 and parse(row["date"]) < selection_start]
        calibration = [row for row in rows if calibration_start <= parse(row["date"]) < test_start
                       and row["available"] < test_start.timestamp() * 1000]
        test = [row for row in rows if test_start <= parse(row["date"]) < end_recent]
        model = {"lightGBM": trainer.boosted(train, None)["lightGBM"]}
        predict = lambda batch: trainer.raw_probabilities(batch, None, model, data["modelNames"], .5)["lightGBM"]
        slope, _ = trainer.calibrate(predict(calibration), trainer.labels(calibration, None), True)
        predictions = trainer.expit(slope * trainer.logit(trainer.clip(predict(test))))
        variants[file.stem] = {row["id"]: (row, p) for row, p in zip(test, predictions)}
        coverage[file.stem] = {
            "train": len(train),
            "calibration": len(calibration),
            "trainWithLineups": sum(min(row["metadata"]["lineupsA"], row["metadata"]["lineupsB"]) > 0 for row in train),
            "testWithLineups": sum(min(row["metadata"]["lineupsA"], row["metadata"]["lineupsB"]) > 0 for row in test),
            "eligibleTest": len(test),
        }
    baseline = variants["12-month"]
    ids = sorted(set.intersection(*(set(rows) for rows in variants.values())) - set(args.exclude))
    for rows in variants.values():
        if any((rows[i][0]["date"], rows[i][0]["actual"]) != (baseline[i][0]["date"], baseline[i][0]["actual"]) for i in ids):
            raise ValueError("Conflicting test dates or results")
    windows = {"holdout": [i for i in ids if parse(baseline[i][0]["date"]) < first_recent],
               "25–30 November": [i for i in ids if parse(baseline[i][0]["date"]) >= first_recent]}
    for offset in range(6):
        day = first_recent.date() + timedelta(days=offset)
        windows[str(day)] = [i for i in windows["25–30 November"] if parse(baseline[i][0]["date"]).astimezone(MOSCOW).date() == day]
    results = {}
    for name, matches in windows.items():
        labels = np.array([baseline[i][0]["actual"] for i in matches])
        probabilities = {key: np.array([rows[i][1] for i in matches]) for key, rows in variants.items()}
        base = probabilities["12-month"]
        results[name] = {key: {**describe(p, labels), **paired(base, p, labels)} for key, p in probabilities.items()}
    paired_recent = {}
    if args.journal:
        published = archived_probabilities(args.journal, baseline, args.exclude)
        for name, matches in windows.items():
            if name == "holdout":
                continue
            matches = [i for i in matches if i in published]
            labels = np.array([baseline[i][0]["actual"] for i in matches])
            probabilities = {key: np.array([rows[i][1] for i in matches]) for key, rows in variants.items()}
            probabilities["published LightGBM"] = np.array([published[i][0] for i in matches])
            probabilities["published control"] = np.array([published[i][1] for i in matches])
            paired_recent[name] = {
                key: {**describe(p, labels), **paired(probabilities["published LightGBM"], p, labels)}
                for key, p in probabilities.items()
            }
    recent = []
    for i in windows["25–30 November"]:
        row = baseline[i][0]
        recent.append({"id": i, "date": row["date"], "teams": row["teams"], "actual": row["actual"],
                       "probabilityA": {key: float(rows[i][1]) for key, rows in variants.items()}})
    cutoffs = [point.isoformat() for point in (selection_start, calibration_start, test_start)]
    args.report.write_text(json.dumps({"coverage": coverage, "cutoffs": cutoffs, "excluded": args.exclude, "windows": results,
                                      "matchedPublished": paired_recent, "recentMatches": recent},
                                      ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
