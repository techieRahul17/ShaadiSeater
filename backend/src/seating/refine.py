"""Local search (simulated annealing) over a valid seed.

Moves: relocate a unit to another table, or swap two units between tables.
Every move is checked against the hard rules *before* it is applied, so the
state is valid at every step; we keep the best state seen and return it when
the iteration count or the time budget runs out.

Determinism: the random stream is seeded and the iteration count is the
primary stop, so the same input gives the same plan. The time budget is only a
safety net for slow cold starts.
"""

from __future__ import annotations

import math
import random
import time
from dataclasses import dataclass

from .state import SeatingState

T_START = 20.0
T_END = 0.05


@dataclass
class RefineResult:
    cost: float
    iterations: int
    accepted: int
    timed_out: bool


def refine(
    state: SeatingState,
    seed: int,
    iterations: int,
    time_budget_ms: int,
    max_churn: int | None = None,
) -> RefineResult:
    ctx = state.ctx
    rng = random.Random(seed)
    movable = [u.index for u in ctx.units if not u.locked and state.where[u.index] >= 0]
    n_tables = ctx.n_tables
    churn_cap = None if max_churn is None else max(max_churn, state.churn)

    best_cost = state.total()
    best_snap = state.snapshot()
    deadline = time.perf_counter() + time_budget_ms / 1000.0
    accepted = 0
    timed_out = False
    done = 0

    if not movable or n_tables < 2 or iterations <= 0:
        return RefineResult(cost=best_cost, iterations=0, accepted=0, timed_out=False)

    for i in range(iterations):
        if (i & 255) == 0 and time.perf_counter() > deadline:
            timed_out = True
            break
        done = i + 1
        temp = T_START * (T_END / T_START) ** (i / iterations)
        before = state.total()
        churn_before = state.churn
        u = movable[rng.randrange(len(movable))]
        a = state.where[u]

        if rng.random() < 0.5:
            b = rng.randrange(n_tables)
            if b == a or not state.fits(u, b):
                continue
            state.move(u, b)
            undo = (("move", u, a),)
        else:
            # Swap partner: a random movable unit at a random *other* table, preferring the same size
            # so capacity never blocks the swap.
            b = rng.randrange(n_tables)
            if b == a or not state.units_at[b]:
                continue
            uu = ctx.units[u]
            residents = sorted(r for r in state.units_at[b] if not ctx.units[r].locked)
            same = [r for r in residents if ctx.units[r].size == uu.size]
            pool = same or residents
            if not pool:
                continue
            v = pool[rng.randrange(len(pool))]
            vv = ctx.units[v]
            if not (
                state.fits(u, b, freed=vv.size, ignore=set(vv.guest_ids))
                and state.fits(v, a, freed=uu.size, ignore=set(uu.guest_ids))
            ):
                continue
            state.remove(u)
            state.remove(v)
            state.place(u, b)
            state.place(v, a)
            undo = (("swap", u, a, v, b),)

        delta = state.total() - before
        over_churn = churn_cap is not None and state.churn > churn_cap and state.churn > churn_before
        if not over_churn and (delta <= 1e-9 or rng.random() < math.exp(-delta / temp)):
            accepted += 1
            cost = state.total()
            if cost < best_cost - 1e-9:
                best_cost = cost
                best_snap = state.snapshot()
            continue

        op = undo[0]
        if op[0] == "move":
            state.move(op[1], op[2])
        else:
            _, u_, a_, v_, b_ = op
            state.remove(u_)
            state.remove(v_)
            state.place(u_, a_)
            state.place(v_, b_)

    state.restore(best_snap)
    return RefineResult(cost=state.total(), iterations=done, accepted=accepted, timed_out=timed_out)
