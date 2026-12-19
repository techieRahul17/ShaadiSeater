"""Mutable seating state with an incrementally maintained cost.

``Context`` holds everything precomputed for one event (immutable).
``SeatingState`` is one assignment of units to tables; ``place``/``remove``
update the cost in O(unit size), which keeps local search fast enough for
400 guests inside a Lambda.
"""

from __future__ import annotations

from .cost import DEFAULT_WEIGHTS, Weights, fill_ratio, warmth_penalty
from .models import Event
from .units import Unit, build_units


class Context:
    def __init__(self, event: Event, weights: Weights = DEFAULT_WEIGHTS):
        self.event = event
        self.w = weights
        self.tables = list(event.tables)
        self.n_tables = len(self.tables)
        self.table_idx = {t.id: i for i, t in enumerate(self.tables)}
        self.capacity = [t.capacity for t in self.tables]
        self.accessible = [t.accessible for t in self.tables]
        self.warmth = [t.warmth for t in self.tables]
        self.ratio = fill_ratio(event)

        self.units: list[Unit] = build_units(event)
        self.guest = {g.id: g for g in event.guests}
        self.unit_of = {gid: u.index for u in self.units for gid in u.guest_ids}

        # A soft family is tracked per single-guest unit; keep-together families never split.
        self.unit_party: list[str | None] = [
            u.party_id if (u.party_id and not u.keep_together) else None for u in self.units
        ]

        prev = event.previous or {}
        self.prev_table: dict[str, int] = {
            gid: self.table_idx[tid] for gid, tid in prev.items() if gid in self.guest and tid in self.table_idx
        }

        self.unit_churn: list[list[int]] = []
        self.utc: list[list[float]] = []  # unit x table cost: warmth + draught + churn
        for u in self.units:
            churn_row, cost_row = [], []
            for ti, t in enumerate(self.tables):
                moved = sum(1 for gid in u.guest_ids if gid in self.prev_table and self.prev_table[gid] != ti)
                warm = sum(
                    warmth_penalty(
                        self.guest[gid],
                        t,
                        weights,
                        newcomer=bool(self.prev_table) and (gid not in self.prev_table or gid in event.seek_warmth),
                    )
                    for gid in u.guest_ids
                )
                churn_row.append(moved)
                cost_row.append(warm + moved * weights.churn)
            self.unit_churn.append(churn_row)
            self.utc.append(cost_row)

        members = [set(u.guest_ids) for u in self.units]
        self.unit_apart: list[frozenset[str]] = [
            frozenset(a for gid in u.guest_ids for a in self.guest[gid].keep_apart) - members[u.index] for u in self.units
        ]
        self.locked_table: list[int | None] = [
            self.table_idx[u.locked_tables[0]] if len(u.locked_tables) == 1 else None for u in self.units
        ]

    def balance(self, t: int, occupied: int) -> float:
        return self.w.balance * abs(occupied - self.capacity[t] * self.ratio)


