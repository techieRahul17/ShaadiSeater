from builders import gst, pty, req, tbl
from seating.feasibility import check_feasibility
from seating.validation import parse_request


def feas(r):
    event, errors, _ = parse_request(r)
    assert errors == [], errors
    return check_feasibility(event)


def codes(problems):
    return sorted(p.code for p in problems)


def test_feasible_request_has_no_problems():
    assert feas(req([tbl("T1", 4)], [gst("A"), gst("B")])) == []


def test_empty_request_is_feasible():
    assert feas(req([], [])) == []


def test_more_guests_than_seats_says_how_many_over():
    problems = feas(req([tbl("T1", 2)], [gst("A"), gst("B"), gst("C"), gst("D", rsvp="no")]))
    assert codes(problems) == ["OVER_CAPACITY"]
    assert "3 guests" in problems[0].message and "1 over" in problems[0].message


def test_guests_but_no_tables():
    assert codes(feas(req([], [gst("A")]))) == ["OVER_CAPACITY"]


def test_not_enough_accessible_seats_names_the_shortfall():
    problems = feas(req([tbl("T1", 1, accessible=True), tbl("T2", 10)], [gst("A", wheelchair=True), gst("B", wheelchair=True)]))
    assert codes(problems) == ["NOT_ENOUGH_ACCESSIBLE"]
    assert "short by 1" in problems[0].message
    assert problems[0].guest_ids == ["A", "B"]


def test_wheelchair_family_counts_whole_family_against_accessible_seats():
    r = req(
        [tbl("T1", 2, accessible=True), tbl("T2", 10)],
        [gst("A", "P1", wheelchair=True), gst("B", "P1"), gst("C", "P1")],
        [pty("P1")],
    )
    assert "NOT_ENOUGH_ACCESSIBLE" in codes(feas(r))


def test_family_bigger_than_largest_table_suggests_split():
    r = req([tbl("T1", 3), tbl("T2", 3)], [gst(x, "P1") for x in "ABCD"], [pty("P1")])
    problems = feas(r)
    assert codes(problems) == ["PARTY_TOO_LARGE"]
    assert "split" in problems[0].message.lower()


def test_soft_family_bigger_than_table_is_fine():
    r = req([tbl("T1", 3), tbl("T2", 3)], [gst(x, "P1") for x in "ABCD"], [pty("P1", keep_together=False)])
    assert feas(r) == []


def test_wheelchair_family_bigger_than_largest_accessible_table():
    r = req(
        [tbl("T1", 2, accessible=True), tbl("T2", 2, accessible=True), tbl("T3", 10)],
        [gst("A", "P1", wheelchair=True), gst("B", "P1"), gst("C", "P1")],
        [pty("P1")],
    )
    assert codes(feas(r)) == ["PARTY_TOO_LARGE_FOR_ACCESSIBLE"]


def test_keep_together_family_hiding_a_keep_apart_pair_is_a_contradiction():
    r = req([tbl("T1", 10)], [gst("A", "P1", keepApart=["B"]), gst("B", "P1")], [pty("P1")])
    problems = feas(r)
    assert codes(problems) == ["KEEP_APART_IN_FAMILY"]
    assert problems[0].guest_ids == ["A", "B"]


def test_locks_over_capacity_not_accessible_and_keep_apart():
    r = req(
        [tbl("T1", 1), tbl("T2", 5)],
        [
            gst("A", locked=True, tableId="T1"),
            gst("B", locked=True, tableId="T1", wheelchair=True),
            gst("C", locked=True, tableId="T2", keepApart=["D"]),
            gst("D", locked=True, tableId="T2"),
        ],
    )
    got = codes(feas(r))
    for expected in ("LOCKED_OVER_CAPACITY", "LOCKED_NOT_ACCESSIBLE", "LOCKED_KEEP_APART"):
        assert expected in got
    assert "NOT_ENOUGH_ACCESSIBLE" in got


def test_family_locked_to_two_tables():
    r = req(
        [tbl("T1", 5), tbl("T2", 5)],
        [gst("A", "P1", locked=True, tableId="T1"), gst("B", "P1", locked=True, tableId="T2")],
        [pty("P1")],
    )
    assert codes(feas(r)) == ["LOCK_SPLITS_FAMILY"]


def test_seed_wedding_is_feasible(wedding):
    assert feas(wedding) == []


def test_impossible_demo_reports_every_reason(impossible):
    got = codes(feas(impossible))
    assert got == ["KEEP_APART_IN_FAMILY", "OVER_CAPACITY"]
