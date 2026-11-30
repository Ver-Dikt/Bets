"""Cache daily CS2 result payloads for local historical replay."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import json
from pathlib import Path
import subprocess
import tempfile
import time
from urllib.parse import urlencode


def fetch(day, output):
    target = output / f"{day}.json"
    if target.exists():
        return True
    query = urlencode({"date": day, "utc_offset": 0, "filter[discipline_id][eq]": 1})
    url = f"https://api.bo3.gg/api/v2/matches/finished?{query}"
    with tempfile.NamedTemporaryFile(dir=output, suffix=".tmp", delete=False) as scratch:
        temp = Path(scratch.name)
    try:
        subprocess.run(["curl", "-fLsS", "--retry", "2", "--max-time", "15", url, "-o", str(temp)], check=True)
        payload = json.loads(temp.read_text())
        if not isinstance(payload.get("data", {}).get("tiers"), dict):
            raise ValueError("Unexpected source schema")
        temp.replace(target)
        return True
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"{day}: {error}", flush=True)
        return False
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("start", type=date.fromisoformat)
    parser.add_argument("end", type=date.fromisoformat)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.end < args.start:
        parser.error("end must not precede start")
    args.output.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=3) as pool:
        requests = []
        for offset in range((args.end - args.start).days + 1):
            day = args.start + timedelta(days=offset)
            requests.append(pool.submit(fetch, day, args.output))
            time.sleep(.6)
        completed = sum(result.result() for result in requests)
    print(f"Fetched or cached {completed} of {len(requests)} days")
    return int(completed != len(requests))


if __name__ == "__main__":
    raise SystemExit(main())
