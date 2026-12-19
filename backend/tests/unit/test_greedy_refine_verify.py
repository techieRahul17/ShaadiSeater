import pytest

from builders import gst, pty, req, tbl
from seating.greedy import greedy_seed
from seating.pipeline import run_pipeline
from seating.refine import refine
from seating.state import Context, SeatingState
from seating.validation import parse_request
from seating.verify import verify_plan


def ctx_of(r):
    event, errors, _ = parse_request(r)
    assert errors == [], errors
    return Context(event)


def codes(problems):
    return sorted(p.code for p in problems)


# ------------------------------------------------------------------ greedy
def test_greedy_gives_valid_plan_on_seed_data(wedding):
    ctx = ctx_of(wedding)
    st = greedy_seed(ctx)
    assert st.unplaced() == []
    assert verify_plan(ctx.event, st.assignments()) == []


def test_warm_seats_go_to_highest_priority_first():
    # One warm seat pair, three guests who want it: the guest with both flags wins it.
    r = req(
        [tbl("WARM", 1, warmth=10), tbl("COLD", 5, warmth=1)],
        [gst("E1", elderly=True), gst("BOTH", elderly=True, warmthPriority=True), gst("X")],
    )
    st = greedy_seed(ctx_of(r))
    assert st.assignments()["BOTH"] == "WARM"


def test_non_needy_guests_leave_warm_and_accessible_seats_free():
    r = req([tbl("WARM", 4, warmth=10, accessible=True), tbl("PLAIN", 4, warmth=3)], [gst("A")])
    assert greedy_seed(ctx_of(r)).assignments() == {"A": "PLAIN"}


def test_elderly_wheelchair_user_prefers_table_that_is_both():
    r = req(
        [tbl("ACC_COLD", 4, warmth=1, accessible=True), tbl("ACC_WARM", 4, warmth=9, accessible=True), tbl("WARM", 4, warmth=10)],
        [gst("NANI", elderly=True, wheelchair=True)],
    )
    assert greedy_seed(ctx_of(r)).assignments()["NANI"] == "ACC_WARM"


def test_keep_together_family_and_keep_apart_respected():
    r = req(
        [tbl("T1", 4), tbl("T2", 4)],
        [gst("A", "P1", keepApart=["C"]), gst("B", "P1"), gst("C"), gst("D")],
        [pty("P1")],
    )
    a = greedy_seed(ctx_of(r)).assignments()
    assert a["A"] == a["B"] and a["A"] != a["C"]


def test_eject_and_repair_makes_room_for_a_family():
    # Balance spreads singles 2+2, leaving no 3-seat gap; repair must move singles to fit the family.
    r = req(
        [tbl("T1", 4), tbl("T2", 4)],
        [gst("S1"), gst("S2"), gst("S3"), gst("S4"), gst("F1", "P"), gst("F2", "P"), gst("F3", "P")],
        [pty("P")],
        options={"tries": 1, "iterations": 0},
    )
    ctx = ctx_of(r)
    st = SeatingState(ctx)
    singles = [u.index for u in ctx.units if u.size == 1]
    for i, u in enumerate(singles):
        st.place(u, i % 2)
    from seating.greedy import _eject_and_place

    fam = next(u.index for u in ctx.units if u.size == 3)
    assert _eject_and_place(st, fam)
    assert st.unplaced() == []
    assert verify_plan(ctx.event, st.assignments()) == []


def test_greedy_reports_unplaceable_units_instead_of_breaking_rules():
    r = req(
        [tbl("T1", 4), tbl("T2", 4)],
        [gst(f"A{i}", "PA") for i in range(3)] + [gst(f"B{i}", "PB") for i in range(3)] + [gst(f"C{i}", "PC") for i in range(2)],
        [pty("PA"), pty("PB"), pty("PC")],
    )
    st = greedy_seed(ctx_of(r))
    assert len(st.unplaced()) == 1
    placed = {g: t for g, t in st.assignments().items()}
    assert len(placed) == 6


