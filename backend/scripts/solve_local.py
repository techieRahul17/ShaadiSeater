"""Solve a request file locally (no AWS) and print a readable summary.

    python scripts/solve_local.py ../data/seed/wedding_400.json
    python scripts/solve_local.py ../data/seed/wedding_400.json --late ../data/seed/late_family.json
    python scripts/solve_local.py ../data/seed/impossible.json
    python scripts/solve_local.py ../data/seed/wedding_400.json --out plan.json
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from seating import run_pipeline  # noqa: E402


def summarise(result: dict, request: dict) -> None:
    print(f"status: {result['status']}")
    for p in result.get("problems", []):
        print(f"  PROBLEM {p['code']}: {p['message']}")
    for w in result.get("warnings", []):
        print(f"  warning {w['code']}: {w['message']}")
    plan = result.get("plan")
    if not plan:
        return
    s = plan["stats"]
    print(f"seated {s['seated']}/{s['seats']} seats, cost {s['cost']} {s['breakdown']}, churn {s['churn']}")
    guests = {g["id"]: g for g in request["guests"]}
    tables = {t["id"]: t for t in request["tables"]}
    for gid, g in guests.items():
        if (g.get("elderly") and g.get("wheelchair")) or g.get("keepApart"):
            tid = plan["assignments"].get(gid)
            t = tables.get(tid, {})
            print(f"  {g['name'] or gid:28s} -> {tid} (warmth {t.get('warmth')}, accessible {t.get('accessible')})")
    if plan["moved"]:
        print(f"moved {len(plan['moved'])} previously seated guest(s):")
        for m in plan["moved"]:
            print(f"  {guests[m['guestId']]['name'] or m['guestId']}: {m['from']} -> {m['to']}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("request", type=Path)
    ap.add_argument("--late", type=Path, help="parties+guests to add after the first solve (re-solve demo)")
    ap.add_argument("--out", type=Path, help="write the final result JSON here")
    args = ap.parse_args()

    request = json.loads(args.request.read_text(encoding="utf-8"))
    t0 = time.perf_counter()
    result = run_pipeline(request)
    print(f"--- first solve ({(time.perf_counter() - t0) * 1000:.0f} ms)")
    summarise(result, request)

    if args.late and result.get("plan"):
        late = json.loads(args.late.read_text(encoding="utf-8"))
        request = {
            **request,
            "mode": "incremental",
            "baseVersion": result["version"],
            "parties": request.get("parties", []) + late.get("parties", []),
            "guests": request["guests"] + late.get("guests", []),
            "previousAssignments": result["plan"]["assignments"],
        }
        t0 = time.perf_counter()
        result = run_pipeline(request)
        print(f"\n--- re-solve with late RSVPs ({(time.perf_counter() - t0) * 1000:.0f} ms)")
        summarise(result, request)

    if args.out:
        args.out.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"\nwrote {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
