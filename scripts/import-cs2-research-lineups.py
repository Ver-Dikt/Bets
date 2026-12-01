"""Join a Cito CSV sample to already archived BO3 maps by full series and map result."""
import argparse
from collections import defaultdict
import csv
from datetime import datetime
import json
from pathlib import Path
import re
import unicodedata


def norm(name):
    return "".join(c for c in unicodedata.normalize("NFKD", name.casefold()) if c.isascii() and c.isalnum())


def utc(date):
    return datetime.fromisoformat(date.replace("Z", "+00:00")).timestamp()


def score(value):
    return int(value) if value.isascii() and value.isdigit() else None


def load_csv(folder, name):
    with (folder / f"{name}.csv").open(newline="", encoding="utf-8-sig") as file:
        return list(csv.DictReader(file))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sample", type=Path)
    parser.add_argument("matches", type=Path)
    parser.add_argument("maps", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    matches = json.loads(args.matches.read_text())["matches"]
    maps = json.loads(args.maps.read_text())["matches"]
    by_pair = defaultdict(list)
    by_parent = defaultdict(list)
    for r in matches:
        if r.get("discipline") == "cs2" and r.get("kind") == "series" and r.get("providerTeamIds") and r.get("wins") and r.get("resultKind") != "technical":
            by_pair[tuple(sorted(map(norm, (r["a"], r["b"]))))].append(r)
    for r in maps:
        by_parent[r["seriesId"]].append(r)
    groups = defaultdict(lambda: defaultdict(set))
    for player in load_csv(args.sample, "player-map-stats"):
        if re.fullmatch(r"cs2-player-player-([1-9]\d*)", player["player_id"]):
            groups[player["map_id"]][player["team_id"]].add(player["player_id"].rsplit("-", 1)[-1])
    cito_maps = defaultdict(list)
    for row in load_csv(args.sample, "maps"):
        cito_maps[row["match_id"]].append(row)
    result = {}
    series = set()
    for cito in load_csv(args.sample, "matches"):
        ca, cb = norm(cito["team1_name"]), norm(cito["team2_name"])
        sa, sb = score(cito["team1_score"]), score(cito["team2_score"])
        if cito["status"] != "completed" or not ca or ca == cb or sa is None or sb is None or not cito["starts_at"]:
            continue
        def matches_series(r):
            direct = norm(r["a"]) == ca
            scores = [sa, sb] if direct else [sb, sa]
            return r["wins"] == scores and r["format"] == "Bo" + cito["best_of"] and abs(utc(r["date"]) - utc(cito["starts_at"])) <= 10800
        eligible = [r for r in by_pair[tuple(sorted((ca, cb)))] if matches_series(r)]
        if len(eligible) != 1:
            continue
        r = eligible[0]
        if norm(r["a"]) == ca:
            team_ids = dict(zip((cito["team1_id"], cito["team2_id"]), r["providerTeamIds"]))
        else:
            team_ids = dict(zip((cito["team2_id"], cito["team1_id"]), r["providerTeamIds"]))
        for row in cito_maps[cito["match_id"]]:
            first, second = score(row["team1_score"]), score(row["team2_score"])
            if row["status"] != "completed" or first is None or second is None or first == second:
                continue
            t1, t2 = cito["team1_id"], cito["team2_id"]
            winner, loser = (t1, t2) if first > second else (t2, t1)
            if winner != row["winner_team_id"]:
                continue
            players = groups[row["map_id"]]
            if set(players) != {winner, loser} or any(len(players[t]) != 5 for t in (winner, loser)) or len(players[winner] | players[loser]) != 10:
                continue
            w, l = ("bo3:" + str(team_ids[t]) for t in (winner, loser))
            candidates = [m for m in by_parent[r["id"]] if norm(m["map"]) == norm(row["map_name"])
                          and (m["a"], m["b"], m["winner"]) == (w, l, w)
                          and (m["scoreA"], m["scoreB"]) == (max(first, second), min(first, second))]
            if len(candidates) != 1:
                continue
            m = candidates[0]
            enriched = {**m, "lineups": [sorted(players[winner]), sorted(players[loser])],
                        "lineupSource": "Cito CS2 30-day sample", "lineupSourceMapId": row["map_id"]}
            if m["id"] in result and result[m["id"]] != enriched:
                raise ValueError(f"Conflicting source lineups for {m['id']}")
            result[m["id"]] = enriched
            series.add(r["id"])
    report = {"series": len(series), "maps": len(result)}
    args.output.write_text(json.dumps({**report, "matches": list(result.values())}, ensure_ascii=False) + "\n")
    print(report)


if __name__ == "__main__":
    main()
