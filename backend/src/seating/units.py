"""Group guests into *units*: the things the solver actually moves.

A keep-together family is one unit (it always moves as a block); everyone
else is a unit of one. Moving units instead of guests makes the hard
keep-together rule impossible to break by construction.
"""

from __future__ import annotations

from dataclasses import dataclass

from .models import Event


@dataclass(frozen=True)
class Unit:
    index: int
    id: str
    guest_ids: tuple[str, ...]
    party_id: str | None
    keep_together: bool
    wheelchair: bool
    warm_need: int  # number of members needing warmth
    locked_tables: tuple[str, ...]  # distinct tables members are locked to

    @property
    def size(self) -> int:
        return len(self.guest_ids)

    @property
    def locked(self) -> bool:
        return bool(self.locked_tables)


def build_units(event: Event) -> list[Unit]:
    parties = {p.id: p for p in event.parties}
    by_party: dict[str, list] = {}
    singles: list = []
    for g in event.guests:
        if g.party_id and parties[g.party_id].keep_together:
            by_party.setdefault(g.party_id, []).append(g)
        else:
            singles.append(g)

    raw: list[tuple[str, list, str | None, bool]] = []
    for pid in sorted(by_party):
        raw.append((f"party:{pid}", by_party[pid], pid, True))
    for g in singles:
        raw.append((f"guest:{g.id}", [g], g.party_id, False))

    units: list[Unit] = []
    for i, (uid, members, pid, together) in enumerate(raw):
        members = sorted(members, key=lambda m: m.id)
        units.append(
            Unit(
                index=i,
                id=uid,
                guest_ids=tuple(m.id for m in members),
                party_id=pid,
                keep_together=together,
                wheelchair=any(m.wheelchair for m in members),
                warm_need=sum(1 for m in members if m.needs_warmth),
                locked_tables=tuple(sorted({m.table_id for m in members if m.locked and m.table_id})),
            )
        )
    return units
