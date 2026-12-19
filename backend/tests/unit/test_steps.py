import json

import pytest

from builders import gst, pty, req, tbl
from common.http import MAX_BODY_BYTES, parse_json_body, respond
from common.plans_repo import InMemoryPlanRepository
from seating import steps
from seating.packing import unpack
from seating.pipeline import run_pipeline
from seating.steps import VersionConflict


def codes(items):
    return sorted(p["code"] for p in items)


def small():
    return req(
        [tbl("T1", 4, warmth=9), tbl("T2", 4, warmth=2, zone="door")],
        [gst("A", "P1", elderly=True), gst("B", "P1"), gst("C"), gst("D", keepApart=["C"])],
        [pty("P1")],
    )


# ------------------------------------------------------------------ step by step
def test_validate_invalid_request_reports_and_stops():
    state = steps.validate({"eventId": "e", "tables": [], "guests": [{"id": "A"}, {"id": "A"}]})
    assert state["ok"] is False and state["status"] == "INVALID"
    assert codes(state["problems"]) == ["DUPLICATE_GUEST"]
    out = steps.report(state)
    assert out == {"status": "INVALID", "eventId": "e", "problems": state["problems"], "warnings": []}


def test_state_passes_through_steps_as_plain_json():
    state = steps.validate(small())
    for step in (steps.feasibility, steps.seed):
        state = step(json.loads(json.dumps(state)))  # Step Functions serialises between states
        assert state["ok"], state
    assert len(state["tries"]) == 2
    cand = steps.refine_try({"request": state["request"], "seedAssignments": state["seedAssignments"], "seed": 7})
    assert set(cand) >= {"seed", "assignments", "cost", "iterations", "elapsedMs"}


def test_feasibility_step_marks_infeasible():
    state = steps.feasibility(steps.validate(req([tbl("T1", 1)], [gst("A"), gst("B")])))
    assert state["ok"] is False and state["status"] == "INFEASIBLE"
    assert codes(state["problems"]) == ["OVER_CAPACITY"]


def test_seed_step_reports_could_not_place():
    r = req(
        [tbl("T1", 4), tbl("T2", 4)],
        [gst(f"A{i}", "PA") for i in range(3)] + [gst(f"B{i}", "PB") for i in range(3)] + [gst(f"C{i}", "PC") for i in range(2)],
        [pty("PA"), pty("PB"), pty("PC")],
    )
    state = steps.seed(steps.feasibility(steps.validate(r)))
    assert state["ok"] is False and codes(state["problems"]) == ["COULD_NOT_PLACE"]
    assert state["problems"][0]["guestIds"]


def _ready_state():
    state = steps.seed(steps.feasibility(steps.validate(small())))
    state["candidates"] = [
        steps.refine_try({"request": state["request"], "seedAssignments": state["seedAssignments"], "seed": s}) for s in (1, 2)
    ]
    return state


def test_finalize_picks_cheapest_valid_candidate():
    state = _ready_state()
    out = steps.finalize(state)
    assert out["status"] == "SOLVED" and out["version"] == 1
    best = min(c["cost"] for c in state["candidates"])
    assert out["plan"]["stats"]["cost"] == pytest.approx(best, abs=1e-3)


def test_finalize_drops_candidates_that_break_rules():
    state = _ready_state()
    broken = {**state["candidates"][0], "cost": -1000, "seed": 999, "assignments": {g: "T1" for g in "ABCD"}}
    state["candidates"].append(broken)
    out = steps.finalize(state)
    assert out["status"] == "SOLVED"
    assert out["plan"]["stats"]["bestSeed"] != 999
    assert "CANDIDATES_REJECTED" in codes(out["warnings"])


def test_finalize_falls_back_to_seed_when_no_candidates():
    state = _ready_state()
    state["candidates"] = []
    out = steps.finalize(state)
    assert out["status"] == "SOLVED" and out["plan"]["assignments"] == unpack(state["seedAssignments"])


def test_finalize_reports_version_conflict():
    def saver(*_):
        raise VersionConflict(latest=5)

    out = steps.finalize(_ready_state(), saver=saver)
    assert out["status"] == "CONFLICT" and codes(out["problems"]) == ["STALE_PLAN"]
    assert "v5" in out["problems"][0]["message"]


