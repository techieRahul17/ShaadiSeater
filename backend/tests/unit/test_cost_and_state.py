import random

import pytest

from builders import gst, pty, req, tbl
from seating.cost import DEFAULT_WEIGHTS as W
from seating.cost import WARM_TARGET, balance_penalty, score_breakdown, warmth_penalty
from seating.models import Guest, Table
from seating.state import Context, SeatingState
from seating.validation import parse_request


def event_of(r):
    event, errors, _ = parse_request(r)
    assert errors == [], errors
    return event


# ------------------------------------------------------------------ cost terms
def test_warmth_penalty_only_for_guests_who_need_it():
    cold = Table("T", 10, warmth=2, accessible=False)
    assert warmth_penalty(Guest("A", "A", None), cold) == 0
    assert warmth_penalty(Guest("A", "A", None, elderly=True), cold) == W.warmth * (WARM_TARGET - 2)


def test_warm_table_has_no_penalty():
    warm = Table("T", 10, warmth=WARM_TARGET, accessible=False)
    assert warmth_penalty(Guest("A", "A", None, elderly=True), warm) == 0


def test_both_flags_and_draught_increase_penalty():
    door = Table("T", 10, warmth=WARM_TARGET, accessible=False, zone="door")
    one = warmth_penalty(Guest("A", "A", None, elderly=True), door)
    both = warmth_penalty(Guest("A", "A", None, elderly=True, warmth_priority=True), door)
    assert one == W.draught and both == W.draught * W.both_flags_multiplier


def test_balance_penalty_is_distance_from_even_fill():
    assert balance_penalty(5, 10, 0.5) == 0
    assert balance_penalty(8, 10, 0.5) == 3 * W.balance


def test_breakdown_counts_split_and_churn():
    event = event_of(req([tbl("T1", 4), tbl("T2", 4)], [gst("A", "P"), gst("B", "P")], [pty("P", keep_together=False)]))
    together = score_breakdown(event, {"A": "T1", "B": "T1"})
    apart = score_breakdown(event, {"A": "T1", "B": "T2"}, previous={"A": "T1", "B": "T1"})
    assert together["split"] == 0 and together["churn"] == 0
    assert apart["split"] == W.split and apart["churn"] == W.churn


# ------------------------------------------------------------------ incremental state
def _random_event(seed: int):
    rng = random.Random(seed)
    tables = [tbl(f"T{i}", rng.choice([4, 6, 8]), rng.randint(0, 10), rng.random() < 0.3, rng.choice(["door", "hall"])) for i in range(6)]
    parties = [pty("P1", keep_together=False), pty("P2", keep_together=True), pty("P3", keep_together=False)]
    guests = []
    for i in range(24):
        party = rng.choice([None, "P1", "P2", "P3"]) if i > 2 else "P2"
        guests.append(gst(f"G{i:02d}", party, elderly=rng.random() < 0.3, warmthPriority=rng.random() < 0.1))
    prev = {g["id"]: rng.choice(tables)["id"] for g in guests if rng.random() < 0.5}
    return event_of(req(tables, guests, parties, mode="incremental", previousAssignments=prev))


@pytest.mark.parametrize("seed", range(5))
def test_incremental_cost_always_matches_from_scratch(seed):
    """The search's running total must equal an independent recomputation after any sequence of edits."""
    event = _random_event(seed)
    ctx = Context(event)
    st = SeatingState(ctx)
    rng = random.Random(seed)
    for u in range(len(ctx.units)):
        st.place(u, rng.randrange(ctx.n_tables))  # capacity ignored on purpose: cost must still agree
    for _ in range(300):
        u = rng.randrange(len(ctx.units))
        st.move(u, rng.randrange(ctx.n_tables))
        expected = score_breakdown(event, st.assignments(), event.previous)
        assert st.total() == pytest.approx(expected["total"], abs=1e-3)  # breakdown is rounded to 4 dp
        assert st.churn * W.churn == pytest.approx(expected["churn"], abs=1e-6)


def test_delta_place_predicts_cost_change():
    event = _random_event(11)
    ctx = Context(event)
    st = SeatingState(ctx)
    for u in range(len(ctx.units)):
        for t in range(ctx.n_tables):
            before = st.total()
            predicted = st.delta_place(u, t)
            st.place(u, t)
            assert st.total() - before == pytest.approx(predicted, abs=1e-9)
            st.remove(u)
        st.place(u, u % ctx.n_tables)


def test_fits_enforces_capacity_accessibility_and_keep_apart():
    event = event_of(
        req(
            [tbl("T1", 2), tbl("T2", 2, accessible=True)],
            [gst("A", keepApart=["B"]), gst("B"), gst("C", wheelchair=True), gst("D"), gst("E")],
        )
    )
    ctx = Context(event)
    st = SeatingState(ctx)
    u = {ctx.units[i].guest_ids[0]: i for i in range(len(ctx.units))}
    st.place(u["A"], 0)
    assert not st.fits(u["B"], 0), "keep-apart"
    assert st.fits(u["B"], 1)
    assert not st.fits(u["C"], 0), "wheelchair needs accessible"
    st.place(u["D"], 0)
    assert not st.fits(u["E"], 0), "capacity"
    assert st.fits(u["E"], 0, freed=1), "fits once a seat is freed by a swap"
    assert st.fits(u["B"], 0, freed=1, ignore={"A"}), "swap partner is ignored for keep-apart"


def test_snapshot_restore_round_trip():
    event = _random_event(3)
    ctx = Context(event)
    st = SeatingState(ctx)
    for u in range(len(ctx.units)):
        st.place(u, u % ctx.n_tables)
    snap, cost = st.snapshot(), st.total()
    for u in range(len(ctx.units)):
        st.move(u, (u + 1) % ctx.n_tables)
    st.restore(snap)
    assert st.snapshot() == snap and st.total() == pytest.approx(cost)


def test_from_assignments_rebuilds_state():
    event = _random_event(4)
    ctx = Context(event)
    st = SeatingState(ctx)
    for u in range(len(ctx.units)):
        st.place(u, u % ctx.n_tables)
    again = SeatingState.from_assignments(ctx, st.assignments())
    assert again.snapshot() == st.snapshot()


def test_late_rsvp_left_cold_costs_a_flat_extra():
    cold = Table("T", 10, warmth=5, accessible=False)
    gran = Guest("A", "A", None, elderly=True)
    assert warmth_penalty(gran, cold, newcomer=True) == warmth_penalty(gran, cold) + W.newcomer_cold
    warm = Table("W", 10, warmth=9, accessible=False)
    assert warmth_penalty(gran, warm, newcomer=True) == 0  # no extra when she's warm


def test_breakdown_applies_newcomer_extra_only_in_resolve():
    event = event_of(req([tbl("T1", 4, warmth=3)], [gst("OLD"), gst("NEW", elderly=True)]))
    full = score_breakdown(event, {"OLD": "T1", "NEW": "T1"})
    resolve = score_breakdown(event, {"OLD": "T1", "NEW": "T1"}, previous={"OLD": "T1"})
    assert resolve["warmth"] - full["warmth"] == W.newcomer_cold
