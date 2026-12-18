"""Run the whole workflow in-process: same steps, same order as the state machine.

Used by the local dev server, the CLI and the integration tests.
"""

from __future__ import annotations

from typing import Any

from . import steps
from .validation import PreviousLoader


def run_pipeline(
    raw: Any,
    previous_loader: PreviousLoader | None = None,
    saver: steps.Saver | None = None,
) -> dict:
    state = steps.validate(raw, previous_loader)
    if not state["ok"]:
        return steps.report(state)
    state = steps.feasibility(state)
    if not state["ok"]:
        return steps.report(state)
    state = steps.seed(state)
    if not state["ok"]:
        return steps.report(state)
    state["candidates"] = [
        steps.refine_try({"request": state["request"], "seedAssignments": state["seedAssignments"], "seed": t["seed"]})
        for t in state["tries"]
    ]
    return steps.finalize(state, saver)
