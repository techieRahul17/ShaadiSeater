"""Immutable domain model for the seating problem.

Everything the solver touches is parsed into these types first (see
``validation.py``), so the rest of the package can trust its input.
"""

from __future__ import annotations

from dataclasses import dataclass, field

RSVP_YES = "yes"
RSVP_PENDING = "pending"
RSVP_NO = "no"
RSVP_VALUES = (RSVP_YES, RSVP_PENDING, RSVP_NO)

MODE_FULL = "full"
MODE_INCREMENTAL = "incremental"
MODES = (MODE_FULL, MODE_INCREMENTAL)

DRAUGHT_ZONE = "door"


@dataclass(frozen=True)
class Table:
    id: str
    capacity: int
    warmth: int  # 0 (by the door) .. 10 (next to the heater)
    accessible: bool
    zone: str = "center"
    name: str = ""
    x: float | None = None  # floor position for the UI, metres from the door wall
    y: float | None = None


@dataclass(frozen=True)
class Party:
    id: str
    name: str
    keep_together: bool


MEALS = ("veg", "jain", "nonveg")


@dataclass(frozen=True)
class Guest:
    id: str
    name: str
    party_id: str | None
    elderly: bool = False
    wheelchair: bool = False
    warmth_priority: bool = False
    keep_apart: frozenset[str] = frozenset()
    rsvp: str = RSVP_YES
    locked: bool = False
    table_id: str | None = None
    placeholder: bool = False  # a "+1" with no name: a held seat
    meal: str | None = None  # for the caterers; the solver ignores it
    replied: bool = False  # answered for themselves, through their own link
    apart_absent: frozenset[str] = frozenset()  # keep-apart rules on hold while one of the two isn't coming

    @property
    def attending(self) -> bool:
        return self.rsvp != RSVP_NO

    @property
    def tentative(self) -> bool:
        return self.rsvp == RSVP_PENDING

    @property
    def needs_warmth(self) -> bool:
        return self.elderly or self.warmth_priority


@dataclass(frozen=True)
class Options:
    tries: int = 4
    seed: int = 42
    iterations: int = 60_000
    time_budget_ms: int = 8_000
    max_churn: int = 12


@dataclass(frozen=True)
class Event:
    """A validated, normalised solve request."""

    event_id: str
    mode: str
    base_version: int
    tables: tuple[Table, ...]
    parties: tuple[Party, ...]
    guests: tuple[Guest, ...]  # attending guests only, keep-apart already mutual
    declined: tuple[Guest, ...] = ()  # guests who said no, kept in case they change their mind
    previous: dict[str, str] | None = None  # guest id -> table id of the plan being repaired
    options: Options = field(default_factory=Options)
    dry_run: bool = False  # solve and report, but never save
    seek_warmth: frozenset[str] = frozenset()  # re-solve only: seated guests whose warm seat is worth a few moves

    @property
    def total_seats(self) -> int:
        return sum(t.capacity for t in self.tables)


@dataclass
class Problem:
    """Something wrong with the request (error) or worth flagging (warning)."""

    code: str
    message: str
    severity: str = "error"
    guest_ids: list[str] = field(default_factory=list)
    table_ids: list[str] = field(default_factory=list)
    party_ids: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        out: dict = {"code": self.code, "message": self.message, "severity": self.severity}
        if self.guest_ids:
            out["guestIds"] = sorted(self.guest_ids)
        if self.table_ids:
            out["tableIds"] = sorted(self.table_ids)
        if self.party_ids:
            out["partyIds"] = sorted(self.party_ids)
        return out


def error(code: str, message: str, **ids: list[str]) -> Problem:
    return Problem(code=code, message=message, severity="error", **ids)


def warning(code: str, message: str, **ids: list[str]) -> Problem:
    return Problem(code=code, message=message, severity="warning", **ids)
