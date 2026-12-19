import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

from builders import gst, req, tbl
from common.progress import STEP_IDS, LocalProgress, from_history
from seating.pipeline import run_pipeline

SEED = Path(__file__).resolve().parents[3] / "data" / "seed"
T0 = datetime(2026, 12, 1, tzinfo=UTC)


def at(ms):
    return T0 + timedelta(milliseconds=ms)


def entered(name, ms, kind="TaskStateEntered"):
    return {"type": kind, "timestamp": at(ms), "stateEnteredEventDetails": {"name": name}}


def exited(name, ms, kind="TaskStateExited"):
    return {"type": kind, "timestamp": at(ms), "stateExitedEventDetails": {"name": name}}


def states(progress):
    return {s["id"]: s["state"] for s in progress["steps"]}


def solved_history(searches=4, finished=4, through="verify"):
    events = [
        {"type": "ExecutionStarted", "timestamp": at(0)},
        entered("ValidateInput", 0),
        exited("ValidateInput", 120),
        entered("IsValid", 120, "ChoiceStateEntered"),
        exited("IsValid", 121, "ChoiceStateExited"),
        entered("CheckFeasibility", 121),
        exited("CheckFeasibility", 200),
        entered("GreedySeed", 200),
        exited("GreedySeed", 450),
        entered("ParallelRefine", 450, "MapStateEntered"),
        {"type": "MapStateStarted", "timestamp": at(451), "mapStateStartedEventDetails": {"length": searches}},
    ]
    for i in range(searches):
        # Each search runs a RefineTry task inside the Map. It is not a step of its own.
        events.append(entered("RefineTry", 452 + i))
        if i < finished:
            events.append(exited("RefineTry", 1900 + i))
            events.append({"type": "MapIterationSucceeded", "timestamp": at(1900 + i)})
    if through == "verify":
        events += [
            exited("ParallelRefine", 2000, "MapStateExited"),
            entered("VerifyAndSave", 2000),
            exited("VerifyAndSave", 2300),
            {"type": "ExecutionSucceeded", "timestamp": at(2300)},
        ]
    return events


def test_history_of_a_finished_solve_times_every_step():
    p = from_history(solved_history())
    assert p["source"] == "step-functions"
    assert [s["id"] for s in p["steps"]] == list(STEP_IDS)
    assert set(states(p).values()) == {"done"}
    assert [s["ms"] for s in p["steps"]] == [120, 79, 250, 1550, 300]
    assert p["searches"] == {"total": 4, "done": 4}


def test_history_mid_search_counts_the_finished_searches():
    p = from_history(solved_history(searches=8, finished=3, through="refine"))
    assert states(p) == {"validate": "done", "feasibility": "done", "seed": "done", "refine": "running", "verify": "waiting"}
    assert "ms" not in p["steps"][3]
    assert p["searches"] == {"total": 8, "done": 3}


def test_history_of_an_impossible_list_stops_at_the_feasibility_check():
    events = [
        entered("ValidateInput", 0),
        exited("ValidateInput", 100),
        entered("CheckFeasibility", 100),
        exited("CheckFeasibility", 140),
        entered("IsFeasible", 140, "ChoiceStateEntered"),
        entered("ReportProblems", 141, "PassStateEntered"),
        exited("ReportProblems", 141, "PassStateExited"),
        {"type": "ExecutionSucceeded", "timestamp": at(141)},
    ]
    p = from_history(events)
    assert states(p) == {"validate": "done", "feasibility": "stopped", "seed": "skipped", "refine": "skipped", "verify": "skipped"}
    assert p["steps"][1]["ms"] == 40


def test_history_of_an_error_marks_the_step_that_failed():
    events = [entered("ValidateInput", 0), exited("ValidateInput", 50), entered("CheckFeasibility", 50), entered("SolverError", 90, "PassStateEntered")]
    assert states(from_history(events)) == {
        "validate": "done",
        "feasibility": "failed",
        "seed": "skipped",
        "refine": "skipped",
        "verify": "skipped",
    }


def test_empty_history_is_all_waiting():
    p = from_history([])
    assert set(states(p).values()) == {"waiting"}
    assert p["searches"] == {"total": 0, "done": 0}


def test_local_progress_follows_the_demo_wedding():
    wedding = json.loads((SEED / "wedding_400.json").read_text(encoding="utf-8"))
    progress = LocalProgress()
    result = run_pipeline(wedding, on_step=progress.on_step)
    p = progress.snapshot()
    assert result["status"] == "SOLVED"
    assert p["source"] == "local"
    assert set(states(p).values()) == {"done"}
    assert all(s["ms"] >= 0 for s in p["steps"])
    assert p["searches"]["total"] >= 1
    assert p["searches"]["done"] == p["searches"]["total"]


def test_local_progress_stops_where_the_impossible_list_is_refused():
    impossible = json.loads((SEED / "impossible.json").read_text(encoding="utf-8"))
    progress = LocalProgress()
    result = run_pipeline(impossible, on_step=progress.on_step)
    assert result["status"] == "INFEASIBLE"
    assert states(progress.snapshot()) == {
        "validate": "done",
        "feasibility": "stopped",
        "seed": "skipped",
        "refine": "skipped",
        "verify": "skipped",
    }


def test_local_progress_stops_at_validation_for_a_broken_list():
    progress = LocalProgress()
    run_pipeline(req([tbl("T1", 4)], [gst("A"), gst("A")]), on_step=progress.on_step)
    assert states(progress.snapshot())["validate"] == "stopped"


def test_pipeline_runs_unchanged_without_a_callback():
    assert run_pipeline(req([tbl("T1", 4)], [gst("A"), gst("B")]))["status"] == "SOLVED"
