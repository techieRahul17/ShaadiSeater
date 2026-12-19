"""Greedy seed: a valid plan in milliseconds.

Order (hardest first): locked guests, then (re-solve only) everyone who can
keep their previous seat, then wheelchair units, warmth-needing units,
families by size, and finally singles. Each unit goes to the table with the
lowest cost change, nudged to save warm and accessible seats for those who
need them. When nothing fits, a bounded eject-and-repair makes room by moving
a few easy-to-seat singles elsewhere.
"""

from __future__ import annotations

from .state import Context, SeatingState

WARM_ENOUGH = 0.0  # a unit-table warmth cost of zero means "warm enough, out of the draught"


def _priority(ctx: Context, u: int) -> tuple:
    unit = ctx.units[u]
    if unit.wheelchair:
        group = 0
    elif unit.warm_need:
        group = 1
    elif unit.size > 1:
        group = 2
    else:
        group = 3
    # Warmth priority: a guest who is elderly AND warmth-priority outranks one with a single flag.
    flags = [int(ctx.guest[g].elderly) + int(ctx.guest[g].warmth_priority) for g in unit.guest_ids]
    return (group, -max(flags), -unit.warm_need, -unit.size, u)


def _score(state: SeatingState, u: int, t: int) -> float:
    ctx = state.ctx
    unit = ctx.units[u]
    s = state.delta_place(u, t)
    if not unit.warm_need:
        s += 0.3 * ctx.warmth[t] * unit.size  # leave warm seats for those who need them
    if not unit.wheelchair and ctx.accessible[t]:
        s += 2.0 * unit.size  # leave accessible seats for wheelchair users
    return s


def best_table(state: SeatingState, u: int) -> int | None:
    best: tuple[float, int] | None = None
    for t in range(state.ctx.n_tables):
        if state.fits(u, t):
            cand = (_score(state, u, t), t)
            if best is None or cand < best:
                best = cand
    return best[1] if best else None


def _eviction_plan(state: SeatingState, u: int, t: int) -> list[int] | None:
    """Which residents of ``t`` would have to leave so ``u`` fits there (None if impossible)."""
    ctx = state.ctx
    conflicts = {ctx.unit_of[g] for g in ctx.unit_apart[u] if g in state.members_at[t]}
    if any(ctx.units[c].locked for c in conflicts):
        return None
    need = state.occ[t] - sum(ctx.units[c].size for c in conflicts) + ctx.units[u].size - ctx.capacity[t]
    residents = sorted(
        (r for r in state.units_at[t] if r not in conflicts and not ctx.units[r].locked),
        key=lambda r: (ctx.units[r].wheelchair, ctx.units[r].warm_need > 0, ctx.units[r].size, r),
    )
    chosen: list[int] = []
    for r in residents:
        if need <= 0:
            break
        chosen.append(r)
        need -= ctx.units[r].size
    if need > 0:
        return None
    # Trim: drop any evictee we turned out not to need (largest first), e.g. 1+1+1+1+3 for 6 -> 1+1+1+3.
    for r in sorted(chosen, key=lambda r: -ctx.units[r].size):
        if need + ctx.units[r].size <= 0:
            chosen.remove(r)
            need += ctx.units[r].size
    return sorted(conflicts) + chosen


def _try_eviction(state: SeatingState, u: int, t: int, evict: list[int]) -> bool:
    """Apply: evict, seat ``u`` at ``t``, re-seat evictees elsewhere. Reverts and returns False on failure."""
    ctx = state.ctx
    for e in evict:
        state.remove(e)
    state.place(u, t)
    placed: list[int] = []
    for e in sorted(evict, key=lambda e: _priority(ctx, e)):
        bt = best_table(state, e)
        if bt is None:
            break
        state.place(e, bt)
        placed.append(e)
    if len(placed) == len(evict):
        return True
    for e in placed:
        state.remove(e)
    state.remove(u)
    for e in evict:
        state.place(e, t)
    return False


def _eject_and_place(state: SeatingState, u: int) -> bool:
    """Free a table for ``u`` by relocating a few movable residents.

    Every table where that's possible is tried and scored by the resulting total cost
    (so evicting a grandmother into the cold, or moving ten people, loses to moving
    three singles); the cheapest is applied.
    """
    ctx = state.ctx
    unit = ctx.units[u]
    best: tuple[float, int, list[int]] | None = None
    for t in range(ctx.n_tables):
        if ctx.capacity[t] < unit.size or (unit.wheelchair and not ctx.accessible[t]):
            continue
        if ctx.locked_table[u] is not None and ctx.locked_table[u] != t:
            continue
        evict = _eviction_plan(state, u, t)
        if evict is None:
            continue
        snap = state.snapshot()
        if _try_eviction(state, u, t, evict):
            cost = state.total()
            if best is None or (cost, t) < (best[0], best[1]):
                best = (cost, t, evict)
            state.restore(snap)
    if best is None:
        return False
    return _try_eviction(state, u, best[1], best[2])


