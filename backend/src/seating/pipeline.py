"""Run the whole workflow in-process: same steps, same order as the state machine.

Used by the local dev server, the CLI and the integration tests.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from . import steps
from .validation import PreviousLoader

# on_step(event, step=None, count=0): "start"/"end" a step, "searches" (count),
# "search-done", or "stopped" when the workflow ends early with a list of problems.
OnStep = Callable[..., None]


def _quiet(event: str, step: str | None = None, count: int = 0) -> None:
    pass


def run_pipeline(
    raw: Any,
    previous_loader: PreviousLoader | None = None,
    saver: steps.Saver | None = None,
    on_step: OnStep | None = None,
) -> dict:
    tell = on_step or _quiet

    def stage(step: str, fn: Callable[[dict], dict], state: dict) -> dict:
        tell("start", step)
        out = fn(state)
        tell("end", step)
        return out

    state = stage("validate", lambda _: steps.validate(raw, previous_loader), {})
    if not state["ok"]:
        tell("stopped")
        return steps.report(state)
    state = stage("feasibility", steps.feasibility, state)
    if not state["ok"]:
        tell("stopped")
        return steps.report(state)
    state = stage("seed", steps.seed, state)
    if not state["ok"]:
        tell("stopped")
        return steps.report(state)

    tell("start", "refine")
    tell("searches", count=len(state["tries"]))
    candidates = []
    for t in state["tries"]:
        candidates.append(
            steps.refine_try({"request": state["request"], "seedAssignments": state["seedAssignments"], "seed": t["seed"]})
        )
        tell("search-done")
    state["candidates"] = candidates
    tell("end", "refine")

    return stage("verify", lambda s: steps.finalize(s, saver), state)
