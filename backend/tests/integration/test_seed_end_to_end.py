"""End-to-end on the shared 400-guest wedding: the demo-script claims, proven."""

import json
import time

import jsonschema
import pytest

from common.plans_repo import InMemoryPlanRepository
from seating import run_pipeline
from seating.validation import parse_request
from seating.verify import verify_plan


@pytest.fixture
def guests_by_id(wedding):
    return {g["id"]: g for g in wedding["guests"]}


@pytest.fixture
def tables_by_id(wedding):
    return {t["id"]: t for t in wedding["tables"]}


@pytest.fixture(scope="module")
def _solved_full(_wedding_cache):
    """Solved once with the real demo settings (4 tries x 60k iterations), shared by the module."""
    return run_pipeline(json.loads(json.dumps(_wedding_cache)))


@pytest.fixture
def solved(_solved_full):
    return json.loads(json.dumps(_solved_full))


def test_seed_files_match_the_request_contract(wedding, impossible, schemas):
    jsonschema.validate(wedding, schemas["solve-request"])
    jsonschema.validate(impossible, schemas["solve-request"])


def test_seed_dataset_shape(wedding):
    assert len(wedding["tables"]) == 40
    assert len(wedding["guests"]) == 400
    wheelchair = [g for g in wedding["guests"] if g.get("wheelchair")]
    assert len(wheelchair) == 2
    assert any("Dadaji" in g["name"] for g in wedding["guests"])
    assert any(g.get("keepApart") for g in wedding["guests"])


def test_400_guests_seated_in_seconds_with_a_valid_plan(_wedding_cache, schemas):
    wedding = json.loads(json.dumps(_wedding_cache))  # real demo settings
    started = time.perf_counter()
    result = run_pipeline(wedding)
    elapsed = time.perf_counter() - started
    assert result["status"] == "SOLVED", result
    assert elapsed < 10, f"took {elapsed:.1f}s"
    jsonschema.validate(result, schemas["job-result"])
    event, _, _ = parse_request(wedding)
    assert verify_plan(event, result["plan"]["assignments"]) == []
    assert result["plan"]["stats"]["seated"] == len(event.guests)


def test_signature_constraints_are_visibly_honoured(solved, guests_by_id, tables_by_id):
    a = solved["plan"]["assignments"]
    # Grandparents warm.
    for gid, g in guests_by_id.items():
        if g.get("rsvp") != "no" and (g.get("elderly") or g.get("warmthPriority")):
            t = tables_by_id[a[gid]]
            assert t["warmth"] >= 7 and t["zone"] != "door", (g["name"], t)
    # Wheelchairs reachable.
    for gid, g in guests_by_id.items():
        if g.get("wheelchair"):
            assert tables_by_id[a[gid]]["accessible"], g["name"]
    # Uncles apart (listed one way only in the data).
    ramesh = next(gid for gid, g in guests_by_id.items() if g["name"] == "Ramesh Chacha")
    suresh = next(gid for gid, g in guests_by_id.items() if g["name"] == "Suresh Mama")
    assert a[ramesh] != a[suresh]


def test_elderly_wheelchair_user_gets_accessible_and_warm(solved, guests_by_id, tables_by_id):
    nani = next(gid for gid, g in guests_by_id.items() if g["name"].startswith("Nani Saraswathi"))
    t = tables_by_id[solved["plan"]["assignments"][nani]]
    assert t["accessible"] and t["warmth"] >= 7


def test_decliners_are_not_seated_and_plus_ones_are(solved, guests_by_id):
    a = solved["plan"]["assignments"]
    for gid, g in guests_by_id.items():
        if g["rsvp"] == "no":
            assert gid not in a
        if g["name"] == "":
            assert gid in a  # held seat


def test_same_input_twice_gives_identical_plan(wedding):
    first = run_pipeline(json.loads(json.dumps(wedding)))
    second = run_pipeline(json.loads(json.dumps(wedding)))
    assert first["plan"]["assignments"] == second["plan"]["assignments"]