def greedy_seed(ctx: Context) -> SeatingState:
    """Returns a state; any unit it could not seat stays unplaced (see ``state.unplaced()``)."""
    state = SeatingState(ctx)
    remaining: list[int] = []

    for unit in ctx.units:
        lock = ctx.locked_table[unit.index]
        if unit.locked and lock is not None and state.fits(unit.index, lock):
            state.place(unit.index, lock)
        elif not unit.locked:
            remaining.append(unit.index)

    if ctx.prev_table:
        still: list[int] = []
        for u in remaining:
            prev = {ctx.prev_table.get(g) for g in ctx.units[u].guest_ids}
            if len(prev) == 1 and None not in prev:
                t = prev.pop()
                if t is not None and state.fits(u, t):
                    state.place(u, t)
                    continue
            still.append(u)
        remaining = still

    for u in sorted(remaining, key=lambda u: _priority(ctx, u)):
        t = best_table(state, u)
        if t is not None:
            state.place(u, t)
        else:
            _eject_and_place(state, u)

    if ctx.prev_table:
        wanted = ctx.event.seek_warmth
        newcomers = [
            u.index
            for u in ctx.units
            if not u.locked and (wanted.intersection(u.guest_ids) or not any(g in ctx.prev_table for g in u.guest_ids))
        ]
        warm_repair(state, newcomers, ctx.event.options.max_churn)
    return state


def _warmth_cost(ctx: Context, u: int, t: int) -> float:
    """Warmth/draught part of utc (excludes churn)."""
    return ctx.utc[u][t] - ctx.unit_churn[u][t] * ctx.w.churn


def warm_repair(state: SeatingState, units: list[int], max_churn: int) -> list[int]:
    """Bounded repair for late RSVPs, and for guests a warm seat was just asked for: one who sits somewhere cold
    trades places with a few guests who don't need warmth at a warmer table.

    Each repair moves a newcomer unit to the warmer table and the swapped-out guests into
    the seats it vacated. Total churn never exceeds ``max_churn``. Returns repaired units.
    """
    ctx = state.ctx
    repaired: list[int] = []
    for u in sorted(units, key=lambda u: _priority(ctx, u)):
        unit = ctx.units[u]
        a = state.where[u]
        if a < 0 or unit.locked or not unit.warm_need or _warmth_cost(ctx, u, a) <= WARM_ENOUGH:
            continue
        best = None
        for t in sorted(range(ctx.n_tables), key=lambda t: (_warmth_cost(ctx, u, t), -ctx.warmth[t], t)):
            if t == a or _warmth_cost(ctx, u, t) >= _warmth_cost(ctx, u, a):
                continue
            if unit.wheelchair and not ctx.accessible[t]:
                continue
            need = unit.size - (ctx.capacity[t] - state.occ[t])
            pool = sorted(
                (
                    r
                    for r in state.units_at[t]
                    if not ctx.units[r].locked
                    and not ctx.units[r].warm_need
                    and (ctx.accessible[a] or not ctx.units[r].wheelchair)
                ),
                key=lambda r: (ctx.units[r].size, r),
            )
            swap_out: list[int] = []
            for r in pool:
                if need <= 0:
                    break
                swap_out.append(r)
                need -= ctx.units[r].size
            if need > 0:
                continue
            moved = sum(ctx.units[r].size for r in swap_out)
            if moved > ctx.capacity[a] - (state.occ[a] - unit.size):
                continue
            extra_churn = sum(1 for r in swap_out for g in ctx.units[r].guest_ids if ctx.prev_table.get(g) == t)
            extra_churn += sum(1 for g in unit.guest_ids if ctx.prev_table.get(g) == a)
            if state.churn + extra_churn > max_churn:
                continue
            key = (_warmth_cost(ctx, u, t), moved, t)
            if best is None or key < best[0]:
                best = (key, t, swap_out)
        if best is None:
            continue
        _, t, swap_out = best
        if _apply_group_swap(state, u, a, t, swap_out):
            repaired.append(u)
    return repaired


def _apply_group_swap(state: SeatingState, u: int, a: int, t: int, swap_out: list[int]) -> bool:
    for r in swap_out:
        state.remove(r)
    state.remove(u)
    placed: list[int] = []
    ok = state.fits(u, t)
    if ok:
        state.place(u, t)
        for r in swap_out:
            if not state.fits(r, a):
                ok = False
                break
            state.place(r, a)
            placed.append(r)
    if ok:
        return True
    for r in placed:
        state.remove(r)
    if state.where[u] >= 0:
        state.remove(u)
    state.place(u, a)
    for r in swap_out:
        state.place(r, t)
    return False
