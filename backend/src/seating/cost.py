"""The cost score. Lower is better.

    cost = warmth shortfall for guests who need warmth
         + draught penalty for those guests at door-zone tables
         + family splits (soft families spread over several tables)
         + empty-seat imbalance between tables
         + churn: previously seated guests who changed table (re-solve only)

In a re-solve, a late RSVP left cold costs a flat extra (``newcomer_cold``) so a
grandmother who RSVPs late still gets a warm seat, at the price of a few moves.
The same goes for a seated guest someone has just asked a warm seat for (``seek_warmth``).

``score_breakdown`` recomputes everything from scratch. The search uses the
incremental version in ``state.py``; tests assert the two always agree.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

from .models import DRAUGHT_ZONE, Event, Guest, Table

WARM_TARGET = 7


@dataclass(frozen=True)
class Weights:
    warmth: float = 10.0  # per warmth point below WARM_TARGET, per guest
    both_flags_multiplier: float = 1.5  # elderly AND warmth-priority
    draught: float = 15.0  # warm-needing guest at a door-zone table
    split: float = 20.0  # per extra table a soft family is spread over
    balance: float = 1.0  # per seat away from the even-fill target
    churn: float = 60.0  # per previously seated guest who moves
    newcomer_cold: float = 400.0  # re-solve only: flat, a late RSVP left cold is worth ~6 moves to fix


DEFAULT_WEIGHTS = Weights()


def warmth_penalty(guest: Guest, table: Table, w: Weights = DEFAULT_WEIGHTS, newcomer: bool = False) -> float:
    """``newcomer``: in a re-solve, a late RSVP, or a guest a warm seat was just asked for."""
    if not guest.needs_warmth:
        return 0.0
    mult = w.both_flags_multiplier if (guest.elderly and guest.warmth_priority) else 1.0
    pen = w.warmth * max(0, WARM_TARGET - table.warmth) * mult
    if table.zone == DRAUGHT_ZONE:
        pen += w.draught * mult
    if newcomer and pen > 0:
        pen += w.newcomer_cold
    return pen


def fill_ratio(event: Event) -> float:
    seats = event.total_seats
    return min(1.0, len(event.guests) / seats) if seats else 0.0


def balance_penalty(occupied: int, capacity: int, ratio: float, w: Weights = DEFAULT_WEIGHTS) -> float:
    return w.balance * abs(occupied - capacity * ratio)


def score_breakdown(
    event: Event,
    assignments: dict[str, str],
    previous: dict[str, str] | None = None,
    w: Weights = DEFAULT_WEIGHTS,
) -> dict[str, float]:
    tables = {t.id: t for t in event.tables}
    parties = {p.id: p for p in event.parties}
    ratio = fill_ratio(event)

    warmth = 0.0
    churn = 0.0
    occupied: dict[str, int] = defaultdict(int)
    party_tables: dict[str, set[str]] = defaultdict(set)
    for g in event.guests:
        tid = assignments.get(g.id)
        if tid is None:
            continue
        occupied[tid] += 1
        warmth += warmth_penalty(g, tables[tid], w, newcomer=bool(previous) and (g.id not in previous or g.id in event.seek_warmth))
        if previous and g.id in previous and previous[g.id] != tid:
            churn += w.churn
        if g.party_id and not parties[g.party_id].keep_together:
            party_tables[g.party_id].add(tid)

    split = sum(w.split * (len(ts) - 1) for ts in party_tables.values())
    balance = sum(balance_penalty(occupied[t.id], t.capacity, ratio, w) for t in event.tables)
    total = warmth + split + balance + churn
    return {
        "total": round(total, 4),
        "warmth": round(warmth, 4),
        "split": round(split, 4),
        "balance": round(balance, 4),
        "churn": round(churn, 4),
    }