def test_finalize_saves_and_returns_new_version():
    repo = InMemoryPlanRepository()
    out = steps.finalize(_ready_state(), saver=repo.save)
    assert out["version"] == 1 and repo.latest("test-event")["plan"]["assignments"] == out["plan"]["assignments"]


def test_dry_run_returns_a_plan_but_saves_nothing():
    repo = InMemoryPlanRepository()
    out = run_pipeline({**small(), "dryRun": True}, saver=repo.save)
    assert out["status"] == "SOLVED" and out["plan"]["assignments"]
    assert repo.latest("test-event") is None


def test_dry_run_must_be_a_boolean():
    out = run_pipeline({**small(), "dryRun": "yes"})
    assert out["status"] == "INVALID" and "dryRun" in out["problems"][0]["message"]


# ------------------------------------------------------------------ whole pipeline, small inputs
def test_pipeline_flags_cold_guests_but_never_fails():
    r = req([tbl("WARM", 1, warmth=10), tbl("COLD", 4, warmth=1)], [gst("E1", elderly=True), gst("E2", elderly=True)])
    out = run_pipeline(r)
    assert out["status"] == "SOLVED"
    warn = next(w for w in out["warnings"] if w["code"] == "WARMTH_SHORTFALL")
    assert len(warn["guestIds"]) == 1


def test_pipeline_empty_input_returns_empty_valid_plan():
    out = run_pipeline(req([], []))
    assert out["status"] == "SOLVED"
    assert out["plan"]["assignments"] == {} and out["plan"]["tables"] == []


def test_pipeline_tiny_input():
    out = run_pipeline(req([tbl("T1", 1)], [gst("A")]))
    assert out["status"] == "SOLVED" and out["plan"]["assignments"] == {"A": "T1"}


def test_pipeline_rejects_garbage():
    assert run_pipeline(None)["status"] == "INVALID"
    assert run_pipeline({"eventId": "e", "tables": "nope", "guests": []})["status"] == "INVALID"


def test_two_planners_solving_from_same_version_second_is_rejected():
    repo = InMemoryPlanRepository()
    first = run_pipeline(small(), saver=repo.save)
    second = run_pipeline(small(), saver=repo.save)
    assert first["status"] == "SOLVED" and first["version"] == 1
    assert second["status"] == "CONFLICT"


# ------------------------------------------------------------------ http helpers
def test_parse_json_body_cases():
    assert parse_json_body({"body": '{"a": 1}'}) == ({"a": 1}, None)
    _, err = parse_json_body({})
    assert err["statusCode"] == 400
    _, err = parse_json_body({"body": "{nope"})
    assert err["statusCode"] == 400 and "INVALID_JSON" in err["body"]
    _, err = parse_json_body({"body": "x" * (MAX_BODY_BYTES + 1)})
    assert err["statusCode"] == 413


def test_parse_json_body_base64():
    import base64

    body = base64.b64encode(b'{"ok": true}').decode()
    assert parse_json_body({"body": body, "isBase64Encoded": True}) == ({"ok": True}, None)


def test_respond_has_cors(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGIN", "https://example.amplifyapp.com")
    r = respond(200, {"x": 1})
    assert r["headers"]["Access-Control-Allow-Origin"] == "https://example.amplifyapp.com"
    assert json.loads(r["body"]) == {"x": 1}


# ------------------------------------------------------------------ in-memory repo
def test_memory_repo_versions_and_conflicts():
    repo = InMemoryPlanRepository()
    assert repo.latest("e") is None and repo.load_assignments("e", 0) is None
    assert repo.save("e", 0, {"assignments": {"A": "T1"}}, {"r": 1}) == 1
    assert repo.save("e", 1, {"assignments": {"A": "T2"}}, {"r": 2}) == 2
    assert repo.latest("e")["version"] == 2
    assert repo.load_assignments("e", 1) == {"A": "T1"}
    assert repo.load_assignments("e", 0) == {"A": "T2"}  # 0 = latest
    with pytest.raises(VersionConflict) as exc:
        repo.save("e", 1, {"assignments": {}}, {})
    assert exc.value.latest == 2
