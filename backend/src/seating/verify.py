"""Independent re-check of every hard rule. A plan that fails is never shown.

Deliberately shares no code with the search, so a bug there can't hide here.
"""

from __future__ import annotations

from collections import defaultdict

from .models import Event, Problem, error


def verify_plan(event: Event, assignments: dict[str, str]) -> list[Problem]:
    tables = {t.id: t for t in event.tables}
    guests = {g.id: g for g in event.guests}
    parties = {p.id: p for p in event.parties}
    problems: list[Problem] = []

    unseated = sorted(gid for gid in guests if gid not in assignments)
    if unseated:
        problems.append(error("UNSEATED", f"{len(unseated)} attending guest(s) have no table", guest_ids=unseated))

    extra = sorted(gid for gid in assignments if gid not in guests)
    if extra:
        problems.append(error("UNKNOWN_GUEST_SEATED", f"{len(extra)} seated guest(s) are not attending", guest_ids=extra))

    at: dict[str, list[str]] = defaultdict(list)
    for gid, tid in assignments.items():
        if gid not in guests:
            continue
        if tid not in tables:
            problems.append(error("UNKNOWN_TABLE", f"Guest {gid} is seated at unknown table {tid}", guest_ids=[gid]))
            continue
        at[tid].append(gid)

    for tid, ids in sorted(at.items()):
        t = tables[tid]
        if len(ids) > t.capacity:
            problems.append(
                error("TABLE_OVER_CAPACITY", f"Table {tid} has {len(ids)} guests for {t.capacity} seats", table_ids=[tid])
            )
        if not t.accessible:
            wc = sorted(g for g in ids if guests[g].wheelchair)
            if wc:
                problems.append(
                    error("NOT_ACCESSIBLE", f"Wheelchair user(s) at non-accessible table {tid}", guest_ids=wc, table_ids=[tid])
                )
        here = set(ids)
        clash = sorted(g for g in ids if guests[g].keep_apart & here)
        if clash:
            problems.append(
                error("KEEP_APART_BROKEN", f"Keep-apart guests share table {tid}", guest_ids=clash, table_ids=[tid])
            )

    family_tables: dict[str, set[str]] = defaultdict(set)
    for gid, g in guests.items():
        if g.party_id and parties[g.party_id].keep_together and gid in assignments:
            family_tables[g.party_id].add(assignments[gid])
        if g.locked and gid in assignments and assignments[gid] != g.table_id:
            problems.append(error("LOCK_BROKEN", f"Locked guest {gid} was moved", guest_ids=[gid]))
    for pid, ts in sorted(family_tables.items()):
        if len(ts) > 1:
            problems.append(
                error("FAMILY_SPLIT", f"Keep-together family {pid} is split over {len(ts)} tables", party_ids=[pid])
            )
    return problems
