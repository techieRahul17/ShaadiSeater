import pytest

from builders import gst, pty, req, tbl
from seating.models import MODE_FULL, MODE_INCREMENTAL
from seating.validation import MAX_GUESTS, event_to_request, parse_request


def codes(problems):
    return sorted(p.code for p in problems)


def test_valid_request_parses():
    event, errors, warnings = parse_request(req([tbl("T1", 4)], [gst("A"), gst("B")]))
    assert errors == [] and warnings == []
    assert event.event_id == "test-event"
    assert [g.id for g in event.guests] == ["A", "B"]
    assert event.total_seats == 4


def test_body_must_be_object():
    event, errors, _ = parse_request(["not", "a", "dict"])
    assert event is None and codes(errors) == ["INVALID_REQUEST"]


def test_event_id_required():
    r = req([tbl("T1")], [gst("A")])
    del r["eventId"]
    _, errors, _ = parse_request(r)
    assert "INVALID_REQUEST" in codes(errors)


def test_duplicate_guest_id_rejected():
    _, errors, _ = parse_request(req([tbl("T1")], [gst("A"), gst("A")]))
    assert codes(errors) == ["DUPLICATE_GUEST"]


def test_duplicate_guest_name_within_party_rejected():
    r = req([tbl("T1")], [gst("A", "P1", name="Ravi"), gst("B", "P1", name="ravi")], [pty("P1")])
    _, errors, _ = parse_request(r)
    assert codes(errors) == ["DUPLICATE_GUEST"]
    assert errors[0].guest_ids == ["A", "B"]


def test_same_name_in_different_parties_is_fine():
    r = req([tbl("T1")], [gst("A", "P1", name="Ravi"), gst("B", "P2", name="Ravi")], [pty("P1"), pty("P2")])
    _, errors, _ = parse_request(r)
    assert errors == []


def test_guest_in_two_parties_via_members_rejected():
    r = req([tbl("T1")], [gst("A")], [pty("P1", members=["A"]), pty("P2", members=["A"])])
    _, errors, _ = parse_request(r)
    assert "GUEST_IN_TWO_PARTIES" in codes(errors)


def test_guest_in_two_parties_via_party_id_mismatch_rejected():
    r = req([tbl("T1")], [gst("A", "P2")], [pty("P1", members=["A"]), pty("P2")])
    _, errors, _ = parse_request(r)
    assert codes(errors) == ["GUEST_IN_TWO_PARTIES"]


def test_party_members_list_assigns_party():
    event, errors, _ = parse_request(req([tbl("T1")], [gst("A")], [pty("P1", members=["A"])]))
    assert errors == [] and event.guests[0].party_id == "P1"


def test_party_member_that_does_not_exist_rejected():
    _, errors, _ = parse_request(req([tbl("T1")], [gst("A")], [pty("P1", members=["A", "GHOST"])]))
    assert codes(errors) == ["UNKNOWN_GUEST_REF"]


def test_unknown_party_rejected():
    _, errors, _ = parse_request(req([tbl("T1")], [gst("A", "NOPE")]))
    assert codes(errors) == ["UNKNOWN_PARTY"]


def test_duplicate_table_and_party_rejected():
    _, errors, _ = parse_request(req([tbl("T1"), tbl("T1")], [gst("A")], [pty("P1"), pty("P1")]))
    assert codes(errors) == ["DUPLICATE_PARTY", "DUPLICATE_TABLE"]


def test_invalid_table_fields_rejected():
    bad = [
        {"id": "T1", "capacity": -1},
        {"id": "T2", "capacity": 4, "warmth": 11},
        {"id": "T3", "capacity": "four"},
        {"id": "", "capacity": 4},
        {"id": "T5", "capacity": True},
    ]
    _, errors, _ = parse_request(req(bad, []))
    assert codes(errors) == ["INVALID_TABLE"] * 5


def test_keep_apart_listed_one_way_becomes_mutual():
    event, errors, _ = parse_request(req([tbl("T1")], [gst("A", keepApart=["B"]), gst("B")]))
    assert errors == []
    by_id = {g.id: g for g in event.guests}
    assert by_id["A"].keep_apart == {"B"} and by_id["B"].keep_apart == {"A"}


def test_keep_apart_unknown_ref_and_self_rejected():
    _, errors, _ = parse_request(req([tbl("T1")], [gst("A", keepApart=["A", "ZZZ"])]))
    assert codes(errors) == ["SELF_KEEP_APART", "UNKNOWN_GUEST_REF"]


def test_keep_apart_with_declined_guest_is_dropped():
    event, errors, _ = parse_request(req([tbl("T1")], [gst("A", keepApart=["B"]), gst("B", rsvp="no")]))
    assert errors == []
    assert event.guests[0].keep_apart == frozenset()
    assert [g.id for g in event.declined] == ["B"]


def test_missing_rsvp_is_tentative_and_flagged():
    g = gst("A")
    del g["rsvp"]
    event, errors, warnings = parse_request(req([tbl("T1")], [g]))
    assert errors == []
    assert event.guests[0].tentative
    assert codes(warnings) == ["TENTATIVE_GUESTS"]