def test_greedy_keeps_previous_seats_in_incremental_mode():
    r = req(
        [tbl("T1", 4), tbl("T2", 4)],
        [gst("A"), gst("B"), gst("NEW")],
        mode="incremental",
        previousAssignments={"A": "T2", "B": "T2"},
    )
    a = greedy_seed(ctx_of(r)).assignments()
    assert a["A"] == "T2" and a["B"] == "T2" and "NEW" in a


def test_locked_guest_stays_put():
    r = req([tbl("T1", 4, warmth=0), tbl("T2", 4, warmth=10)], [gst("A", elderly=True, locked=True, tableId="T1")])
    assert greedy_seed(ctx_of(r)).assignments() == {"A": "T1"}


# ------------------------------------------------------------------ refine
def test_refine_never_worsens_and_keeps_every_rule(wedding):
    ctx = ctx_of(wedding)
    st = greedy_seed(ctx)
    seed_cost = st.total()
    res = refine(st, seed=1, iterations=4000, time_budget_ms=10_000)
    assert res.cost <= seed_cost + 1e-9
    assert verify_plan(ctx.event, st.assignments()) == []


def test_refine_is_deterministic(wedding):
    ctx = ctx_of(wedding)
    plans = []
    for _ in range(2):
        st = greedy_seed(ctx)
        refine(st, seed=99, iterations=2000, time_budget_ms=10_000)
        plans.append(st.assignments())
    assert plans[0] == plans[1]


def test_refine_returns_valid_best_so_far_when_time_runs_out(wedding):
    ctx = ctx_of(wedding)
    st = greedy_seed(ctx)
    res = refine(st, seed=1, iterations=10_000_000, time_budget_ms=1)
    assert res.timed_out
    assert verify_plan(ctx.event, st.assignments()) == []


def test_refine_respects_max_churn():
    tables = [tbl("COLD", 6, warmth=0), tbl("WARM", 6, warmth=10)]
    guests = [gst(f"E{i}", elderly=True) for i in range(5)]
    prev = {g["id"]: "COLD" for g in guests}  # everyone cold: moving all would help, but churn is capped
    r = req(tables, guests, mode="incremental", previousAssignments=prev, options={"maxChurn": 2})
    ctx = ctx_of(r)
    st = greedy_seed(ctx)
    refine(st, seed=1, iterations=3000, time_budget_ms=10_000, max_churn=2)
    assert st.churn <= 2


def test_refine_never_moves_locked_guests():
    r = req([tbl("T1", 4, warmth=0), tbl("T2", 4, warmth=10)], [gst("A", elderly=True, locked=True, tableId="T1"), gst("B")])
    ctx = ctx_of(r)
    st = greedy_seed(ctx)
    refine(st, seed=3, iterations=2000, time_budget_ms=10_000)
    assert st.assignments()["A"] == "T1"


def test_refine_with_nothing_to_move_is_a_no_op():
    ctx = ctx_of(req([tbl("T1", 4)], [gst("A")]))
    st = greedy_seed(ctx)
    res = refine(st, seed=1, iterations=100, time_budget_ms=1000)
    assert res.iterations == 0 and st.assignments() == {"A": "T1"}


# ------------------------------------------------------------------ verify
@pytest.fixture
def small_event():
    r = req(
        [tbl("T1", 2), tbl("ACC", 2, accessible=True)],
        [
            gst("A", "FAM"),
            gst("B", "FAM"),
            gst("W", wheelchair=True),
            gst("U1", keepApart=["U2"]),
            gst("U2"),
            gst("L", locked=True, tableId="ACC"),
        ],
        [pty("FAM")],
    )
    event, errors, _ = parse_request(r)
    assert errors == []
    return event


