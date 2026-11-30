"""Score frozen CS2 forecasts against the published journal and results."""
import argparse
from collections import Counter, defaultdict
from datetime import datetime
import json
from pathlib import Path
from zoneinfo import ZoneInfo


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("journal", type=Path)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("day")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    journal = json.loads(args.journal.read_text())["events"]
    snapshot = json.loads(args.snapshot.read_text())
    disputes = {x["id"] for x in json.loads(
        (Path(__file__).parent.parent / "data/research/cs2-history-disputes.json").read_text()
    )["matches"]}
    forecasts = {e["record"]["id"]: e["record"] for e in journal if e["type"] == "forecast"}
    latest, outcomes, technical, settlements = {}, defaultdict(set), set(), set()
    for r in forecasts.values():
        day = datetime.fromisoformat(r["kickoff"]).astimezone(ZoneInfo("Europe/Moscow")).date().isoformat()
        if day != args.day or r["game"] != "cs2" or r["createdAt"] >= r["kickoff"]:
            continue
        i = r["fixtureId"]
        if i not in latest or latest[i]["createdAt"] < r["createdAt"]:
            latest[i] = r
    for row in snapshot["matches"]:
        if row.get("kind") != "series" or not row["id"].startswith("cs-"):
            continue
        i = "bo3-" + row["id"][3:]
        if row.get("resultKind") == "technical":
            technical.add(i)
        elif row.get("winner"):
            outcomes[i].add(row["winner"].casefold())
    for e in journal:
        if e["type"] == "technical-result":
            technical.add(e.get("fixtureId"))
        r = forecasts.get(e.get("forecastId"))
        if e["type"] == "settlement" and r and e.get("result") in (0, 1):
            settlements.add(r["fixtureId"])
            winner = r["pick"] if e["result"] else (r["b"] if r["pick"] == r["a"] else r["a"])
            outcomes[r["fixtureId"]].add(winner.casefold())
    scored, excluded = [], Counter()
    for i, r in latest.items():
        reason = None
        if i in technical:
            reason = "technical"
        elif "cs-" + i[4:] in disputes or len(outcomes[i]) > 1:
            reason = "disputed"
        elif not outcomes[i]:
            reason = "missingResult"
        elif not r.get("control"):
            reason = "missingControl"
        if reason:
            excluded[reason] += 1
            continue
        winner = next(iter(outcomes[i]))
        if winner not in {r["a"].casefold(), r["b"].casefold()}:
            excluded["unmatchedTeam"] += 1
            continue
        scored.append({"fixture": i, "teams": [r["a"], r["b"]], "winner": winner,
                       "actualA": winner == r["a"].casefold(), "model": r["model"],
                       "published": r["probabilityA"], "control": r["control"]["probabilityA"]})
    summaries = {}
    for key in ("published", "control"):
        summaries[key] = {}
        for cutoff in (.50, .55, .70):
            picks = [r for r in scored if max(r[key], 1 - r[key]) >= cutoff and r[key] != .5]
            summaries[key][str(cutoff)] = {"count": len(picks), "correct": sum((r[key] > .5) == r["actualA"] for r in picks)}
    result = {"day": args.day, "snapshotAt": snapshot["updatedAt"], "forecasts": len(latest),
              "scored": len(scored), "excluded": dict(excluded),
              "journalSettled": len(settlements.intersection(latest)),
              "validatedTotals": sum(bool((r.get("total") or {}).get("validated")) for r in latest.values()),
              "forecastsWithRecordedOdds": sum(bool(r.get("odds")) for r in latest.values()),
              "summary": summaries, "matches": scored}
    args.output.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
    print({k: v for k, v in result.items() if k != "matches"})


if __name__ == "__main__":
    main()
