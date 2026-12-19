"""How far a solve has got: which workflow step is running and how long each took.

Returned as ``progress`` by GET /plan/{jobId}, so the page can show the workflow live.
Two sources build the same shape:

* ``from_history`` reads a Step Functions execution history (the deployed API).
* ``LocalProgress`` follows the in-process pipeline (the local dev server).

Shape::

    {
      "source": "step-functions" | "local",
      "steps": [{"id": "validate", "state": "done", "ms": 112}, ...],
      "searches": {"total": 4, "done": 2}
    }

A step's ``state`` is one of waiting, running, done, stopped (it found a problem,
so the workflow ended there), skipped or failed.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Iterable
from typing import Any

STEP_IDS = ("validate", "feasibility", "seed", "refine", "verify")

# State names in infra/statemachine/solve.asl.json.
STATE_TO_STEP = {
    "ValidateInput": "validate",
    "CheckFeasibility": "feasibility",
    "GreedySeed": "seed",
    "ParallelRefine": "refine",
    "VerifyAndSave": "verify",
}


class _Builder:
    def __init__(self, source: str) -> None:
        self.source = source
        self.state = {s: "waiting" for s in STEP_IDS}
        self.started: dict[str, float] = {}
        self.ms: dict[str, int] = {}
        self.total = 0
        self.done = 0
        self.last: str | None = None

    def enter(self, step: str, at: float) -> None:
        self.state[step] = "running"
        self.started[step] = at
        self.last = step

    def exit(self, step: str, at: float) -> None:
        self.state[step] = "done"
        if step in self.started:
            self.ms[step] = max(0, round((at - self.started[step]) * 1000))

    def end(self, kind: str) -> None:
        """The workflow ended early: ``stopped`` after a problem, ``failed`` after an error."""
        if self.last:
            self.state[self.last] = kind
        for s in STEP_IDS:
            if self.state[s] == "waiting":
                self.state[s] = "skipped"

    def build(self) -> dict[str, Any]:
        steps = []
        for s in STEP_IDS:
            step: dict[str, Any] = {"id": s, "state": self.state[s]}
            if s in self.ms:
                step["ms"] = self.ms[s]
            steps.append(step)
        return {"source": self.source, "steps": steps, "searches": {"total": self.total, "done": self.done}}


def _seconds(ts: Any) -> float:
    return ts.timestamp() if hasattr(ts, "timestamp") else float(ts)


def from_history(events: Iterable[dict]) -> dict[str, Any]:
    """Build progress from Step Functions ``GetExecutionHistory`` events, oldest first."""
    b = _Builder("step-functions")
    for e in events:
        kind = e.get("type", "")
        at = _seconds(e.get("timestamp", 0))
        if kind.endswith("StateEntered"):
            name = (e.get("stateEnteredEventDetails") or {}).get("name", "")
            if name in STATE_TO_STEP:
                b.enter(STATE_TO_STEP[name], at)
            elif name == "ReportProblems":
                b.end("stopped")
            elif name == "SolverError":
                b.end("failed")
        elif kind.endswith("StateExited"):
            name = (e.get("stateExitedEventDetails") or {}).get("name", "")
            if name in STATE_TO_STEP and b.state[STATE_TO_STEP[name]] == "running":
                b.exit(STATE_TO_STEP[name], at)
        elif kind == "MapStateStarted":
            b.total = int((e.get("mapStateStartedEventDetails") or {}).get("length", 0))
        elif kind == "MapIterationSucceeded":
            b.done += 1
        elif kind in ("ExecutionFailed", "ExecutionTimedOut", "ExecutionAborted"):
            b.end("failed")
    return b.build()


class LocalProgress:
    """Thread-safe progress for the in-process pipeline. Pass ``on_step`` to ``run_pipeline``."""

    def __init__(self) -> None:
        self._b = _Builder("local")
        self._lock = threading.Lock()

    def on_step(self, event: str, step: str | None = None, count: int = 0) -> None:
        with self._lock:
            now = time.monotonic()
            if event == "start" and step:
                self._b.enter(step, now)
            elif event == "end" and step:
                self._b.exit(step, now)
            elif event == "searches":
                self._b.total = count
            elif event == "search-done":
                self._b.done += 1
            elif event in ("stopped", "failed"):
                self._b.end(event)

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return self._b.build()