def _resolve(wedding, solved, **changes):
    return {**wedding, "mode": "incremental", "baseVersion": 1, "previousAssignments": solved["plan"]["assignments"], **changes}


def test_late_family_moves_only_a_handful(wedding, solved, late_family, schemas, tables_by_id):
    r = _resolve(
        wedding,
        solved,
        parties=wedding["parties"] + late_family["parties"],
        guests=wedding["guests"] + late_family["guests"],
    )
    out = run_pipeline(r)
    assert out["status"] == "SOLVED", out
    jsonschema.validate(out, schemas["job-result"])
    plan = out["plan"]
    late_ids = [g["id"] for g in late_family["guests"]]
    assert sorted(plan["newlySeated"]) == sorted(late_ids)
    assert len({plan["assignments"][g] for g in late_ids}) == 1, "late family sits together"
    assert plan["stats"]["churn"] <= wedding["options"]["maxChurn"]
    assert plan["stats"]["churn"] < 0.05 * plan["stats"]["seated"], "most of the room stays put"
    gran = tables_by_id[plan["assignments"]["G9001"]]
    assert gran["warmth"] >= 7, "the late grandmother still gets a warm seat"


def test_cancelled_family_moves_nobody(wedding, solved):
    r = _resolve(wedding, solved)
    for g in r["guests"]:
        if g["partyId"] == "P001":
            g["rsvp"] = "no"
    out = run_pipeline(r)
    assert out["status"] == "SOLVED"
    assert out["plan"]["stats"]["churn"] == 0
    assert sorted(out["plan"]["removed"]) == ["G0001", "G0002", "G0003", "G0004"]


def test_new_keep_apart_between_seated_guests_is_repaired(wedding, solved):
    a = solved["plan"]["assignments"]
    by_table: dict[str, list[str]] = {}
    for gid, tid in a.items():
        by_table.setdefault(tid, []).append(gid)
    # Two singles (not in keep-together families) at the same table fall out.
    soft = {p["id"] for p in wedding["parties"] if not p["keepTogether"]}
    singles = {g["id"] for g in wedding["guests"] if g["partyId"] in soft and g["name"]}  # named: +1s can't carry rules
    pair = next(sorted(s for s in ids if s in singles)[:2] for ids in by_table.values() if len([s for s in ids if s in singles]) >= 2)
    r = _resolve(wedding, solved)
    for g in r["guests"]:
        if g["id"] == pair[0]:
            g["keepApart"] = [pair[1]]
    out = run_pipeline(r)
    assert out["status"] == "SOLVED"
    assert out["plan"]["assignments"][pair[0]] != out["plan"]["assignments"][pair[1]]
    assert 1 <= out["plan"]["stats"]["churn"] <= 3


def test_impossible_request_is_refused_with_clear_reasons(impossible, schemas):
    out = run_pipeline(impossible)
    assert out["status"] == "INFEASIBLE"
    jsonschema.validate(out, schemas["job-result"])
    msgs = {p["code"]: p["message"] for p in out["problems"]}
    assert "16 over" in msgs["OVER_CAPACITY"]
    assert "keep-apart" in msgs["KEEP_APART_IN_FAMILY"]


def test_two_planners_racing_on_the_seed(wedding):
    repo = InMemoryPlanRepository()
    first = run_pipeline(wedding, saver=repo.save)
    second = run_pipeline(wedding, saver=repo.save)
    assert (first["status"], second["status"]) == ("SOLVED", "CONFLICT")


def test_resolve_loads_previous_plan_from_storage(wedding, late_family):
    repo = InMemoryPlanRepository()
    first = run_pipeline(wedding, saver=repo.save)
    r = {
        **wedding,
        "mode": "incremental",
        "baseVersion": first["version"],
        "parties": wedding["parties"] + late_family["parties"],
        "guests": wedding["guests"] + late_family["guests"],
    }
    out = run_pipeline(r, previous_loader=repo.load_assignments, saver=repo.save)
    assert out["status"] == "SOLVED" and out["version"] == 2
    assert out["plan"]["mode"] == "incremental" and out["plan"]["stats"]["churn"] <= 12