def test_invalid_rsvp_rejected():
    _, errors, _ = parse_request(req([tbl("T1")], [gst("A", rsvp="maybe")]))
    assert codes(errors) == ["INVALID_GUEST"]


def test_unnamed_plus_one_is_a_placeholder_without_constraints():
    r = req([tbl("T1")], [gst("A", "P1", name="Host"), gst("B", "P1", name="", keepApart=["A"])], [pty("P1", name="Rao family")])
    event, errors, warnings = parse_request(r)
    assert errors == []
    plus_one = {g.id: g for g in event.guests}["B"]
    assert plus_one.placeholder and plus_one.name == "Guest of Rao family"
    assert plus_one.keep_apart == frozenset()
    assert "PLACEHOLDER_CONSTRAINT_IGNORED" in codes(warnings)


def test_lock_requires_existing_table():
    _, errors, _ = parse_request(req([tbl("T1")], [gst("A", locked=True), gst("B", tableId="NOPE")]))
    assert codes(errors) == ["LOCK_WITHOUT_TABLE", "UNKNOWN_TABLE"]


def test_options_are_clamped_and_type_checked():
    event, errors, _ = parse_request(req([tbl("T1")], [gst("A")], options={"tries": 99, "iterations": -5}))
    assert errors == []
    assert event.options.tries == 8 and event.options.iterations == 0
    _, errors, _ = parse_request(req([tbl("T1")], [gst("A")], options={"tries": "four"}))
    assert codes(errors) == ["INVALID_OPTION"]


def test_too_many_guests_rejected_up_front():
    guests = [gst(f"G{i}") for i in range(MAX_GUESTS + 1)]
    _, errors, _ = parse_request(req([tbl("T1")], guests))
    assert codes(errors) == ["TOO_LARGE"]


def test_empty_request_is_valid():
    event, errors, _ = parse_request(req([], []))
    assert errors == [] and event.guests == () and event.tables == ()


def test_incremental_without_previous_falls_back_to_full():
    event, errors, warnings = parse_request(req([tbl("T1")], [gst("A")], mode="incremental"))
    assert errors == [] and event.mode == MODE_FULL and event.previous is None
    assert "NO_PREVIOUS_PLAN" in codes(warnings)


def test_incremental_uses_explicit_previous_assignments():
    r = req([tbl("T1"), tbl("T2")], [gst("A"), gst("B")], mode="incremental", previousAssignments={"A": "T2", "B": "GONE"})
    event, errors, _ = parse_request(r)
    assert errors == [] and event.mode == MODE_INCREMENTAL
    assert event.previous == {"A": "T2"}  # references to deleted tables are dropped


def test_incremental_uses_guest_table_ids():
    r = req([tbl("T1")], [gst("A", tableId="T1"), gst("B")], mode="incremental")
    event, _, _ = parse_request(r)
    assert event.previous == {"A": "T1"}


def test_incremental_calls_previous_loader():
    calls = []

    def loader(event_id, version):
        calls.append((event_id, version))
        return {"A": "T1"}

    r = req([tbl("T1")], [gst("A")], mode="incremental", baseVersion=3)
    event, _, _ = parse_request(r, previous_loader=loader)
    assert calls == [("test-event", 3)] and event.previous == {"A": "T1"}


def test_event_to_request_round_trips():
    r = req(
        [tbl("T1", 4, 8, True, "fireplace")],
        [gst("A", "P1", elderly=True, keepApart=["C"]), gst("B", "P1", name=""), gst("C"), gst("D", rsvp="no")],
        [pty("P1")],
    )
    event, _, _ = parse_request(r)
    again, errors, _ = parse_request(event_to_request(event))
    assert errors == []
    assert again == event


@pytest.mark.parametrize("members", [5, "A", [["A"]], {"A": 1}])
def test_malformed_party_members_are_reported_not_raised(members):
    _, errors, _ = parse_request(req([tbl("T1")], [gst("A")], [pty("P1", members=members)]))
    assert codes(errors) == ["INVALID_PARTY"]


@pytest.mark.parametrize("field", ["partyId", "tableId"])
def test_non_string_guest_references_are_reported_not_raised(field):
    _, errors, _ = parse_request(req([tbl("T1")], [{"id": "A", "name": "A", field: ["X"]}]))
    assert codes(errors) == ["INVALID_GUEST"]


def test_ids_are_trimmed_in_references_too():
    r = req([tbl(" T1 ")], [gst("A", " P1 ", tableId=" T1 "), gst("B")], [pty(" P1 ", members=["A", " B "])])
    event, errors, _ = parse_request(r)
    assert errors == []
    assert [(g.party_id, g.table_id) for g in event.guests] == [("P1", "T1"), ("P1", None)]


@pytest.mark.parametrize("value", [float("nan"), float("inf"), 10**400, True, "3"])
def test_unusable_table_coordinates_are_dropped(value):
    event, errors, _ = parse_request(req([{**tbl("T1"), "x": value, "y": 2}], [gst("A")]))
    assert errors == []
    assert event.tables[0].x is None and event.tables[0].y == 2.0