def test_verify_accepts_valid_plan(small_event):
    # capacity is deliberately too small to seat all; check a valid partial view via a bigger table set instead
    ok = {"A": "T1", "B": "T1", "W": "ACC", "L": "ACC"}
    problems = verify_plan(small_event, ok)
    assert codes(problems) == ["UNSEATED"]  # U1/U2 missing, nothing else wrong


def test_verify_catches_every_hard_rule(small_event):
    bad = {"A": "T1", "B": "ACC", "W": "T1", "U1": "T1", "U2": "T1", "L": "T1", "GHOST": "T1", "X": "NOWHERE"}
    got = codes(verify_plan(small_event, bad))
    for code in ("FAMILY_SPLIT", "NOT_ACCESSIBLE", "KEEP_APART_BROKEN", "TABLE_OVER_CAPACITY", "LOCK_BROKEN", "UNKNOWN_GUEST_SEATED"):
        assert code in got, code


def test_eviction_plan_trims_unneeded_evictees():
    from seating.greedy import _eviction_plan

    # WARM is full with singles 1,1,1 and a soft pair; a family of 3 needs 3 seats -> evict exactly 3, not 4+.
    r = req(
        [tbl("WARM", 5, warmth=10), tbl("COLD", 10, warmth=1)],
        [gst("S1"), gst("S2"), gst("S3"), gst("P1", "PAIR"), gst("P2", "PAIR"), gst("F1", "FAM"), gst("F2", "FAM"), gst("F3", "FAM")],
        [pty("PAIR"), pty("FAM")],
    )
    ctx = ctx_of(r)
    st = SeatingState(ctx)
    idx = {ctx.units[i].guest_ids[0]: i for i in range(len(ctx.units))}
    for g in ("S1", "S2", "S3", "P1"):
        st.place(idx[g], 0)
    evict = _eviction_plan(st, idx["F1"], 0)
    assert sum(ctx.units[e].size for e in evict) == 3


def test_late_grandmother_gets_a_warm_seat_with_bounded_moves():
    # Warm table full of guests who don't need warmth; a late elderly guest arrives.
    tables = [tbl("WARM", 4, warmth=10), tbl("COLD", 6, warmth=2)]
    seated = [gst(f"S{i}") for i in range(4)]
    prev = {g["id"]: "WARM" for g in seated}
    r = req(tables, seated + [gst("NANI", elderly=True)], mode="incremental", previousAssignments=prev, options={"maxChurn": 3})
    ctx = ctx_of(r)
    st = greedy_seed(ctx)
    a = st.assignments()
    assert a["NANI"] == "WARM"
    assert st.churn == 1  # exactly one guest swapped out
    assert verify_plan(ctx.event, a) == []


def test_warm_repair_respects_max_churn():
    tables = [tbl("WARM", 4, warmth=10), tbl("COLD", 6, warmth=2)]
    seated = [gst(f"S{i}") for i in range(4)]
    prev = {g["id"]: "WARM" for g in seated}
    r = req(tables, seated + [gst("NANI", elderly=True)], mode="incremental", previousAssignments=prev, options={"maxChurn": 0})
    st = greedy_seed(ctx_of(r))
    assert st.churn == 0 and st.assignments()["NANI"] == "COLD"


def test_a_warm_seat_asked_for_later_is_worth_a_few_moves():
    tables = [tbl("COLD", 4, warmth=1), tbl("WARM", 4, warmth=9)]
    guests = [gst(g) for g in "ABCDEFGH"]
    seats = {g["id"]: "COLD" if i < 4 else "WARM" for i, g in enumerate(guests)}
    guests[0]["warmthPriority"] = True
    again = req(tables, guests, mode="incremental", previousAssignments=seats)
    assert run_pipeline(again)["plan"]["moved"] == []  # on its own, one need isn't worth two moves
    plan = run_pipeline({**again, "seekWarmth": ["A"]})["plan"]
    assert plan["assignments"]["A"] == "WARM" and plan["stats"]["churn"] == 2
