import json

import jsonschema
import pytest

from builders import gst, req, tbl
from common.http import MAX_BODY_BYTES
from common.plans_repo import InMemoryPlanRepository
from common.replies import ReplyError, repair_request
from seating.pipeline import run_pipeline


class Wedding:
    """A saved event that guests can reply to."""

    def __init__(self, request):
        self.repo = InMemoryPlanRepository()
        self.id = request["eventId"]
        assert self.solve(request)["status"] == "SOLVED"

    def solve(self, request):
        return run_pipeline(request, previous_loader=self.repo.load_assignments, saver=self.repo.save)

    def reply(self, **replies):
        return self.solve(repair_request(self.latest, replies))

    @property
    def latest(self):
        return self.repo.latest(self.id)

    def guest(self, gid):
        return next(g for g in self.latest["request"]["guests"] if g["id"] == gid)


@pytest.fixture
def small():
    return Wedding(
        req(
            [tbl("T1", 3), tbl("T2", 3)],
            [gst("A", rsvp="pending"), gst("B", keepApart=["C"]), gst("C"), gst("D", rsvp="pending"), gst("E")],
        )
    )


def test_a_cancellation_frees_one_seat_and_moves_nobody(wedding, schemas):
    w = Wedding(wedding)
    before = w.latest["plan"]["assignments"]
    request = repair_request(w.latest, {"G0001": "no"})
    jsonschema.validate(request, schemas["solve-request"])
    out = w.solve(request)
    assert out["status"] == "SOLVED" and out["version"] == 2
    assert out["plan"]["removed"] == ["G0001"] and out["plan"]["moved"] == []
    assert out["plan"]["assignments"] == {g: t for g, t in before.items() if g != "G0001"}


def test_a_yes_confirms_the_held_seat(small):
    seat = small.latest["plan"]["assignments"]["A"]
    out = small.reply(A="yes")
    assert out["plan"]["assignments"]["A"] == seat and out["plan"]["moved"] == []
    assert small.guest("A")["rsvp"] == "yes" and small.guest("A")["replied"] is True
    assert small.guest("D")["replied"] is False


def test_a_guest_can_change_their_mind_without_losing_anything(small):
    small.reply(B="no")
    gone = small.guest("B")
    assert gone["name"] and gone["keepApart"] == ["C"]
    back = repair_request(small.latest, {"B": "yes"})
    assert back["options"]["iterations"] > 0 and back["options"]["maxChurn"] > 0, "the last reply's quick settings don't stick"
    out = small.solve(back)
    assert out["plan"]["newlySeated"] == ["B"]
    seats = out["plan"]["assignments"]
    assert seats["B"] != seats["C"], "the keep-apart rule came back with the guest"


def test_the_rule_survives_when_only_the_other_side_listed_it(small):
    small.reply(C="no")
    assert small.guest("B")["keepApart"] == ["C"]
    seats = small.reply(C="yes")["plan"]["assignments"]
    assert seats["B"] != seats["C"]


def test_a_yes_to_a_full_hall_is_refused_and_not_saved():
    w = Wedding(req([tbl("T1", 1)], [gst("A"), gst("B", rsvp="no")]))
    out = w.reply(B="yes")
    assert out["status"] == "INFEASIBLE" and w.latest["version"] == 1


def test_the_second_of_two_replies_at_once_conflicts_then_succeeds(small):
    first = repair_request(small.latest, {"A": "no"})
    second = repair_request(small.latest, {"D": "no"})
    assert small.solve(first)["status"] == "SOLVED"
    assert small.solve(second)["status"] == "CONFLICT"
    out = small.reply(D="no")
    assert out["status"] == "SOLVED" and not {"A", "D"} & set(out["plan"]["assignments"])


def test_the_same_answer_twice_changes_nothing(small):
    small.reply(A="yes")
    assert repair_request(small.latest, {"A": "yes"}) is None


def test_everyone_cancelling_leaves_an_empty_room(small):
    out = small.reply(A="no", B="no", C="no", D="no", E="no")
    assert out["status"] == "SOLVED" and out["plan"]["assignments"] == {}


@pytest.mark.parametrize("replies", [None, {}, [], "yes", {"A": "maybe"}, {"A": None}, {"A": ["yes"]}, {"NOBODY": "yes"}, {f"G{i}": "yes" for i in range(51)}])
def test_bad_replies_are_refused(small, replies):
    with pytest.raises(ReplyError):
        repair_request(small.latest, replies)


def test_the_largest_event_can_still_be_replied_to():
    tables = [tbl(f"T{i:03d}", 10) for i in range(210)]
    guests = [gst(f"G{i:04d}", name=f"Guest Number {i:04d}") for i in range(2000)]
    request = {**req(tables, guests), "options": {"tries": 1, "iterations": 0}}
    w = Wedding(request)
    size = len(json.dumps(repair_request(w.latest, {"G0001": "no"}), separators=(",", ":")).encode())
    assert size < MAX_BODY_BYTES


def test_meals_are_saved_and_move_nobody(small, schemas):
    request = repair_request(small.latest, {"A": "yes", "D": "no"}, {"A": "jain", "D": "veg"})
    jsonschema.validate(request, schemas["solve-request"])
    assert small.solve(request)["plan"]["moved"] == []
    assert small.guest("A")["meal"] == "jain" and small.guest("D")["meal"] is None, "nobody cooks for someone who isn't coming"
    small.solve(repair_request(small.latest, {}, {"A": "veg"}))
    assert small.guest("A")["meal"] == "veg" and small.guest("A")["rsvp"] == "yes"
    assert repair_request(small.latest, {}, {"A": "veg"}) is None


@pytest.mark.parametrize("meals", [{"A": "fish"}, {"A": None}, {"A": ["veg"]}, {"Z": "veg"}, ["veg"], {}])
def test_unusable_meals_are_refused(small, meals):
    with pytest.raises(ReplyError):
        repair_request(small.latest, {}, meals)


def test_an_unknown_meal_in_the_list_is_refused():
    out = run_pipeline(req([tbl("T1", 2)], [gst("A", meal="fish")]))
    assert out["status"] == "INVALID" and "meal" in out["problems"][0]["message"]
