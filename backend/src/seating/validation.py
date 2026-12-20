"""Import validation: turn a raw JSON solve request into a trusted ``Event``.

Rejects malformed or contradictory *data* (duplicate guests, a guest in two
families, unknown references). Whether a well-formed request can actually be
seated is the job of ``feasibility.py``.
"""

from __future__ import annotations

import math
from collections.abc import Callable
from dataclasses import replace
from typing import Any

from .models import (
    MEALS,
    MODE_FULL,
    MODE_INCREMENTAL,
    MODES,
    RSVP_PENDING,
    RSVP_VALUES,
    Event,
    Guest,
    Options,
    Party,
    Problem,
    Table,
    error,
    warning,
)

MAX_GUESTS = 2000
MAX_TABLES = 300
CONTRACT_VERSION = "1.0"

PreviousLoader = Callable[[str, int], "dict[str, str] | None"]


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _num_or_none(value: Any) -> float | None:
    """Finite numbers only: Python's JSON parser accepts NaN and Infinity, browsers don't."""
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except OverflowError:
        return None
    return number if math.isfinite(number) else None


def _is_optional_id(value: Any) -> bool:
    return value is None or isinstance(value, str)


def _clamp_int(raw: dict, key: str, default: int, lo: int, hi: int, problems: list[Problem]) -> int:
    value = raw.get(key, default)
    if not _is_int(value):
        problems.append(error("INVALID_OPTION", f"options.{key} must be an integer"))
        return default
    return max(lo, min(hi, value))


def _parse_options(raw: Any, problems: list[Problem]) -> Options:
    if raw is None:
        return Options()
    if not isinstance(raw, dict):
        problems.append(error("INVALID_OPTION", "options must be an object"))
        return Options()
    d = Options()
    return Options(
        tries=_clamp_int(raw, "tries", d.tries, 1, 8, problems),
        seed=_clamp_int(raw, "seed", d.seed, -(2**31), 2**31 - 1, problems),
        iterations=_clamp_int(raw, "iterations", d.iterations, 0, 200_000, problems),
        time_budget_ms=_clamp_int(raw, "timeBudgetMs", d.time_budget_ms, 100, 60_000, problems),
        max_churn=_clamp_int(raw, "maxChurn", d.max_churn, 0, 10_000, problems),
    )


def _parse_tables(raw: Any, problems: list[Problem]) -> list[Table]:
    if not isinstance(raw, list):
        problems.append(error("INVALID_REQUEST", "tables must be a list"))
        return []
    tables: list[Table] = []
    seen: set[str] = set()
    for i, t in enumerate(raw):
        if not isinstance(t, dict) or not isinstance(t.get("id"), str) or not t["id"].strip():
            problems.append(error("INVALID_TABLE", f"tables[{i}] needs a non-empty string id"))
            continue
        tid = t["id"].strip()
        if tid in seen:
            problems.append(error("DUPLICATE_TABLE", f"Table id {tid} appears more than once", table_ids=[tid]))
            continue
        seen.add(tid)
        cap, warmth = t.get("capacity"), t.get("warmth", 5)
        if not _is_int(cap) or cap < 0:
            problems.append(error("INVALID_TABLE", f"Table {tid}: capacity must be a whole number >= 0", table_ids=[tid]))
            continue
        if not _is_int(warmth) or not 0 <= warmth <= 10:
            problems.append(error("INVALID_TABLE", f"Table {tid}: warmth must be a whole number 0-10", table_ids=[tid]))
            continue
        tables.append(
            Table(
                id=tid,
                capacity=cap,
                warmth=warmth,
                accessible=bool(t.get("accessible", False)),
                zone=str(t.get("zone") or "center"),
                name=str(t.get("name") or tid),
                x=_num_or_none(t.get("x")),
                y=_num_or_none(t.get("y")),
            )
        )
    return tables


