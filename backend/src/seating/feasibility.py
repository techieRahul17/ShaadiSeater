"""Feasibility: is this request possible at all?

Fast, necessary checks run before any seating. Each problem names the
shortfall so the planner knows exactly what to change. Passing these checks
doesn't *guarantee* a plan (packing families into tables is NP-hard), so the
greedy seeder can still report COULD_NOT_PLACE, but it catches every case in
the plan's edge-case table.
"""

from __future__ import annotations

from collections import defaultdict

from .models import Event, Problem, error
from .units import Unit, build_units


def check_feasibility(event: Event, units: list[Unit] | None = None) -> list[Problem]:
    units = units if units is not None else build_units(event)
    problems: list[Problem] = []
    guests = {g.id: g for g in event.guests}
    tables = {t.id: t for t in event.tables}
    n_guests = len(event.guests)
    seats = event.total_seats

    if n_guests > seats:
        problems.append(
            error(
                "OVER_CAPACITY",
                f"{n_guests} guests are attending but there are only {seats} seats: {n_guests - seats} over. "
                "Add tables or seats; nobody is dropped silently.",
            )
        )

    max_cap = max((t.capacity for t in event.tables), default=0)
    accessible = [t for t in event.tables if t.accessible]
    accessible_seats = sum(t.capacity for t in accessible)
    max_accessible_cap = max((t.capacity for t in accessible), default=0)

    wheelchair_units = [u for u in units if u.wheelchair]
    wheelchair_guests = [gid for gid, g in guests.items() if g.wheelchair]
    needed = sum(u.size for u in wheelchair_units)
    if needed > accessible_seats:
        problems.append(
            error(
                "NOT_ENOUGH_ACCESSIBLE",
                f"{len(wheelchair_guests)} wheelchair user(s) need {needed} seat(s) at accessible tables "
                f"(including families that sit with them) but only {accessible_seats} accessible seat(s) exist: "
                f"short by {needed - accessible_seats}.",
                guest_ids=wheelchair_guests,
            )
        )

    for u in units:
        if not u.keep_together:
            continue
        if u.size > max_cap:
            problems.append(
                error(
                    "PARTY_TOO_LARGE",
                    f"Family {u.party_id} has {u.size} guests but the largest table seats {max_cap}. "
                    "Untick keep-together or split the party into two.",
                    party_ids=[u.party_id or ""],
                )
            )
        elif u.wheelchair and u.size > max_accessible_cap:
            problems.append(
                error(
                    "PARTY_TOO_LARGE_FOR_ACCESSIBLE",
                    f"Family {u.party_id} ({u.size} guests) includes a wheelchair user but the largest accessible "
                    f"table seats {max_accessible_cap}. Split the party or make a larger table accessible.",
                    party_ids=[u.party_id or ""],
                )
            )
        members = set(u.guest_ids)
        clash = sorted({gid for gid in u.guest_ids if guests[gid].keep_apart & members})
        if clash:
            problems.append(
                error(
                    "KEEP_APART_IN_FAMILY",
                    f"Family {u.party_id} must sit together but contains guests marked keep-apart "
                    f"({', '.join(clash)}). Remove one of the two rules.",
                    guest_ids=clash,
                    party_ids=[u.party_id or ""],
                )
            )
        if len(u.locked_tables) > 1:
            problems.append(
                error(
                    "LOCK_SPLITS_FAMILY",
                    f"Family {u.party_id} must sit together but members are locked to different tables "
                    f"({', '.join(u.locked_tables)}).",
                    party_ids=[u.party_id or ""],
                    table_ids=list(u.locked_tables),
                )
            )

    problems.extend(_check_locks(event, units, guests, tables))
    return problems


def _check_locks(event: Event, units: list[Unit], guests: dict, tables: dict) -> list[Problem]:
    problems: list[Problem] = []
    locked_load: dict[str, int] = defaultdict(int)
    locked_at: dict[str, list[str]] = defaultdict(list)
    for u in units:
        if len(u.locked_tables) != 1:
            continue
        tid = u.locked_tables[0]
        locked_load[tid] += u.size
        locked_at[tid].extend(u.guest_ids)
        if u.wheelchair and not tables[tid].accessible:
            problems.append(
                error(
                    "LOCKED_NOT_ACCESSIBLE",
                    f"A wheelchair user is locked to table {tid}, which is not accessible.",
                    guest_ids=[g for g in u.guest_ids if guests[g].wheelchair],
                    table_ids=[tid],
                )
            )
    for tid, load in sorted(locked_load.items()):
        if load > tables[tid].capacity:
            problems.append(
                error(
                    "LOCKED_OVER_CAPACITY",
                    f"{load} guests are locked to table {tid}, which seats {tables[tid].capacity}.",
                    table_ids=[tid],
                )
            )
        ids = set(locked_at[tid])
        clash = sorted(gid for gid in ids if guests[gid].keep_apart & ids)
        if clash:
            problems.append(
                error(
                    "LOCKED_KEEP_APART",
                    f"Guests marked keep-apart are both locked to table {tid} ({', '.join(clash)}).",
                    guest_ids=clash,
                    table_ids=[tid],
                )
            )
    return problems
