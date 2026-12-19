import pytest
from test_progress import entered, exited, solved_history

from common import pricing
from common.plans_repo import written_bytes
from common.progress import from_history as progress_of


def items(cost):
    return {i["service"]: i for i in cost["items"]}


def test_cost_of_a_finished_run_adds_up():
    cost = pricing.from_history(solved_history(), written_bytes=12_500)
    by = items(cost)
    assert cost["usd"] == pytest.approx(sum(i["usd"] for i in cost["items"]), abs=1e-8)
    # Five workflow states and a Choice appear in this history, plus one state per search.
    assert by["step-functions"]["quantity"] == 10
    assert by["step-functions"]["usd"] == pytest.approx(10 * 0.0000285)
    assert by["dynamodb"]["quantity"] == 13
    # 2.3 s at one poll every 0.7 s, plus starting the solve and reading the latest version.
    assert by["api-gateway"]["quantity"] == 6
    searches = 4 * 1.448 * 1769 / 1024
    others = 0.12 + 0.079 + 0.25 + 0.3
    assert by["lambda"]["gbSeconds"] == pytest.approx(searches + others + 6 * 0.1 * 0.25, abs=1e-3)
    assert by["lambda"]["quantity"] == 8 + 6


def test_a_task_that_never_finished_counts_until_the_end():
    events = [entered("ValidateInput", 0), {"type": "ExecutionFailed", "timestamp": exited("x", 2000)["timestamp"]}]
    cost = items(pricing.from_history(events, 0))
    assert cost["lambda"]["gbSeconds"] == pytest.approx(2.0 + 5 * 0.1 * 0.25)
    assert cost["dynamodb"]["usd"] == 0


def test_no_history_costs_only_the_requests():
    assert items(pricing.from_history([], 0))["step-functions"]["quantity"] == 0


def test_local_estimate_counts_the_same_states_as_the_state_machine():
    solved = progress_of(solved_history())
    # ValidateInput, IsValid, CheckFeasibility, IsFeasible, GreedySeed, SeedPlaced, ParallelRefine, 4 x RefineTry, VerifyAndSave
    assert items(pricing.from_progress(solved, 1))["step-functions"]["quantity"] == 12
    refused = {**solved, "steps": [{"id": "validate", "state": "done", "ms": 5}, {"id": "feasibility", "state": "stopped", "ms": 5}], "searches": {"total": 0, "done": 0}}
    # ValidateInput, IsValid, CheckFeasibility, IsFeasible, ReportProblems
    assert items(pricing.from_progress(refused, 0))["step-functions"]["quantity"] == 5


def test_only_a_saved_plan_is_written():
    result = {"status": "SOLVED", "plan": {"assignments": {"A": "T1"}}}
    assert written_bytes(result, {"guests": []}) > 0
    assert written_bytes(result, {"dryRun": True}) == 0
    assert written_bytes({"status": "INFEASIBLE"}, {}) == 0