def _parse_parties(raw: Any, problems: list[Problem]) -> tuple[list[Party], dict[str, str]]:
    """Returns parties and a guest-id -> party-id map built from ``members`` lists."""
    if raw is None:
        return [], {}
    if not isinstance(raw, list):
        problems.append(error("INVALID_REQUEST", "parties must be a list"))
        return [], {}
    parties: list[Party] = []
    member_of: dict[str, str] = {}
    seen: set[str] = set()
    for i, p in enumerate(raw):
        if not isinstance(p, dict) or not isinstance(p.get("id"), str) or not p["id"].strip():
            problems.append(error("INVALID_PARTY", f"parties[{i}] needs a non-empty string id"))
            continue
        pid = p["id"].strip()
        if pid in seen:
            problems.append(error("DUPLICATE_PARTY", f"Party id {pid} appears more than once", party_ids=[pid]))
            continue
        seen.add(pid)
        parties.append(Party(id=pid, name=str(p.get("name") or pid), keep_together=bool(p.get("keepTogether", False))))
        members = p.get("members") or []
        if not isinstance(members, list) or not all(isinstance(m, str) for m in members):
            problems.append(error("INVALID_PARTY", f"Party {pid}: members must be a list of guest ids", party_ids=[pid]))
            continue
        for gid in (m.strip() for m in members):
            if gid in member_of and member_of[gid] != pid:
                problems.append(
                    error(
                        "GUEST_IN_TWO_PARTIES",
                        f"Guest {gid} is listed in both {member_of[gid]} and {pid}; a guest can belong to one family only",
                        guest_ids=[gid],
                        party_ids=[member_of[gid], pid],
                    )
                )
            else:
                member_of[gid] = pid
    return parties, member_of


def _parse_guests(
    raw: Any,
    parties: dict[str, Party],
    member_of: dict[str, str],
    table_ids: set[str],
    problems: list[Problem],
) -> list[Guest]:
    if not isinstance(raw, list):
        problems.append(error("INVALID_REQUEST", "guests must be a list"))
        return []
    guests: list[Guest] = []
    seen: set[str] = set()
    names_in_party: dict[tuple[str, str], str] = {}
    for i, g in enumerate(raw):
        if not isinstance(g, dict) or not isinstance(g.get("id"), str) or not g["id"].strip():
            problems.append(error("INVALID_GUEST", f"guests[{i}] needs a non-empty string id"))
            continue
        gid = g["id"].strip()
        if gid in seen:
            problems.append(error("DUPLICATE_GUEST", f"Guest id {gid} appears more than once", guest_ids=[gid]))
            continue
        seen.add(gid)

        party_id, table_id = g.get("partyId"), g.get("tableId")
        if not _is_optional_id(party_id) or not _is_optional_id(table_id):
            problems.append(error("INVALID_GUEST", f"Guest {gid}: partyId and tableId must be strings or null", guest_ids=[gid]))
            continue
        party_id = (party_id or "").strip() or None
        table_id = (table_id or "").strip() or None
        listed = member_of.get(gid)
        if party_id and listed and listed != party_id:
            problems.append(
                error(
                    "GUEST_IN_TWO_PARTIES",
                    f"Guest {gid} says party {party_id} but is listed as a member of {listed}",
                    guest_ids=[gid],
                    party_ids=[party_id, listed],
                )
            )
            continue
        party_id = party_id or listed
        if party_id and party_id not in parties:
            problems.append(error("UNKNOWN_PARTY", f"Guest {gid} refers to unknown party {party_id}", guest_ids=[gid]))
            continue

        name = str(g.get("name") or "").strip()
        placeholder = not name
        if placeholder:
            owner = parties[party_id].name if party_id else "unknown host"
            name = f"Guest of {owner}"
        elif party_id:
            key = (party_id, name.casefold())
            if key in names_in_party:
                problems.append(
                    error(
                        "DUPLICATE_GUEST",
                        f"{name} appears twice in party {party_id} (ids {names_in_party[key]} and {gid})",
                        guest_ids=[names_in_party[key], gid],
                        party_ids=[party_id],
                    )
                )
                continue
            names_in_party[key] = gid

        rsvp = g.get("rsvp") or RSVP_PENDING
        if rsvp not in RSVP_VALUES:
            problems.append(error("INVALID_GUEST", f"Guest {gid}: rsvp must be one of {', '.join(RSVP_VALUES)}", guest_ids=[gid]))
            continue

        meal = g.get("meal") or None
        if meal is not None and meal not in MEALS:
            problems.append(error("INVALID_GUEST", f"Guest {gid}: meal must be one of {', '.join(MEALS)}", guest_ids=[gid]))
            continue

        apart = g.get("keepApart") or []
        if not isinstance(apart, list) or not all(isinstance(a, str) for a in apart):
            problems.append(error("INVALID_GUEST", f"Guest {gid}: keepApart must be a list of guest ids", guest_ids=[gid]))
            continue
        if placeholder and apart:
            problems.append(
                warning("PLACEHOLDER_CONSTRAINT_IGNORED", f"Unnamed guest {gid} cannot carry keep-apart rules; ignored", guest_ids=[gid])
            )
            apart = []

        locked = bool(g.get("locked", False))
        if table_id is not None and table_id not in table_ids:
            problems.append(error("UNKNOWN_TABLE", f"Guest {gid} is seated at unknown table {table_id}", guest_ids=[gid]))
            continue
        if locked and table_id is None:
            problems.append(error("LOCK_WITHOUT_TABLE", f"Guest {gid} is locked but has no tableId", guest_ids=[gid]))
            continue

        guests.append(
            Guest(
                id=gid,
                name=name,
                party_id=party_id,
                elderly=bool(g.get("elderly", False)),
                wheelchair=bool(g.get("wheelchair", False)),
                warmth_priority=bool(g.get("warmthPriority", False)),
                keep_apart=frozenset(a.strip() for a in apart),
                rsvp=rsvp,
                locked=locked,
                table_id=table_id,
                placeholder=placeholder,
                meal=meal,
                replied=bool(g.get("replied", False)),
            )
        )

    # members listed on a party that don't exist as guests
    for gid, pid in member_of.items():
        if gid not in seen:
            problems.append(error("UNKNOWN_GUEST_REF", f"Party {pid} lists unknown guest {gid}", guest_ids=[gid], party_ids=[pid]))
    return guests