class SeatingState:
    def __init__(self, ctx: Context):
        self.ctx = ctx
        self.where: list[int] = [-1] * len(ctx.units)
        self.occ: list[int] = [0] * ctx.n_tables
        self.members_at: list[set[str]] = [set() for _ in range(ctx.n_tables)]
        self.units_at: list[set[int]] = [set() for _ in range(ctx.n_tables)]
        self.party_count: dict[str, dict[int, int]] = {}
        self.c_guest = 0.0
        self.c_split = 0.0
        self.c_balance = sum(ctx.balance(t, 0) for t in range(ctx.n_tables))
        self.churn = 0

    # ---- queries -------------------------------------------------------
    def total(self) -> float:
        return self.c_guest + self.c_split + self.c_balance

    def fits(self, u: int, t: int, freed: int = 0, ignore: frozenset[str] | set[str] = frozenset()) -> bool:
        ctx = self.ctx
        unit = ctx.units[u]
        lock = ctx.locked_table[u]
        if unit.locked and lock != t:
            return False
        if unit.wheelchair and not ctx.accessible[t]:
            return False
        if self.occ[t] - freed + unit.size > ctx.capacity[t]:
            return False
        here = self.members_at[t]
        for g in ctx.unit_apart[u]:
            if g in here and g not in ignore:
                return False
        return True

    def delta_place(self, u: int, t: int) -> float:
        """Cost change of placing an unplaced unit ``u`` at table ``t``."""
        ctx = self.ctx
        size = ctx.units[u].size
        d = ctx.utc[u][t] + ctx.balance(t, self.occ[t] + size) - ctx.balance(t, self.occ[t])
        p = ctx.unit_party[u]
        if p is not None:
            counts = self.party_count.get(p, {})
            if counts.get(t, 0) == 0 and len(counts) >= 1:
                d += ctx.w.split
        return d

    def assignments(self) -> dict[str, str]:
        out: dict[str, str] = {}
        for u, t in enumerate(self.where):
            if t >= 0:
                tid = self.ctx.tables[t].id
                for gid in self.ctx.units[u].guest_ids:
                    out[gid] = tid
        return dict(sorted(out.items()))

    def unplaced(self) -> list[int]:
        return [u for u, t in enumerate(self.where) if t < 0]

    # ---- mutations -----------------------------------------------------
    def _split_term(self, distinct: int) -> float:
        return self.ctx.w.split * max(distinct - 1, 0)

    def place(self, u: int, t: int) -> None:
        ctx = self.ctx
        unit = ctx.units[u]
        assert self.where[u] < 0, "unit already placed"
        self.where[u] = t
        self.c_balance += ctx.balance(t, self.occ[t] + unit.size) - ctx.balance(t, self.occ[t])
        self.occ[t] += unit.size
        self.members_at[t].update(unit.guest_ids)
        self.units_at[t].add(u)
        self.c_guest += ctx.utc[u][t]
        self.churn += ctx.unit_churn[u][t]
        p = ctx.unit_party[u]
        if p is not None:
            counts = self.party_count.setdefault(p, {})
            before = len(counts)
            counts[t] = counts.get(t, 0) + 1
            self.c_split += self._split_term(len(counts)) - self._split_term(before)

    def remove(self, u: int) -> int:
        ctx = self.ctx
        unit = ctx.units[u]
        t = self.where[u]
        assert t >= 0, "unit not placed"
        self.where[u] = -1
        self.c_balance += ctx.balance(t, self.occ[t] - unit.size) - ctx.balance(t, self.occ[t])
        self.occ[t] -= unit.size
        self.members_at[t].difference_update(unit.guest_ids)
        self.units_at[t].discard(u)
        self.c_guest -= ctx.utc[u][t]
        self.churn -= ctx.unit_churn[u][t]
        p = ctx.unit_party[u]
        if p is not None:
            counts = self.party_count[p]
            before = len(counts)
            counts[t] -= 1
            if counts[t] == 0:
                del counts[t]
            self.c_split += self._split_term(len(counts)) - self._split_term(before)
        return t

    def move(self, u: int, t: int) -> int:
        old = self.remove(u)
        self.place(u, t)
        return old

    # ---- bulk ----------------------------------------------------------
    def snapshot(self) -> list[int]:
        return list(self.where)

    def restore(self, snap: list[int]) -> None:
        for u, t in enumerate(snap):
            if self.where[u] != t and self.where[u] >= 0:
                self.remove(u)
        for u, t in enumerate(snap):
            if self.where[u] != t and t >= 0:
                self.place(u, t)

    @classmethod
    def from_assignments(cls, ctx: Context, assignments: dict[str, str]) -> SeatingState:
        """Rebuild a state from a guest->table map (a unit sits where its first member sits)."""
        state = cls(ctx)
        for u in ctx.units:
            tid = assignments.get(u.guest_ids[0])
            if tid is not None and tid in ctx.table_idx:
                state.place(u.index, ctx.table_idx[tid])
        return state
