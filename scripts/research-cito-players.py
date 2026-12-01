"""Aggregate Cito box scores for maps already matched to verified BETS lineups."""

import argparse
import csv
import hashlib
import json
import math
import re
from collections import defaultdict
from pathlib import Path

COUNTS = ('kills', 'deaths', 'assists')
AVERAGES = ('adr', 'kast', 'rating')


def aggregate(lineups, box_scores):
    by_map = defaultdict(list)
    for row in box_scores:
        by_map[row['map_id']].append(row)

    teams = defaultdict(dict)
    maps = 0
    for match in lineups:
        players = by_map[match['lineupSourceMapId']]
        expected = [set(side) for side in match['lineups']]
        if len(players) != 10:
            continue
        sides = defaultdict(list)
        for row in players:
            found = re.fullmatch(r'cs2-player-(?:player-)?([1-9][0-9]*)', row['player_id'])
            if found:
                sides[row['team_id']].append((found.group(1), row))
        if '' in sides or len(sides) != 2 or any(len(side) != 5 for side in sides.values()):
            continue
        ordered = [next((side for side in sides.values() if {id for id, _ in side} == roster), None)
                   for roster in expected]
        if not all(ordered) or ordered[0] is ordered[1]:
            continue

        maps += 1
        for team, roster in zip((match['a'], match['b']), ordered):
            stats = teams[team.removeprefix('bo3:')]
            for player_id, row in roster:
                entry = stats.setdefault(player_id, {
                    'name': '', 'maps': 0, 'count': {key: 0 for key in COUNTS},
                    'sums': {key: 0 for key in AVERAGES},
                    'samples': {key: 0 for key in AVERAGES}
                })
                entry['name'] = row['player_name'].strip() or entry['name']
                entry['maps'] += 1
                for key in COUNTS:
                    if row[key].isdigit():
                        entry['count'][key] += int(row[key])
                for key in AVERAGES:
                    try:
                        value = float(row[key])
                    except ValueError:
                        continue
                    if math.isfinite(value) and value >= 0 and (key != 'kast' or value <= 1):
                        entry['sums'][key] += value
                        entry['samples'][key] += 1
    players = {}
    for team_id, stats in teams.items():
        players[team_id] = {}
        for player_id, entry in stats.items():
            samples = entry['samples']
            players[team_id][player_id] = {
                'name': entry['name'], 'maps': entry['maps'], **entry['count'],
                **{key: round(entry['sums'][key] / samples[key], 4) if samples[key] else None for key in AVERAGES},
                'samples': samples,
            }
    return maps, players


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('lineups', type=Path)
    parser.add_argument('box_scores', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    lineups = json.loads(args.lineups.read_text())['matches']
    with args.box_scores.open(encoding='utf-8-sig', newline='') as source:
        count, teams = aggregate(lineups, csv.DictReader(source))
    if not count:
        raise SystemExit('No Cito box scores matched both verified lineups')
    result = {
        'schemaVersion': 1, 'source': 'Cito CS2 30-day sample', 'license': 'CC BY 4.0',
        'csvSha256': hashlib.sha256(args.box_scores.read_bytes()).hexdigest(),
        'maps': count, 'teams': teams
    }
    args.output.write_text(json.dumps(result, separators=(',', ':'), sort_keys=True) + '\n')


if __name__ == '__main__':
    main()