def _make_keep_apart_mutual(guests: list[Guest], problems: list[Problem]) -> list[Guest]:
    """Keep-apart is symmetric even when only one side lists it."""
    all_ids = {g.id for g in guests}
    attending = {g.id for g in guests if g.attending}
    mutual: dict[str, set[str]] = {g.id: set() for g in guests}
    on_hold: dict[str, set[str]] = {g.id: set() for g in guests}
    for g in guests:
        for other in sorted(g.keep_apart):
            if other == g.id:
                problems.append(error("SELF_KEEP_APART", f"Guest {g.id} is marked to keep apart from themself", guest_ids=[g.id]))
            elif other not in all_ids:
                problems.append(error("UNKNOWN_GUEST_REF", f"Guest {g.id} keeps apart from unknown guest {other}", guest_ids=[g.id]))
            elif g.attending and other in attending:
                mutual[g.id].add(other)
                mutual[other].add(g.id)
            else:
                on_hold[g.id].add(other)
    return [
        replace(g, keep_apart=frozenset(mutual[g.id]), apart_absent=frozenset(on_hold[g.id])) for g in guests
    ]


def parse_request(raw: Any, previous_loader: PreviousLoader | None = None) -> tuple[Event | None, list[Problem], list[Problem]]:
    """Validate a raw request.

    Returns ``(event, errors, warnings)``. ``event`` is ``None`` when there is
    at least one error.
    """
    problems: list[Problem] = []
    if not isinstance(raw, dict):
        return None, [error("INVALID_REQUEST", "Request body must be a JSON object")], []

    event_id = raw.get("eventId")
    if not isinstance(event_id, str) or not event_id.strip():
        problems.append(error("INVALID_REQUEST", "eventId is required"))
        event_id = ""
    mode = raw.get("mode", MODE_FULL)
    if mode not in MODES:
        problems.append(error("INVALID_REQUEST", f"mode must be one of {', '.join(MODES)}"))
        mode = MODE_FULL
    base_version = raw.get("baseVersion", 0)
    if not _is_int(base_version) or base_version < 0:
        problems.append(error("INVALID_REQUEST", "baseVersion must be a whole number >= 0"))
        base_version = 0

    dry_run = raw.get("dryRun", False)
    if not isinstance(dry_run, bool):
        problems.append(error("INVALID_REQUEST", "dryRun must be true or false"))

    seek_warmth = raw.get("seekWarmth") or []
    if not isinstance(seek_warmth, list) or not all(isinstance(g, str) for g in seek_warmth):
        problems.append(error("INVALID_REQUEST", "seekWarmth must be a list of guest ids"))
        seek_warmth = []

    raw_tables, raw_guests = raw.get("tables", []), raw.get("guests", [])
    if isinstance(raw_guests, list) and len(raw_guests) > MAX_GUESTS:
        return None, [error("TOO_LARGE", f"At most {MAX_GUESTS} guests per request (got {len(raw_guests)})")], []
    if isinstance(raw_tables, list) and len(raw_tables) > MAX_TABLES:
        return None, [error("TOO_LARGE", f"At most {MAX_TABLES} tables per request (got {len(raw_tables)})")], []

    tables = _parse_tables(raw_tables, problems)
    parties, member_of = _parse_parties(raw.get("parties"), problems)
    guests = _parse_guests(raw_guests, {p.id: p for p in parties}, member_of, {t.id for t in tables}, problems)
    guests = _make_keep_apart_mutual(guests, problems)
    options = _parse_options(raw.get("options"), problems)

    errors = [p for p in problems if p.severity == "error"]
    warnings = [p for p in problems if p.severity == "warning"]
    if errors:
        return None, errors, warnings

    attending = [g for g in guests if g.attending]
    declined = tuple(g for g in guests if not g.attending)

    previous: dict[str, str] | None = None
    if mode == MODE_INCREMENTAL:
        previous = _resolve_previous(raw, attending, event_id, base_version, previous_loader)
        if not previous:
            warnings.append(
                warning("NO_PREVIOUS_PLAN", "Incremental re-solve requested but no previous plan was found; solving from scratch")
            )
            mode, previous = MODE_FULL, None
        else:
            table_ids = {t.id for t in tables}
            previous = {gid: tid for gid, tid in previous.items() if tid in table_ids}

    pending = [g.id for g in attending if g.tentative]
    if pending:
        warnings.append(
            warning("TENTATIVE_GUESTS", f"{len(pending)} guest(s) have not RSVPed; they are seated as tentative", guest_ids=pending)
        )

    event = Event(
        event_id=event_id.strip(),
        mode=mode,
        base_version=base_version,
        tables=tuple(tables),
        parties=tuple(parties),
        guests=tuple(attending),
        declined=declined,
        previous=previous,
        options=options,
        dry_run=dry_run,
        seek_warmth=frozenset(seek_warmth) if previous else frozenset(),
    )
    return event, [], warnings


