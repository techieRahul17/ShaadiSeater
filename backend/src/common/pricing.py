"""What one solve costs on AWS, estimated from what the run actually used.

Returned as ``cost`` by GET /plan/{jobId} once a job has finished.

Prices are the first paid tier in ap-south-1 (Mumbai), from the AWS Price List API, published
10 December 2026. The free tier is ignored, and so are logs, tracing, storage and site hosting.

A Lambda's time is taken from its Step Functions state, which also includes the short hand-over
between states, so the estimate leans slightly high.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from typing import Any

PER_TRANSITION = 0.0000285
PER_LAMBDA_REQUEST = 0.0000002
PER_GB_SECOND = 0.0000133334  # arm64
PER_WRITE_UNIT = 0.00000071  # one per KB written
PER_API_REQUEST = 0.0000035

# Must match infra/template.yaml; a test compares them.
DEFAULT_MEMORY_MB = 1024
REFINE_MEMORY_MB = 1769
API_MEMORY_MB = 256

TASK_MEMORY_MB = {
    "ValidateInput": DEFAULT_MEMORY_MB,
    "CheckFeasibility": DEFAULT_MEMORY_MB,
    "GreedySeed": DEFAULT_MEMORY_MB,
    "RefineTry": REFINE_MEMORY_MB,
    "VerifyAndSave": DEFAULT_MEMORY_MB,
}
STEP_MEMORY_MB = {"refine": REFINE_MEMORY_MB}

# The page asks for the job about this often, and each answer is a short Lambda run.
POLL_SECONDS = 0.7
API_CALL_SECONDS = 0.1


def estimate(transitions: int, invocations: int, gb_seconds: float, seconds: float, written_bytes: int) -> dict[str, Any]:
    """``seconds`` is how long the run took, which decides how often the page polled."""
    calls = 2 + math.ceil(seconds / POLL_SECONDS)  # read the latest version, start the solve, then poll
    invocations += calls
    gb_seconds += calls * API_CALL_SECONDS * API_MEMORY_MB / 1024
    units = math.ceil(written_bytes / 1024)
    items = [
        {"service": "step-functions", "quantity": transitions, "usd": transitions * PER_TRANSITION},
        {
            "service": "lambda",
            "quantity": invocations,
            "gbSeconds": round(gb_seconds, 3),
            "usd": invocations * PER_LAMBDA_REQUEST + gb_seconds * PER_GB_SECOND,
        },
        {"service": "api-gateway", "quantity": calls, "usd": calls * PER_API_REQUEST},
        {"service": "dynamodb", "quantity": units, "usd": units * PER_WRITE_UNIT},
    ]
    for item in items:
        item["usd"] = round(item["usd"], 9)
    return {"usd": round(sum(i["usd"] for i in items), 9), "region": "ap-south-1", "items": items}


def _seconds(ts: Any) -> float:
    return ts.timestamp() if hasattr(ts, "timestamp") else float(ts)


def from_history(events: Iterable[dict], written_bytes: int) -> dict[str, Any]:
    """Estimate from the Step Functions ``GetExecutionHistory`` events of a finished run."""
    events = list(events)
    times = [_seconds(e.get("timestamp", 0)) for e in events]
    end = max(times, default=0.0)
    transitions = invocations = 0
    busy = dict.fromkeys(TASK_MEMORY_MB, 0.0)
    open_tasks = dict.fromkeys(TASK_MEMORY_MB, 0)
    for e, at in zip(events, times, strict=True):
        kind = e.get("type", "")
        if kind.endswith("StateEntered"):
            transitions += 1
            name = (e.get("stateEnteredEventDetails") or {}).get("name", "")
            if name in busy:
                # Searches overlap, so add up all the ends and take away all the starts.
                busy[name] -= at
                open_tasks[name] += 1
                invocations += 1
        elif kind.endswith("StateExited"):
            name = (e.get("stateExitedEventDetails") or {}).get("name", "")
            if open_tasks.get(name):
                busy[name] += at
                open_tasks[name] -= 1
    for name, n in open_tasks.items():  # failed tasks never "exit"
        busy[name] += n * end
    gb_seconds = sum(s * TASK_MEMORY_MB[name] / 1024 for name, s in busy.items())
    return estimate(transitions, invocations, gb_seconds, end - min(times, default=0.0), written_bytes)


def from_progress(progress: dict, written_bytes: int) -> dict[str, Any]:
    """The same estimate for a run on the local server: what it would cost with these timings on AWS."""
    searches = progress["searches"]["done"]
    transitions = invocations = 0
    gb_seconds = seconds = 0.0
    for step in progress["steps"]:
        if step["state"] in ("waiting", "skipped"):
            continue
        took = step.get("ms", 0) / 1000
        seconds += took
        gb_seconds += took * STEP_MEMORY_MB.get(step["id"], DEFAULT_MEMORY_MB) / 1024
        # The first three steps are each followed by a Choice. The search is a Map around one task per try.
        transitions += {"refine": 1 + searches, "verify": 1}.get(step["id"], 2)
        invocations += searches if step["id"] == "refine" else 1
        if step["state"] in ("stopped", "failed"):
            transitions += 1  # ReportProblems or SolverError
    return estimate(transitions, invocations, gb_seconds, seconds, written_bytes)
