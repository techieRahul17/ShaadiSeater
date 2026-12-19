"""The solve workflow as JSON-in / JSON-out steps.

Each function is one state of the Step Functions workflow
(``infra/statemachine/solve.asl.json``) and is wrapped 1:1 by a Lambda handler.
``pipeline.run_pipeline`` chains them in-process for tests and local dev, so
the cloud and local paths run exactly the same code.

Workflow state shape (camelCase, it's what Step Functions passes around):

    {"ok", "status", "meta": {"eventId","mode","baseVersion","dryRun"}, "request",
     "problems", "warnings", "seedAssignments", "tries", "candidates"}

``request`` and every set of assignments are packed (see ``packing.py``), so
the largest events stay under the 256 KB that Step Functions can pass along.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from typing import Any

from .cost import WARM_TARGET, score_breakdown
from .feasibility import check_feasibility
from .greedy import greedy_seed
from .models import DRAUGHT_ZONE, MODE_INCREMENTAL, Event, Problem, error, warning
from .packing import pack, unpack
from .refine import refine
from .state import Context, SeatingState
from .validation import PreviousLoader, event_to_request, parse_request
from .verify import verify_plan

STATUS_INVALID = "INVALID"
STATUS_INFEASIBLE = "INFEASIBLE"
STATUS_SOLVED = "SOLVED"
STATUS_CONFLICT = "CONFLICT"

Saver = Callable[[str, int, dict, dict], int]  # (eventId, baseVersion, plan, request) -> new version


def _dicts(problems: list[Problem]) -> list[dict]:
    return [p.to_dict() for p in problems]


def _event(state: dict) -> Event:
    event, errors, _ = parse_request(unpack(state["request"]))
    if event is None:  # can't happen after validate; fail loudly if it does
        raise ValueError(f"normalised request failed to re-parse: {[e.message for e in errors]}")
    return event


# ---------------------------------------------------------------- step 1
def validate(raw: Any, previous_loader: PreviousLoader | None = None) -> dict:
    event, errors, warnings = parse_request(raw, previous_loader)
    meta = {
        "eventId": raw.get("eventId") if isinstance(raw, dict) else None,
        "mode": event.mode if event else None,
        "baseVersion": event.base_version if event else None,
        "dryRun": event.dry_run if event else False,
    }
    if event is None:
        return {"ok": False, "status": STATUS_INVALID, "meta": meta, "problems": _dicts(errors), "warnings": _dicts(warnings)}
    return {"ok": True, "meta": meta, "request": pack(event_to_request(event)), "problems": [], "warnings": _dicts(warnings)}


# ---------------------------------------------------------------- step 2
def feasibility(state: dict) -> dict:
    problems = check_feasibility(_event(state))
    if problems:
        return {**state, "ok": False, "status": STATUS_INFEASIBLE, "problems": _dicts(problems)}
    return {**state, "ok": True}


# ---------------------------------------------------------------- step 3
def seed(state: dict) -> dict:
    event = _event(state)
    ctx = Context(event)
    st = greedy_seed(ctx)
    unplaced = st.unplaced()
    if unplaced:
        ids = sorted(g for u in unplaced for g in ctx.units[u].guest_ids)
        return {
            **state,
            "ok": False,
            "status": STATUS_INFEASIBLE,
            "problems": [
                error(
                    "COULD_NOT_PLACE",
                    f"Could not find a valid table for {len(ids)} guest(s) without breaking a hard rule. "
                    "Usually tables are too full for the families that must sit together: add a table or relax keep-together.",
                    guest_ids=ids,
                ).to_dict()
            ],
        }
    first = event.options.seed
    return {
        **state,
        "ok": True,
        "seedAssignments": pack(st.assignments()),
        "tries": [{"seed": first + i} for i in range(event.options.tries)],
    }


# ---------------------------------------------------------------- step 4 (one per Map iteration)
def refine_try(item: dict) -> dict:
    """``item`` = {"request", "seedAssignments", "seed"}. Runs in parallel in the Map state."""
    started = time.perf_counter()
    event = _event(item)
    ctx = Context(event)
    st = SeatingState.from_assignments(ctx, unpack(item["seedAssignments"]))
    max_churn = event.options.max_churn if event.mode == MODE_INCREMENTAL else None
    res = refine(st, item["seed"], event.options.iterations, event.options.time_budget_ms, max_churn)
    return {
        "seed": item["seed"],
        "assignments": pack(st.assignments()),
        "cost": round(res.cost, 4),
        "iterations": res.iterations,
        "timedOut": res.timed_out,
        "elapsedMs": round((time.perf_counter() - started) * 1000),
    }


# ---------------------------------------------------------------- step 5
def finalize(state: dict, saver: Saver | None = None, now: Callable[[], float] = time.time) -> dict:
    """Verify every candidate, keep the best valid one (seed plan as fallback), save it unless it is a dry run."""
    event = _event(state)
    candidates = list(state.get("candidates") or [])
    candidates.append({"seed": None, "assignments": state["seedAssignments"], "cost": float("inf"), "iterations": 0})

    chosen = None
    rejected = 0
    for cand in sorted(candidates, key=lambda c: (c["cost"], c["seed"] is None, c["seed"] or 0)):
        assignments = unpack(cand["assignments"])
        if verify_plan(event, assignments):
            rejected += 1
            continue
        chosen = {**cand, "assignments": assignments}
        break

    meta = state["meta"]
    if chosen is None:
        # Every candidate broke a hard rule: a bug, never show it.
        return {
            "status": STATUS_INFEASIBLE,
            "eventId": meta["eventId"],
            "problems": [error("VERIFY_FAILED", "No candidate plan passed the hard-rule check").to_dict()],
            "warnings": state.get("warnings", []),
        }

    plan = build_plan(event, chosen["assignments"], state.get("candidates") or [], chosen.get("seed"))
    warnings = list(state.get("warnings", [])) + plan.pop("_warnings")
    if rejected:
        warnings.append(warning("CANDIDATES_REJECTED", f"{rejected} refined candidate(s) failed verification and were dropped").to_dict())

    version = meta["baseVersion"] + 1
    if saver is not None and not meta.get("dryRun"):
        try:
            version = saver(meta["eventId"], meta["baseVersion"], plan, unpack(state["request"]))
        except VersionConflict as exc:
            return {
                "status": STATUS_CONFLICT,
                "eventId": meta["eventId"],
                "problems": [
                    error(
                        "STALE_PLAN",
                        f"Someone saved a newer plan (v{exc.latest}) since you loaded v{meta['baseVersion']}. "
                        "Reload the latest plan and solve again.",
                    ).to_dict()
                ],
                "warnings": warnings,
            }
    plan["version"] = version
    plan["createdAt"] = round(now())
    return {"status": STATUS_SOLVED, "eventId": meta["eventId"], "version": version, "plan": plan, "problems": [], "warnings": warnings}


def report(state: dict) -> dict:
    """Terminal shape for INVALID / INFEASIBLE (mirrors the ASL Pass state)."""
    return {
        "status": state["status"],
        "eventId": state.get("meta", {}).get("eventId"),
        "problems": state.get("problems", []),
        "warnings": state.get("warnings", []),
    }


class VersionConflict(Exception):
    def __init__(self, latest: int):
        super().__init__(f"plan version conflict, latest is v{latest}")
        self.latest = latest


# ---------------------------------------------------------------- plan shape
def build_plan(event: Event, assignments: dict[str, str], candidates: list[dict], best_seed: int | None) -> dict:
    tables = {t.id: t for t in event.tables}
    guests = {g.id: g for g in event.guests}
    previous = event.previous or {}

    by_table: dict[str, list[str]] = {t.id: [] for t in event.tables}
    for gid, tid in assignments.items():
        by_table[tid].append(gid)

    moved = [
        {"guestId": gid, "from": previous[gid], "to": tid}
        for gid, tid in sorted(assignments.items())
        if gid in previous and previous[gid] != tid
    ]
    newly = sorted(gid for gid in assignments if previous and gid not in previous)
    removed = sorted(gid for gid in previous if gid not in assignments)

    cold = sorted(
        gid
        for gid, tid in assignments.items()
        if guests[gid].needs_warmth and (tables[tid].warmth < WARM_TARGET or tables[tid].zone == DRAUGHT_ZONE)
    )
    plan_warnings: list[dict] = []
    if cold:
        plan_warnings.append(
            warning(
                "WARMTH_SHORTFALL",
                f"Not enough warm seats: {len(cold)} guest(s) who need warmth are at cooler tables. "
                "Highest-priority guests got the warm seats first.",
                guest_ids=cold,
            ).to_dict()
        )

    breakdown = score_breakdown(event, assignments, event.previous)
    return {
        "eventId": event.event_id,
        "mode": event.mode,
        "assignments": dict(sorted(assignments.items())),
        "tables": [
            {
                "tableId": t.id,
                "guestIds": sorted(by_table[t.id]),
                "occupied": len(by_table[t.id]),
                "capacity": t.capacity,
                "warmth": t.warmth,
                "accessible": t.accessible,
                "zone": t.zone,
            }
            for t in event.tables
        ],
        "moved": moved,
        "newlySeated": newly,
        "removed": removed,
        "stats": {
            "cost": breakdown["total"],
            "breakdown": {k: v for k, v in breakdown.items() if k != "total"},
            "seated": len(assignments),
            "seats": event.total_seats,
            "churn": len(moved),
            "tries": len(candidates),
            "bestSeed": best_seed,
            "iterations": sum(c.get("iterations", 0) for c in candidates),
        },
        "_warnings": plan_warnings,
    }