def _resolve_previous(
    raw: dict,
    attending: list[Guest],
    event_id: str,
    base_version: int,
    loader: PreviousLoader | None,
) -> dict[str, str] | None:
    explicit = raw.get("previousAssignments")
    if isinstance(explicit, dict) and explicit:
        return {str(k): str(v) for k, v in explicit.items()}
    from_guests = {g.id: g.table_id for g in attending if g.table_id}
    if from_guests:
        return from_guests  # type: ignore[return-value]
    if loader is not None:
        return loader(event_id, base_version)
    return None


def event_to_request(event: Event) -> dict:
    """Serialise a validated event back to the contract shape (for Step Functions hops)."""
    return {
        "contractVersion": CONTRACT_VERSION,
        "eventId": event.event_id,
        "mode": event.mode,
        "baseVersion": event.base_version,
        "tables": [
            {"id": t.id, "name": t.name, "capacity": t.capacity, "warmth": t.warmth, "accessible": t.accessible, "zone": t.zone,
             "x": t.x, "y": t.y}
            for t in event.tables
        ],
        "parties": [{"id": p.id, "name": p.name, "keepTogether": p.keep_together} for p in event.parties],
        "guests": [
            {
                "id": g.id,
                "name": "" if g.placeholder else g.name,
                "partyId": g.party_id,
                "elderly": g.elderly,
                "wheelchair": g.wheelchair,
                "warmthPriority": g.warmth_priority,
                "keepApart": sorted(g.keep_apart | g.apart_absent),
                "rsvp": g.rsvp,
                "locked": g.locked,
                "tableId": g.table_id,
                "meal": g.meal,
                "replied": g.replied,
            }
            for g in (*event.guests, *event.declined)
        ],
        "previousAssignments": dict(sorted(event.previous.items())) if event.previous else None,
        "seekWarmth": sorted(event.seek_warmth),
        "options": {
            "tries": event.options.tries,
            "seed": event.options.seed,
            "iterations": event.options.iterations,
            "timeBudgetMs": event.options.time_budget_ms,
            "maxChurn": event.options.max_churn,
        },
    }
